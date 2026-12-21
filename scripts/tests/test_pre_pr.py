"""Regression tests for local selection. No network, checkout mutations or Docker."""
import contextlib
import hashlib
import importlib.util
import io
import json
import os
from pathlib import Path
import subprocess
import tempfile
import unittest
from unittest.mock import patch

SPEC = importlib.util.spec_from_file_location("pre_pr", Path(__file__).resolve().parents[1] / "pre-pr.py")
pre = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(pre)


class LocalChecks(unittest.TestCase):
    def test_scope(self):
        self.assertEqual(pre.plan({"docs/ops/PROJECT_STATUS.md"}), (False, False, set(), False))
        self.assertEqual(pre.plan({"miniapp/src/contract.ts", "miniapp/pnpm-lock.yaml"}), (True, False, set(), False))
        self.assertEqual(pre.plan({"core-security/src/main/kotlin/Auth.kt"}), (True, False, {"core-security"}, False))
        self.assertEqual(pre.plan({"app-bot/src/test/kotlin/ClockTest.kt", "scripts/deploy/helper.py"}),
                         (False, True, {"app-bot"}, False))

    def test_v118_and_standalone_migrations_select_both_profiles(self):
        for vendor in ("h2", "postgresql", "common"):
            sql = pre.MIGRATION_ROOT + vendor + "/V118__network_display_name.sql"
            self.assertEqual(pre.plan({sql}), (False, False, set(), True))
            mixed = {sql, "miniapp/src/modules/client/onboarding-b.test.tsx",
                     "core-data/src/main/kotlin/NetworkProfile.kt", "app-bot/src/main/kotlin/ClientOnboardingRoutes.kt"}
            self.assertEqual(pre.plan(mixed), (True, False, {"app-bot", "core-data"}, True))

    def test_changed_paths_include_untracked_and_both_sides_of_a_move(self):
        replies = [b"ref\n", b"base\n", b"miniapp/src/new name.ts\0", b"", b"", b"", b"scripts/x\0docs/x\0"]
        with patch.object(pre, "git", side_effect=replies) as git:
            self.assertEqual(pre.candidate("main"), ("base", {"scripts/x", "docs/x", "miniapp/src/new name.ts"}))
            self.assertIn("--no-renames", git.call_args.args)

    def test_partial_staging_or_ambiguous_base_blocks(self):
        for replies in ([b"ref", b"one\ntwo\n"], [b"ref", b"base", b"", b"", b"x"],
                        [b"ref", b"base", b"", b"x", b"", b"x"],
                        [b"ref", b"base", b"x", b"x", b"", b""]):
            with patch.object(pre, "git", side_effect=replies), self.assertRaises(SystemExit):
                pre.candidate("main")

    def test_refuse_linked_inputs(self):
        with tempfile.TemporaryDirectory() as tmp, patch.object(pre, "ROOT", Path(tmp).resolve()):
            (pre.ROOT / "x").symlink_to("absent")
            with patch.object(pre, "names", return_value={"x"}), self.assertRaises(SystemExit):
                list(pre.visible("x"))

    def test_ui_preserves_caller_and_uses_utc_and_frozen_ci_install(self):
        env = dict(os.environ)
        with patch.object(pre, "visible", return_value=[]), patch.object(pre.subprocess, "run") as command, \
                patch.object(pre, "check_vitest") as verify, \
                contextlib.redirect_stdout(io.StringIO()):
            pre.miniapp()
        calls = command.call_args_list
        for invocation in calls:
            child = invocation.kwargs["env"]
            self.assertEqual([child[k] for k in ("TZ", "LC_ALL", "LANG", "CI")],
                             ["UTC", "C.UTF-8", "C.UTF-8", "true"])
            self.assertTrue(invocation.kwargs["check"])
        commands = [c.args[0] for c in calls]
        self.assertEqual(commands[1][-3:], ("install", "--frozen-lockfile", "--ignore-scripts"))
        self.assertEqual(commands[2], ("npm", "run", "typecheck"))
        self.assertEqual(commands[3][:3], ("npm", "test", "--"))
        self.assertIn("--reporter=json", commands[3])
        self.assertIn(f"--outputFile={verify.call_args.args[0]}", commands[3])
        self.assertEqual([c[1] for c in commands[-2:]], ["scripts/validate-miniapp-dist.sh"] * 2)
        self.assertEqual(env, dict(os.environ))
        self.assertFalse(calls[0].kwargs["cwd"].exists())

    def test_ui_stops_on_test_failure(self):
        failure = subprocess.CalledProcessError(1, "test")
        with patch.object(pre, "visible", return_value=[]), patch.object(pre, "run", side_effect=[0, 0, 0, failure]), \
                self.assertRaises(subprocess.CalledProcessError):
            pre.miniapp()

    def test_zero_exit_without_complete_vitest_evidence_is_not_a_pass(self):
        with tempfile.TemporaryDirectory() as tmp:
            report = Path(tmp) / "vitest.json"
            with self.assertRaises(SystemExit):
                pre.check_vitest(report)
            for cases in ([], [{"status": "pending"}], [{"status": "failed"}]):
                report.write_text(json.dumps(dict(success=True, numPassedTests=1, numTotalTests=1,
                                                  testResults=[dict(assertionResults=cases)])))
                with self.assertRaises(SystemExit):
                    pre.check_vitest(report)

    def test_missing_tool_or_failed_command_never_reaches_success(self):
        for failure in (FileNotFoundError(), subprocess.CalledProcessError(2, ["npm"])):
            out = io.StringIO()
            with patch.object(pre, "candidate", return_value=("head", {"miniapp/src/edit.ts"})), \
                    patch.object(pre.sys, "argv", ["pre-pr"]), patch.object(pre.subprocess, "run",
                    return_value=subprocess.CompletedProcess([], 0)), patch.object(pre, "run", side_effect=failure), \
                    patch.object(pre, "visible", return_value=[]), contextlib.redirect_stdout(out), \
                    self.assertRaises(type(failure)):
                pre.main()
            self.assertNotIn("checks passed", out.getvalue())

    def test_empty_or_skipped_python_suite_blocks(self):
        for summary in (b"", b"Ran 0 tests in 0.0s\n\nOK\n", b"Ran 1 test in 0.0s\n\nOK (skipped=1)\n"):
            with patch.object(pre.subprocess, "run", return_value=subprocess.CompletedProcess([], 0, stderr=summary)):
                self.assertFalse(pre.python_test("test.py"))

    def test_flyway_requires_both_fresh_reports_even_with_explicit_filter(self):
        versions = "Launcher JVM: 21.0.2"
        extra = "com.example.bot.data.ExamplePostgresIT"
        with patch.object(pre.subprocess, "check_output", return_value=versions), \
                patch.object(pre, "check_report") as report, patch.object(pre, "run") as run, \
                contextlib.redirect_stdout(io.StringIO()):
            pre.jvm({"core-data"}, "core-data:" + extra, True)
        self.assertEqual(run.call_args.args.count(":core-data:test"), 1)
        self.assertIn("--dependency-verification=strict", run.call_args.args)
        self.assertIn("-PrunIT=true", run.call_args.args)
        self.assertIn("--rerun", run.call_args.args)
        self.assertEqual({c.args[1] for c in report.call_args_list}, pre.FLYWAY | {extra})

    def test_chain_reports_next_consumers_and_rejects_stale_and_corrupt_links(self):
        def pin(data):
            return hashlib.sha256(data).hexdigest().encode()

        old = {"helper": b"v1", "runner": pin(b"v1"), "consumer": pin(pin(b"v1")), "history.md": pin(b"v1")}
        new = dict(old, helper=b"v2")
        with contextlib.redirect_stdout(io.StringIO()) as output:
            self.assertEqual(pre.pin_errors(old, new), ["sha256: 'helper' -> 'runner'"])
        self.assertIn("'runner' -> 'consumer'", output.getvalue())
        new["runner"] = pin(b"v2")
        new["consumer"] = pin(b"unrelated")
        self.assertEqual(pre.pin_errors(old, new), ["sha256: 'runner' -> 'consumer'"])
        new["consumer"] = pin(pin(b"v2"))
        self.assertEqual(pre.pin_errors(old, new), [])
        with contextlib.redirect_stdout(io.StringIO()):
            self.assertTrue(pre.pin_errors(old, dict(old, runner=b"pin removed")))

    def test_blob_and_sha_are_independent(self):
        def line(v):
            return b" ".join(pre.digests(v).values())

        old = {"a": b"v1", "b": line(b"v1")}
        mixed = {"a": b"v2", "b": line(b"v2").split()[0] + b" " + old["b"].split()[1]}
        self.assertEqual(pre.pin_errors(old, mixed), ["blob: 'a' -> 'b'"])

    def test_snapshot_with_identical_bytes_is_not_the_live_source(self):
        live, snapshot = "deploy/helper.py", "archive/deploy/helper.py"
        def reference(path, data):
            return b"'" + path.encode() + b"': '" + hashlib.sha256(data).hexdigest().encode() + b"'"

        old = {live: b"old", snapshot: b"old", "runner": reference(live, b"old"),
               "history": reference(snapshot, b"old"), "unqualified": reference("helper.py", b"old")}
        for path, consumer in [(live, "runner"), (snapshot, "history")]:
            changed = {**old, path: b"new"}
            with contextlib.redirect_stdout(io.StringIO()) as log:
                self.assertEqual(pre.pin_errors(old, changed), [f"sha256: {path!r} -> {consumer!r}"])
                changed[consumer] = reference(path, b"new")
                self.assertEqual(pre.pin_errors(old, changed), [])
            self.assertIn("Ambiguous source in 'unqualified'", log.getvalue())

    def test_all_control_errors_survive_without_logging_fragments(self):
        outcomes = [subprocess.CompletedProcess([], 1, stderr=b"private sample"),
                    subprocess.CompletedProcess([], 0, stderr=b"OK (skipped=1)")]
        with patch.object(pre, "base_controls", return_value={}), patch.object(pre, "visible", return_value=[]), \
                patch.object(pre.subprocess, "run", side_effect=outcomes), self.assertRaises(SystemExit) as exc:
            pre.check_controls("base", {"scripts/deploy/remote-compose-release.sh"})
        self.assertIn(pre.LITERAL_TEST, str(exc.exception))
        self.assertIn(pre.FRONTEND_TEST, str(exc.exception))
        self.assertNotIn("private sample", str(exc.exception))

    def test_quiesced_validator_uses_only_the_repository_relative_source(self):
        live = "scripts/deploy/release_private_root.py"
        snapshot = "archive/" + live
        def validator(content):
            return b'sha256sum "$repository_root/' + live.encode() + b'" = ' + hashlib.sha256(content).hexdigest().encode()

        before = {live: b"old", snapshot: b"old", "validator": validator(b"old")}
        with contextlib.redirect_stdout(io.StringIO()):
            self.assertEqual(pre.pin_errors(before, {**before, snapshot: b"new"}), [])
            changed = {**before, live: b"new"}
            self.assertEqual(pre.pin_errors(before, changed), [f"sha256: {live!r} -> 'validator'"])
            self.assertEqual(pre.pin_errors(before, {**changed, "validator": validator(b"new")}), [])

    def test_pg_class_requires_fresh_xml_and_no_skips(self):
        suite = "com.example.bot.ClockPostgresIT"
        xml = (f'<testsuite name="{suite}" tests="1" skipped="0" failures="0" errors="0">'
               f'<testcase classname="{suite}" name="clock"/></testsuite>')
        with tempfile.TemporaryDirectory() as tmp:
            report = Path(tmp) / f"TEST-{suite}.xml"
            for bad in [None, xml.replace('skipped="0"', 'skipped="1"'), xml.replace('tests="1"', 'tests="2"'),
                        xml.replace('name="clock"/>', 'name="clock"><skipped/></testcase>')]:
                if bad:
                    report.write_text(bad)
                with self.assertRaises(SystemExit):
                    pre.check_report(report, suite, 1)
            report.write_text(xml)
            os.utime(report, ns=(0, 0))
            with self.assertRaises(SystemExit):
                pre.check_report(report, suite, 1)
            report.write_text(xml)
            with contextlib.redirect_stdout(io.StringIO()):
                pre.check_report(report, suite, 1)

    def test_actual_ci_validator_rejects_incomplete_or_repeated_flyway_cases(self):
        with tempfile.TemporaryDirectory() as tmp:
            report = Path(tmp) / "TEST-smoke.xml"
            for suite in pre.FLYWAY:
                cases = pre.smoke_cases(suite)
                self.assertGreaterEqual(len(cases), 2)
                if suite == pre.PG_SMOKE:
                    self.assertIn("postgres atomic refund migration preserves legacy actions", cases)
                for selected in (cases[:-1], cases[:-1] + cases[:1], cases):
                    body = "".join(f'<testcase classname="{suite}" name="{name}()"/>' for name in selected)
                    report.write_text(f'<testsuite name="{suite}" tests="{len(selected)}" skipped="0" '
                                      f'errors="0" failures="0">{body}</testsuite>')
                    if selected == cases:
                        with contextlib.redirect_stdout(io.StringIO()):
                            pre.check_report(report, suite, 1)
                    else:
                        with self.assertRaises(SystemExit):
                            pre.check_report(report, suite, 1)

    def test_wrong_jdk_prevents_build(self):
        with patch.object(pre.subprocess, "check_output", return_value="Launcher JVM: 8.0"), \
                patch.object(pre, "run") as run, contextlib.redirect_stdout(io.StringIO()):
            with self.assertRaises(SystemExit):
                pre.jvm({"app-bot"}, None)
            run.assert_not_called()


if __name__ == "__main__":
    unittest.main()
