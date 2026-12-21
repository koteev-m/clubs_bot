"""Small local checks for a trusted checkout. Never replaces a CI gate."""
import argparse
import collections
import hashlib
import io
import json
import os
from pathlib import Path
import re
import runpy
import shlex
import shutil
import subprocess
import sys
import tempfile
import time
from xml.etree import ElementTree

ROOT = Path(__file__).resolve().parents[1]
areas_for = runpy.run_path(str(ROOT / "scripts/lint-scope.py"))["areas_for"]
CONTROLS = ("scripts", ".github", "deploy", ".gitleaks.toml")
LITERAL_TEST = "scripts/tests/test_gitleaks_runtime_allowlist.py"
FRONTEND_TEST = "scripts/tests/test_stage_compose_diagnostic.py"
LITERAL_INPUTS = {LITERAL_TEST, ".gitleaks.toml", "scripts/deploy/remote-compose-release.sh",
                  "scripts/deploy/stage-docker-compose-profile.json"}
TOKEN = re.compile(rb"(?<![0-9a-f])(?:[0-9a-f]{64}|[0-9a-f]{40})(?![0-9a-f])")
MIGRATION_ROOT = "core-data/src/main/resources/db/migration/"
H2_SMOKE = "com.example.bot.data.migration.FlywayH2SmokeTest"
PG_SMOKE = "com.example.bot.data.migration.FlywayPostgresSmokeTest"
FLYWAY = {H2_SMOKE, PG_SMOKE}
LOCAL_TEST = "scripts/tests/test_pre_pr.py"


def git(*args, **kwargs):
    return subprocess.check_output(["git", *args], cwd=ROOT, **kwargs)


def names(*args):
    return {os.fsdecode(p) for p in git(*args).split(b"\0") if p}


def candidate(ref):
    revision = git("rev-parse", "--verify", "--end-of-options", ref + "^{commit}").strip()
    bases = git("merge-base", "--all", revision, "HEAD").decode().splitlines()
    if len(bases) != 1:
        raise SystemExit("A unique merge base is required")
    base = bases[0]
    options = ("--name-only", "--no-renames", "-z")
    extra = names("ls-files", "-zo", "--exclude-standard")
    staged = names("diff", "--cached", *options)
    if names("ls-files", "-u", "-z") or staged & (names("diff", *options) | extra):
        raise SystemExit("Resolve conflicts and partial staging before checking the working tree")
    changed = names("diff", *options, base, "--") | extra
    return base, changed


def visible(*roots):
    for name in sorted(names("ls-files", "-zco", "--exclude-standard", "--", *roots)):
        path = ROOT / name
        if path.resolve() != path:
            raise SystemExit(f"Refusing linked path: {name!r}")
        if path.exists():
            if not path.is_file():
                raise SystemExit(f"Expected regular file: {name!r}")
            yield name, path


def base_controls(base):
    rows = git("ls-tree", "-rz", base, "--", *CONTROLS).split(b"\0")
    blobs = {}
    for row in filter(None, rows):
        info, path = row.split(b"\t", 1)
        blobs[os.fsdecode(path)] = info.split()[2]
    stream = io.BytesIO(git("cat-file", "--batch", input=b"".join(oid + b"\n" for oid in blobs.values())))
    result = {}
    for name, oid in blobs.items():
        actual, kind, length = stream.readline().split()
        data = stream.read(int(length))
        if actual != oid or kind != b"blob" or len(data) != int(length) or stream.read(1) != b"\n":
            raise SystemExit("Cannot read baseline control files")
        result[name] = data
    return result


def digests(data):
    return {"sha256": hashlib.sha256(data).hexdigest().encode(),
            "blob": hashlib.sha1(b"blob %d\0" % len(data) + data).hexdigest().encode()}


def names_source(body, path):
    raw = os.fsencode(path)
    return any(prefix + raw + suffix in body for prefix, suffix in (
        (b"'", b"'"), (b'"', b'"'), (b'"$repository_root/', b'"'), (b'"${repository_root}/', b'"'),
    ))


