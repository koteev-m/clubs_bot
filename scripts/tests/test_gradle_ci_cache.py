#!/usr/bin/env python3
"""Exercise the Gradle cache policy and the narrowly scoped pre-task Maven 429 retry."""
import json
import os
from pathlib import Path
import re
import subprocess
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[2]
RETRY = ROOT / "scripts/retry-command.sh"
HELP = ("./gradlew help --dependency-verification=strict --no-configuration-cache "
        "--no-build-cache --console=plain").split()
VERIFY = ("./gradlew verifyResolvedProductionDependencyGraph --dependency-verification=strict "
          "--no-configuration-cache --console=plain").split()
INSTALL = ("./gradlew --no-daemon :app-bot:installDist -x test --dependency-verification=strict "
           "--no-configuration-cache --console=plain").split()
RATE_LIMIT = ("Could not GET 'https://repo.maven.apache.org/maven2/org/jetbrains/kotlin/"
              "kotlin-stdlib/2.2.20/kotlin-stdlib-2.2.20.pom'. "
              "Received status code 429 from server: Too Many Requests")
FAILURE = f"""FAILURE: Build failed with an exception.

* What went wrong:
A problem occurred configuring project ':buildSrc'.
> Could not resolve all artifacts for configuration 'classpath'.
   > Could not resolve org.jetbrains.kotlin:kotlin-stdlib:2.2.20.
     Required by:
         buildscript of project ':buildSrc'
      > Could not get resource 'https://plugins.gradle.org/m2/lib.pom'.
         > {RATE_LIMIT}
> There are 3 more failures with identical causes.

* Try:
> Get more help at https://help.gradle.org.

BUILD FAILED in 39s
"""


MIRROR = 'maven("https://maven-central.storage-download.googleapis.com/maven2") {'
KOTLIN = r'includeVersionByRegex("org\\.jetbrains\\.kotlin", ".+", "2\\.2\\.20")'
SWITCH = 'if (providers.environmentVariable("CLB_KOTLIN_MIRROR").orNull == "1") {'


def check_settings(source, build_src):
    # Compare complete declarations, including their order. Counting known lines
    # would also accept an extra repository, a second URL or a broader filter.
    lines = [line.strip() for line in source.splitlines() if line.strip() and not line.strip().startswith("//")]
    primary = [SWITCH, MIRROR, "content {", KOTLIN, "}", "}", "}"]
    fallback = [] if build_src else [
        MIRROR, "content {", r'includeGroupByRegex("org\\.jetbrains(\\..+)?")', 'includeGroup("io.ktor")', "}", "}"]
    plugins = ["gradlePluginPortal()"] if build_src else ["gradlePluginPortal()", "mavenCentral()"]
    expected = [
        "import org.gradle.api.initialization.resolve.RepositoriesMode",
        'rootProject.name = "buildSrc"' if build_src else 'rootProject.name = "bot_for_add_prod"',
        "pluginManagement {", "repositories {", *primary, *plugins, *fallback, "}", "}",
        "dependencyResolutionManagement {", "repositoriesMode.set(RepositoriesMode.FAIL_ON_PROJECT_REPOS)",
        "repositories {", *primary, "mavenCentral()", *fallback, "}", "}",
    ]
    if not build_src:
        expected.append('enableFeaturePreview("TYPESAFE_PROJECT_ACCESSORS")')
        # Leave the module inventory independent of repository policy.
        if not re.fullmatch(r'include\(\s*(?:"[\w:-]+"\s*,\s*)*"[\w:-]+"\s*,?\s*\)',
                            "\n".join(lines[len(expected):])):
            raise ValueError("unexpected statements after repository declarations")
    if lines[:len(expected)] != expected or (build_src and len(lines) != len(expected)):
        raise ValueError("unexpected Gradle repository contract")