def pin_errors(before, after):
    """Check existing SHA-256 / Git blob edges, including a bad replacement or removed pin."""
    def tokens(files):
        return {p: set(TOKEN.findall(data)) for p, data in files.items() if not p.endswith(".md")}

    previous, current = tokens(before), tokens(after)
    owners = collections.defaultdict(set)
    for name, data in before.items():
        if not name.endswith(".md"):
            for kind, token in digests(data).items():
                owners[token].add((name, kind))
    edges = collections.defaultdict(set)
    errors = []
    for consumer, found in current.items():
        for token in (previous.get(consumer, set()) | found) & owners.keys():
            sources = owners[token]
            if len(sources) > 1:
                # A historical snapshot can be byte-identical to the live source.
                # Prefer the original consumer's exact path over a basename guess.
                body = before[consumer] if token in previous.get(consumer, ()) else after[consumer]
                named = {(p, k) for p, k in sources if names_source(body, p)}
                sources = named or sources
                if len(sources) > 1:
                    if any(before[p] != after.get(p) for p, _ in sources):
                        print(f"Ambiguous source in {consumer!r}. Check the binding with its domain validator.")
                    if not any(p in after and digests(after[p])[k] in found for p, k in sources):
                        errors.append(f"missing or stale shared pin in {consumer!r}")
                    continue
            for source, kind in sources:
                edges[source].add(consumer)
                new = after.get(source)
                if new == before[source] and token in found:
                    continue
                if new is not None and token not in found and digests(new)[kind] in found:
                    continue
                errors.append(f"{kind}: {source!r} -> {consumer!r}")
    # Show the next consumers even if their inputs have not been re-pinned yet.
    seen = {p for p in before if before[p] != after.get(p)}
    queue = sorted(seen)
    while queue:
        source = queue.pop()
        for consumer in sorted(edges[source] - seen):
            print(f"Recheck chain: {source!r} -> {consumer!r}")
            seen.add(consumer)
            queue.append(consumer)
    return sorted(errors)


def python_test(script, *cases):
    # A failed literal assertion may contain the entire scanner fragment.
    result = subprocess.run([sys.executable, "-I", "-S", "-B", script, *cases], cwd=ROOT, capture_output=True)
    summary = re.search(rb"Ran ([1-9]\d*) tests? in [^\n]+\n\s*OK\s*\Z", result.stderr)
    if result.returncode or not summary:
        return False
    print(f"{script}: {int(summary[1])} passed")
    return True


def check_controls(base, changed):
    errors = pin_errors(base_controls(base), {n: p.read_bytes() for n, p in visible(*CONTROLS)})
    checks = []
    if changed & LITERAL_INPUTS:
        checks.append((LITERAL_TEST, "DockerEmbeddedAllowlistTest.test_embedded_expression_is_literal_and_all_196_keys_are_public"))
    if FRONTEND_TEST in changed or any(p.startswith("scripts/deploy/") for p in changed):
        checks.append((FRONTEND_TEST, "RunnerTest.test_all_current_frontends_capture_exact_third_dependency_without_path_reread"))
    for script, case in checks:
        if not python_test(script, case):
            errors.append(f"failed or skipped: {script} {case}")
    if errors:
        raise SystemExit("Control checks failed:\n" + "\n".join(errors))


def run(*args, cwd=ROOT):
    print("==>", *args, flush=True)
    subprocess.run(args, cwd=cwd, check=True, env=dict(os.environ, TZ="UTC", LANG="C.UTF-8",
                                                     LC_ALL="C.UTF-8", CI="true"))


def check_vitest(report):
    if report.is_symlink() or not report.is_file():
        raise SystemExit("Missing Vitest results")
    data = json.loads(report.read_bytes())
    cases = [case for file in data["testResults"] for case in file["assertionResults"]]
    if (data.get("success") is not True or not cases or len(cases) != data.get("numTotalTests")
            or data.get("numPassedTests") != len(cases) or any(c.get("status") != "passed" for c in cases)):
        raise SystemExit("Incomplete or non-passing Vitest results")
    print(f"Vitest: {len(cases)} passed")