class GradleCacheTest(unittest.TestCase):
    def test_kotlin_resolution_policy(self):
        self.assertIn("kotlinVersion=2.2.20", (ROOT / "gradle.properties").read_text().splitlines())
        for build_src in (True, False):
            path = (ROOT / "buildSrc" if build_src else ROOT) / "settings.gradle.kts"
            source = path.read_text()
            check_settings(source, build_src)
            portal_first = source.replace("gradlePluginPortal()", "", 1).replace(
                MIRROR, "gradlePluginPortal()\n" + MIRROR, 1)
            mutations = {
                "always": source.replace(SWITCH, "if (true) {", 1),
                "inverted": source.replace('== "1"', '!= "1"'),
                "http": source.replace("https://", "http://", 1),
                "origin": source.replace("storage-download.googleapis.com", "example.invalid", 1),
                "credentials": source.replace(MIRROR, MIRROR + "\ncredentials {}", 1),
                "version": source.replace(KOTLIN, 'includeGroup("org.jetbrains.kotlin")', 1),
                "group": source.replace(KOTLIN, KOTLIN + '\nincludeGroup("other")'),
                "order": portal_first,
                "local": source.replace("mavenCentral()", "mavenLocal()"),
                "project": source.replace("FAIL_ON_PROJECT_REPOS", "PREFER_SETTINGS"),
                "extra": source + '\nrepositories { maven("https://example.invalid") }\n',
            }
            for label, mutation in mutations.items():
                with self.subTest(file=path, mutation=label), self.assertRaises(ValueError):
                    check_settings(mutation, build_src)

    def test_live_setup_uses_pinned_basic_cache_and_supported_inputs(self):
        paths = sorted((ROOT / ".github/workflows").glob("*.yml"))
        # Check the live workflow steps, including aliases in the JVM workflow.
        loader = "puts JSON.generate(ARGV.map { |p| YAML.safe_load(File.read(p), aliases: true) })"
        workflows = json.loads(subprocess.check_output(
            ["ruby", "-ryaml", "-rjson", "-e", loader, *paths], text=True))
        checked = set()
        writer_jobs = []
        writer_policy = ("${{ github.job != 'unit-tests' || github.event_name != 'push' || "
                         "github.ref != 'refs/heads/main' }}")
        gradle_pin = "3f131e8634966bd73d06cc69884922b02e6faf92"
        for path, workflow in zip(paths, workflows):
            for job_id, job in workflow["jobs"].items():
                for step in job.get("steps", []):
                    action, _, revision = step.get("uses", "").partition("@")
                    inputs = step.get("with", {})
                    if action == "actions/setup-java":
                        self.assertNotEqual(inputs.get("cache"), "gradle", path.name)
                    if action not in {"gradle/actions/setup-gradle", "gradle/actions/dependency-submission"}:
                        continue
                    with self.subTest(workflow=path.name, job=job_id):
                        checked.add(path.stem)
                        self.assertEqual(revision, gradle_pin)
                        self.assertEqual(inputs["cache-provider"], "basic")
                        self.assertEqual(inputs["gradle-version"], "wrapper")
                        if path.stem == "tests":
                            self.assertEqual(inputs["cache-read-only"], writer_policy)
                            if job_id == "unit-tests":
                                writer_jobs.append(job_id)
                        else:
                            self.assertIs(inputs["cache-read-only"], True)
                        if action == "gradle/actions/setup-gradle":
                            self.assertIs(inputs["cache-disabled"], False)
                            allowed = {"cache-provider", "gradle-version", "cache-disabled", "cache-read-only"}
                            if path.stem == "dependency-submission":
                                self.assertIs(inputs["validate-wrappers"], True)
                                allowed.add("validate-wrappers")
                            self.assertLessEqual(set(inputs), allowed)
        self.assertEqual(checked, {"build-static", "dependency-drift", "dependency-submission",
                                   "lint", "sca", "security-scan", "static-check", "tests"})
        self.assertEqual(writer_jobs, ["unit-tests"])

    def test_submission_restores_before_retrying_only_verification(self):
        path = ROOT / ".github/workflows/dependency-submission.yml"
        loader = "puts JSON.generate(YAML.safe_load(File.read(ARGV[0]), aliases: true))"
        workflow = json.loads(subprocess.check_output(["ruby", "-ryaml", "-rjson", "-e", loader, path], text=True))
        steps = workflow["jobs"]["submit"]["steps"]
        self.assertEqual([step.get("uses", "").split("@")[0] for step in steps], [
            "actions/checkout", "actions/setup-java", "gradle/actions/setup-gradle",
            "", "gradle/actions/dependency-submission",
        ])
        self.assertEqual(steps[3]["run"].split(), ["./scripts/retry-command.sh", "--maven-429", *VERIFY])
        self.assertEqual(steps[4]["with"]["dependency-graph"], "generate-and-submit")
        self.assertIs(steps[4]["with"]["dependency-graph-continue-on-failure"], False)
        self.assertIn("--dependency-verification=strict", steps[4]["with"]["additional-arguments"].split())
        for step in steps:
            self.assertNotIn("continue-on-error", step)
            self.assertNotIn("if", step)

    def test_docker_runs_exact_guarded_distribution_build(self):
        source = (ROOT / "Dockerfile").read_text()
        distribution = source.index("./gradlew --version")
        self.assertLess(distribution, source.index("COPY . ."))
        self.assertNotIn("--mount=", source[:distribution])
        self.assertIn("target=/root/.gradle/caches ", source)
        self.assertIn("scripts/retry-command.sh --maven-429 " + " ".join(INSTALL), source)

    def test_docker_shares_only_the_verified_module_cache_before_source_changes(self):
        source = (ROOT / "Dockerfile").read_text().replace("\\\n", " ")
        seed, build = source.split("FROM wrapper AS gradle-config\n")[1].split("FROM wrapper AS builder\n")
        self.assertTrue(build.startswith("COPY . .\n"))
        self.assertNotIn("--mount=", seed)
        self.assertEqual(seed.split("RUN ", 1)[0].split(), [
            "COPY", "--parents", "gradle/", "buildSrc/", "settings.gradle.kts", "build.gradle.kts",
            "gradle.properties", "*/build.gradle.kts", "tools/perf/build.gradle.kts", "scripts/retry-command.sh", "./",
        ])
        self.assertIn("scripts/retry-command.sh --maven-429 " + " ".join(HELP) + " &&",
                      " ".join(seed.split()))
        self.assertIn("mv /root/.gradle/caches/modules-2 /opt/modules-2", seed)
        self.assertIn("--mount=type=bind,from=gradle-config,source=/opt/modules-2,target=/opt/gradle-ro/modules-2",
                      build.split())
        self.assertIn("GRADLE_RO_DEP_CACHE=/opt/gradle-ro scripts/retry-command.sh --maven-429 " +
                      " ".join(INSTALL), build)

    def test_docker_config_retry_is_bounded_and_rejects_mixed_errors(self):
        self.assertEqual(self.run_fixture(FAILURE, HELP, failures=2), (0, 3))
        self.assertEqual(self.run_fixture(FAILURE, HELP, failures=3), (39, 3))
        self.assertEqual(self.run_fixture(FAILURE + "Dependency verification failed\n", HELP), (39, 1))
        self.assertEqual(self.run_fixture("> Task :buildSrc:compileKotlin\n" + FAILURE, HELP), (39, 1))
        self.assertEqual(self.run_fixture(FAILURE, HELP + ["--refresh-dependencies"]), (2, 0))

    def exercise(self, diagnostics, args, attempts="3", mode=("--maven-429",), handoff=False):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            wrapper = root / "gradlew"
            wrapper.write_text('#!/bin/sh\necho "$CLB_KOTLIN_MIRROR" >>calls\n'
                               'file=diagnostic$(wc -l <calls | tr -d " ")\n'
                               'if [ ! -f "$file" ]; then exit 0; fi\n'
                               'cat "$file" >&2\nexit 39\n')
            wrapper.chmod(0o700)
            for n, diagnostic in enumerate(diagnostics, 1):
                (root / f"diagnostic{n}").write_text(diagnostic)
            calls = root / "calls"
            calls.touch()
            job = root / "env"
            job.touch()
            result = subprocess.run([RETRY, *mode, *args], cwd=root,
                                    env=dict(os.environ, RETRY_DELAY_SECONDS="0",
                                             RETRY_MAX_ATTEMPTS=attempts, CLB_KOTLIN_MIRROR="1",
                                             CLB_MAVEN_HANDOFF="job" if handoff else "", GITHUB_ENV=str(job)),
                                    text=True, capture_output=True, timeout=5)
            return result.returncode, "".join(calls.read_text().splitlines()), job.read_text()

    def run_fixture(self, diagnostic, args=INSTALL, attempts="3", failures=1, mode=("--maven-429",)):
        status, modes, export = self.exercise([diagnostic] * failures, args, attempts, mode)
        self.assertEqual(export, "")
        return status, len(modes)

    def test_handoff_only_after_success_and_two_matching_failures(self):
        other = FAILURE.replace("org/jetbrains/kotlin/", "org/jetbrains/kotlinx/")
        mixed = FAILURE.replace("> There are", "   > " + RATE_LIMIT.replace("2.2.20", "2.2.21") + "\n> There are")
        for failures, expected in (
            ([], "0"), ([FAILURE], "00"), ([FAILURE, FAILURE.replace("GET", "HEAD")], "001"),
            ([other, FAILURE], "000"), ([FAILURE, other], "000"), ([mixed, FAILURE], "000"),
            ([FAILURE, FAILURE.replace("/2.2.20/", "/2.2.21/")], "000"),
            ([FAILURE, FAILURE.replace("/kotlin-stdlib/", "/nested/kotlin-stdlib/")], "000"),
        ):
            with self.subTest(failures=failures):
                self.assertEqual(self.exercise(failures, HELP, handoff=True),
                                 (0, expected, f"CLB_KOTLIN_MIRROR={expected[-1]}\n"))
        self.assertEqual(self.exercise([FAILURE] * 2, HELP, "2", handoff=True), (39, "00", ""))
        self.assertEqual(self.exercise([FAILURE] * 2, INSTALL), (0, "001", ""))
        for invalid in (FAILURE.replace("429 from", "503 from"), "Connect timed out",
                        "Dependency verification failed\n" + FAILURE,
                        "> Task :buildSrc:compileKotlin UP-TO-DATE\n" + FAILURE):
            self.assertEqual(self.exercise([FAILURE, invalid], HELP, handoff=True), (39, "00", ""))
            self.assertEqual(self.exercise([FAILURE, FAILURE, invalid], HELP, handoff=True), (39, "001", ""))

    def test_partial_cache_jar_download_requires_matching_coordinate_and_url(self):
        # Gradle 9.2 uses a different diagnostic when only the JAR is missing.
        jar = FAILURE.replace(
            "resolve org.jetbrains.kotlin:kotlin-stdlib:2.2.20.",
            "download kotlin-stdlib-2.2.20.jar (org.jetbrains.kotlin:kotlin-stdlib:2.2.20)",
        ).replace("     Required by:\n         buildscript of project ':buildSrc'\n", "").replace(".pom", ".jar")
        self.assertEqual(self.exercise([jar, jar], HELP, handoff=True), (0, "001", "CLB_KOTLIN_MIRROR=1\n"))
        variant = jar.replace("kotlin-stdlib", "kotlin-gradle-plugin-api").replace(
            "2.2.20.jar", "2.2.20-gradle813.jar")
        self.assertEqual(self.exercise([variant, variant], HELP, handoff=True), (0, "001", "CLB_KOTLIN_MIRROR=1\n"))
        for mismatch in (
            variant.replace("gradle813", "other"),
            variant.replace("gradle813", "gradle811", 1),
            jar.replace("kotlin:kotlin-stdlib:", "kotlin:kotlin-other:"),
            jar.replace("/kotlin-stdlib/", "/kotlin-other/"),
            jar.replace("2.2.20)", "2.2.21)"),
            jar.replace("org.jetbrains.kotlin:", "org.jetbrains.kotlinx:"),
            jar.replace("429 from", "403 from"),
            jar.replace(RATE_LIMIT.replace(".pom", ".jar"), "Dependency verification failed"),
        ):
            with self.subTest(mismatch=mismatch):
                self.assertEqual(self.exercise([mismatch], HELP, handoff=True), (39, "0", ""))

    def test_live_gradle_entry_points(self):
        # Only the producer step may explicitly pass a fixed bit to the rest of its job.
        producers = {"tests", "dependency-submission", "lint", "static-check"}
        expected = producers | {"build-static", "dependency-drift", "sca", "security-scan"}
        files = sorted((ROOT / ".github/workflows").glob("*.yml"))
        loader = "puts JSON.generate(ARGV.map { |p| YAML.safe_load(File.read(p), aliases: true) })"
        workflows = json.loads(subprocess.check_output(["ruby", "-ryaml", "-rjson", "-e", loader, *files], text=True))
        seen = set()
        for path, workflow in zip(files, workflows):
            # Only the successful wrapper writes this value. An env override
            # on a downstream step would silently undo the cache handoff.
            self.assertNotIn("CLB_KOTLIN_MIRROR", workflow.get("env", {}), path.name)
            self.assertNotIn("CLB_MAVEN_HANDOFF", workflow.get("env", {}), path.name)
            for job_name, job in workflow["jobs"].items():
                self.assertNotIn("CLB_KOTLIN_MIRROR", job.get("env", {}), job_name)
                self.assertNotIn("CLB_MAVEN_HANDOFF", job.get("env", {}), job_name)
                steps = job.get("steps", [])
                for step in steps:
                    self.assertNotIn("CLB_KOTLIN_MIRROR", step.get("env", {}), step.get("name"))
                    command = step.get("run", "").replace("\\\n", " ").split()
                    transfer = step.get("env", {}).get("CLB_MAVEN_HANDOFF")
                    if command[:2] != ["./scripts/retry-command.sh", "--maven-429"]:
                        self.assertIsNone(transfer)
                        continue
                    with self.subTest(workflow=path.stem, job=job_name):
                        self.assertNotIn((path.stem, job_name), seen)
                        seen.add((path.stem, job_name))
                        active = path.stem in producers
                        self.assertEqual(transfer, "job" if active else None)
                        self.assertEqual(self.exercise([FAILURE, FAILURE], command[2:], handoff=active),
                                         (0, "001", "CLB_KOTLIN_MIRROR=1\n" if active else ""))
                        self.assertEqual(self.exercise(["> Task :compileKotlin\n" + FAILURE], command[2:]),
                                         (39, "0", ""))
        self.assertEqual({name for name, _ in seen}, expected)
        self.assertEqual({job for name, job in seen if name == "tests"}, {"unit-tests", "integration-tests"})

    def test_retries_only_pre_task_central_rate_limits(self):
        self.assertEqual(self.run_fixture(FAILURE), (0, 2))
        self.assertEqual(self.run_fixture(FAILURE.replace("Could not GET", "Could not HEAD"),
                                          failures=3), (39, 3))
        for message in (
            "Dependency verification failed", "Compilation error", "There were failing tests",
            "> Task :app-bot:compileKotlin FAILED\n" + FAILURE,
            FAILURE + "unrelated fatal error\n",
            FAILURE.replace("3 more failures with identical causes.", "mixed failures"),
            FAILURE.replace("repo.maven.apache.org/", "other.example/"),
            FAILURE.replace("repo.maven.apache.org/", "maven-central.storage-download.googleapis.com/"),
            FAILURE.replace("429 from server", "403 from server"),
            FAILURE.replace("* Try:", "> Dependency verification failed for configuration 'classpath'.\n\n* Try:"),
            FAILURE.replace("* Try:", "> Could not resolve other:missing:1.\n\n* Try:"),
            FAILURE.replace("BUILD FAILED in 39s", ""),
            FAILURE + FAILURE,
        ):
            with self.subTest(message=message):
                self.assertEqual(self.run_fixture(message), (39, 1))

    def test_submission_retries_only_pure_pre_task_429(self):
        # Both #616 attempts included a nested BOM failure after the first Central 429.
        nested = FAILURE.replace("> There are", f"""   > Could not resolve org.jetbrains.kotlin:kotlin-gradle-plugin:2.2.20.
      > Could not parse POM https://plugins.gradle.org/m2/plugin.pom
         > Could not resolve org.jetbrains.kotlin:kotlin-gradle-plugins-bom:2.2.20.
            > {RATE_LIMIT.replace("kotlin-stdlib", "kotlin-gradle-plugins-bom")}
> There are""")
        self.assertEqual(self.run_fixture(nested, VERIFY, failures=0), (0, 1))
        self.assertEqual(self.run_fixture(nested, VERIFY), (0, 2))
        self.assertEqual(self.run_fixture(nested.replace("GET", "HEAD"), VERIFY, failures=2), (0, 3))
        self.assertEqual(self.run_fixture(nested, VERIFY, failures=3), (39, 3))
        for diagnostic in (
            nested.replace("429 from server", "403 from server", 1),
            FAILURE.replace("repo.maven.apache.org/", "other.example/"),
            "> Task :verifyResolvedProductionDependencyGraph FAILED\n" + FAILURE,
            FAILURE.replace("* Try:", "> Dependency verification failed for configuration 'classpath'.\n\n* Try:"),
        ):
            with self.subTest(diagnostic=diagnostic):
                self.assertEqual(self.run_fixture(diagnostic, VERIFY), (39, 1))
        for args in (VERIFY + ["ForceDependencyResolutionPlugin_resolveAllDependencies"],
                     VERIFY + ["--refresh-dependencies"], VERIFY[:2] + VERIFY[3:],
                     [*VERIFY[:2], "--dependency-verification=off", *VERIFY[3:]]):
            with self.subTest(args=args):
                self.assertEqual(self.run_fixture(FAILURE, args), (2, 0))

    def test_rejects_other_invocations_and_unbounded_attempts(self):
        for args in (["./gradlew", "test"], ["./gradlew", "help", "test"], INSTALL + ["build"],
                     ["./gradlew", "--no-daemon :app-bot:installDist", *INSTALL[3:]]):
            with self.subTest(args=args):
                self.assertEqual(self.run_fixture(FAILURE, args=args), (2, 0))
        self.assertEqual(self.run_fixture(FAILURE, attempts="4"), (2, 0))
        self.assertEqual(self.run_fixture(FAILURE, mode=()), (2, 0))


if __name__ == "__main__":
    unittest.main()