def miniapp():
    workflow = (ROOT / ".github/workflows/lint.yml").read_text()
    pins = re.findall(r"npx --yes (pnpm@\d+\.\d+\.\d+) install --frozen-lockfile --ignore-scripts", workflow)
    if len(pins) != 1:
        raise SystemExit("Review the Mini App install contract in lint.yml")
    manager = ["corepack"] if shutil.which("corepack") else ["npx", "--yes"]
    with tempfile.TemporaryDirectory(prefix="clb-ui-") as scratch:
        app = Path(scratch) / "miniapp"
        for name, path in visible("miniapp"):
            target = Path(scratch) / name
            target.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(path, target)
        run("node", "-e", "const f=Intl.DateTimeFormat().resolvedOptions(); "
            "console.log(process.version,process.versions.icu,f.locale,f.timeZone); "
            "if(f.timeZone!=='UTC')process.exit(1)", cwd=app)
        run(*manager, pins[0], "install", "--frozen-lockfile", "--ignore-scripts", cwd=app)
        run("npm", "run", "typecheck", cwd=app)
        report = Path(scratch) / "vitest.json"
        run("npm", "test", "--", "--reporter=default", "--reporter=json", f"--outputFile={report}", cwd=app)
        check_vitest(report)
        dist = Path(scratch) / "built"
        run("npm", "run", "build", "--", "--outDir", str(dist), cwd=app)
        for directory in (dist, app / "dist"):
            run("bash", "scripts/validate-miniapp-dist.sh", str(directory))


def smoke_cases(suite):
    if suite == H2_SMOKE:
        return ["h2 migrations run with json defaults", "h2 migrations create support tables",
                "h2 atomic refund migration preserves legacy actions"]
    # Reuse the required PG cases from the workflow without executing any shell code.
    workflow = (ROOT / ".github/workflows/tests.yml").read_text()
    matches = re.findall(r"^ +suite=" + re.escape(PG_SMOKE) + r"\n +cases=\((.+)\)$", workflow, re.MULTILINE)
    if len(matches) != 1 or not matches[0].strip():
        raise SystemExit("Cannot determine required PostgreSQL smoke cases from tests.yml")
    return shlex.split(matches[0])


def check_report(report, suite, started):
    if report.is_symlink() or not report.is_file() or report.stat().st_mtime_ns <= started:
        raise SystemExit(f"Missing or stale JUnit report for {suite}")
    if suite in FLYWAY:
        expected = smoke_cases(suite)
        result = subprocess.run([sys.executable, "-I", "-S", "-B", "scripts/validate-payment-hardening.py",
                                 "--verify-junit-xml", str(report), suite, str(started), *expected],
                                cwd=ROOT, capture_output=True)
        if result.returncode or result.stdout.strip() != b"payment-hardening-test-result: OK":
            raise SystemExit(f"Missing, duplicate or unsuccessful required tests for {suite}")
        print(f"{suite}: {len(expected)} passed")
        return
    xml = ElementTree.parse(report).getroot()
    cases = xml.findall("testcase")
    names = {c.get("name") for c in cases}
    if (xml.tag != "testsuite" or xml.get("name") != suite or not cases or xml.get("tests") != str(len(cases))
            or not all(names) or len(names) != len(cases)
            or any(xml.get(k) != "0" for k in ("skipped", "errors", "failures"))
            or any(c.get("classname") != suite or c.find("failure") is not None
                   or c.find("skipped") is not None or c.find("error") is not None for c in cases)):
        raise SystemExit(f"Incomplete JUnit class, non-passing tests or skips: {suite}")
    print(f"{suite}: {len(cases)} passed")


def jvm(modules, pg, migrations=False):
    tasks = [f":{module}:testClasses" for module in sorted(modules)]
    suites = collections.defaultdict(set)
    if migrations:
        suites["core-data"].update(FLYWAY)
    if pg:
        module, suite = pg.split(":")
        suites[module].add(suite)
    if suites:
        if any(k in os.environ for k in ("CLB_CLIENT_TEST_PG_URL", "CLB_SUPPORT_CREATION_TEST_PG_URL")):
            raise SystemExit("External PostgreSQL overrides are not supported by pre-pr")
        tasks.append("-PrunIT=true")
        for module, classes in suites.items():
            tasks.extend([f":{module}:test", "--rerun"])
            for suite in sorted(classes):
                tasks.extend(["--tests", suite])
    versions = subprocess.check_output(["./gradlew", "--offline", "--version"], cwd=ROOT, text=True)
    for line in versions.splitlines():
        if line.startswith(("Gradle ", "Launcher JVM:", "Daemon JVM:")):
            print(line)
    required = re.findall(r"java-version: '(\d+)'", (ROOT / ".github/workflows/tests.yml").read_text())
    if not required or set(required) != set(re.findall(r"^Launcher JVM:\s+(\d+)", versions, re.MULTILINE)):
        raise SystemExit("Gradle launcher must match the CI JDK major version")
    started = time.time_ns()
    run("./gradlew", "--offline", *tasks, "--no-configuration-cache", "--dependency-verification=strict", "--console=plain")
    for module, classes in suites.items():
        for suite in sorted(classes):
            check_report(ROOT / module / "build/test-results/test" / f"TEST-{suite}.xml", suite, started)


def plan(changed):
    ui = controls = migrations = False
    modules = set()
    for name in changed:
        areas = areas_for(os.fsencode(name))
        ui |= "ui" in areas or (name.startswith("miniapp/") and areas != {"docs"})
        controls |= name.split("/", 1)[0] in CONTROLS
        migrations |= name.startswith(MIGRATION_ROOT) and name.endswith(".sql")
        if "backend" in areas and name.endswith(".kt"):
            modules.add(name.split("/", 1)[0])
    return ui, controls, modules, migrations


def main():
    parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    parser.add_argument("--base", default="origin/main")
    parser.add_argument("--plan", action="store_true")
    parser.add_argument("--pg-test", metavar="MODULE:POSTGRES_CLASS")
    args = parser.parse_args()
    if args.pg_test and not re.fullmatch(r"(app-bot|core-data):com\.example\.bot(?:\.\w+)*\.\w*Postgres\w*", args.pg_test):
        parser.error("Expected app-bot or core-data and a fully qualified PostgreSQL test class")
    base, changed = candidate(args.base)
    ui, controls, modules, migrations = plan(changed)
    print(f"Local base {base}, {len(changed)} paths. Supplement only; required CI still applies.", flush=True)
    local_tools = changed & {"scripts/verify.sh", "scripts/pre-pr.py", LOCAL_TEST,
                             "scripts/lint-scope.py"}
    print(f"diff --check, UI={ui} controls={controls} wrapper={bool(local_tools)} "
          f"testClasses={sorted(modules)} Flyway(H2+PG)={migrations} PostgreSQL={args.pg_test}", flush=True)
    if modules and not (args.pg_test or migrations):
        print("JVM compilation only. Select relevant tests separately (--pg-test MODULE:CLASS for PostgreSQL).")
    if args.plan:
        print("PLAN ONLY: no checks executed.")
        return
    if subprocess.run(["git", "diff", "--check", base, "--"], cwd=ROOT, stdout=subprocess.DEVNULL).returncode:
        raise SystemExit(f"Whitespace or diff error. Review git diff --check {base} locally")
    if local_tools:
        run("bash", "-n", "scripts/verify.sh")
        if not python_test(LOCAL_TEST):
            raise SystemExit(f"Local checks failed, skipped or unavailable. Run {LOCAL_TEST} directly.")
    if controls:
        check_controls(base, changed)
    if ui:
        miniapp()
    if modules or args.pg_test or migrations:
        jvm(modules, args.pg_test, migrations)
    if not (ui or controls or modules or args.pg_test or migrations):
        print("Only git diff --check ran. No additional local profile selected.")
    else:
        print("Selected local checks passed.")


if __name__ == "__main__":
    try:
        main()
    except subprocess.CalledProcessError as error:
        print(f"pre-pr failed: {error.cmd[0]} exited with {error.returncode}", file=sys.stderr)
        sys.exit(error.returncode or 1)
    except (OSError, ElementTree.ParseError, json.JSONDecodeError) as error:
        sys.exit(f"pre-pr blocked: {error}")
