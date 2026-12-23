#!/usr/bin/env python3
"""Focused wrapper regressions; real pinned Docker tests are explicitly opt-in.

Every Git repository/credential here is synthetic and disposable. No JVMs.
"""
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import subprocess
import tempfile
import unittest
from unittest import mock

ROOT = Path(__file__).resolve().parents[2]
SPEC = importlib.util.spec_from_file_location('secret_scan', ROOT / 'scripts/secret-scan.py')
SCAN = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(SCAN)


def git(repo, *args):
    env = dict(os.environ, GIT_CONFIG_GLOBAL=os.devnull, GIT_CONFIG_SYSTEM=os.devnull,
               GIT_AUTHOR_NAME='Synthetic', GIT_AUTHOR_EMAIL='fixture@example.invalid',
               GIT_COMMITTER_NAME='Synthetic', GIT_COMMITTER_EMAIL='fixture@example.invalid')
    result = subprocess.run(['git', '-C', str(repo), *args], env=env,
                            capture_output=True, timeout=20)
    if result.returncode:
        raise AssertionError('Disposable Git fixture operation failed')
    return result.stdout.decode().strip()


def commit(repo):
    git(repo, 'add', '--all')
    return git(repo, 'commit', '-qm', 'synthetic scanner regression')


class WrapperUnitTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory(prefix='clb-secret-unit-')
        self.addCleanup(temp.cleanup)
        self.temp = Path(temp.name).resolve()
        self.report = self.temp / 'report.json'
        self.report.write_text('[]')

    def result(self, text='INF scanned ~12 bytes\nINF no leaks found\n', code=0):
        return subprocess.CompletedProcess([], code, b'', text.encode())

    def test_nonempty_complete_scan(self):
        result = SCAN.parse_result(self.result(), self.report, False)
        self.assertEqual(result['scanned_bytes'], 12)

    def test_zero_missing_and_partial_scans_fail_closed(self):
        for text, history in [
            ('INF scanned ~0 bytes\nINF no leaks found\n', False),
            ('INF no leaks found\n', False),
            ('INF 0 commits scanned.\nINF scanned ~12 bytes\nINF no leaks found\n', True),
            ('INF scanned ~12 bytes\nINF no leaks found\n', True),
            ('ERR git source unavailable\nINF scanned ~12 bytes\nINF no leaks found\n', False),
            ('fatal: git source unavailable\nINF 1 commits scanned.\nINF scanned ~12 bytes\nINF no leaks found\n', True),
            ('WRN partial scan\nINF scanned ~12 bytes\nINF no leaks found\n', False),
        ]:
            with self.subTest(history=history, text=text), self.assertRaises(SCAN.ScanError):
                SCAN.parse_result(self.result(text), self.report, history)

    def test_report_failure_and_exit_disagreement(self):
        for value, code in [('[]', 1), ('{}', 0), ('[]', 128)]:
            self.report.write_text(value)
            with self.assertRaises(SCAN.ScanError):
                SCAN.parse_result(self.result(code=code), self.report, False)
        self.report.unlink()
        self.report.symlink_to(self.temp / 'missing')
        with self.assertRaises(SCAN.ScanError):
            SCAN.parse_result(self.result(), self.report, False)

    def test_malformed_finding_has_static_error(self):
        self.report.write_text('[42]')
        with self.assertRaises(SCAN.ScanError):
            SCAN.parse_result(self.result('INF scanned ~90 bytes\nWRN leaks found: 1\n', 1), self.report, False)

    def test_container_timeout_and_cancellation_cleanup(self):
        for error in (subprocess.TimeoutExpired('synthetic', 1), KeyboardInterrupt()):
            for cleanup_code in (0, 1):
                with mock.patch.object(SCAN.subprocess, 'run', side_effect=[
                    error, subprocess.CompletedProcess([], cleanup_code, b'', b'')]) as run:
                    with self.assertRaises(SCAN.ScanError) as caught:
                        SCAN.container(['docker', 'run'], ['version'])
                    self.assertEqual(run.call_args_list[1].args[0][:3], ['docker', 'rm', '-f'])
                    self.assertEqual('unconfirmed' in str(caught.exception), bool(cleanup_code))

    def test_only_metadata_leaves_report(self):
        value = hashlib.sha256(b'non-secret sentinel').hexdigest()
        row = dict(RuleID='generic-api-key', File='fixture.txt', StartLine=1, Commit='',
                   Fingerprint='fixture.txt:generic-api-key:1', Secret=value, Match=value,
                   Message=value, Link='https://invalid.example/' + value)
        self.report.write_text(json.dumps([row]))
        result = SCAN.parse_result(self.result('INF scanned ~90 bytes\nWRN leaks found: 1\n', 1), self.report, False)
        SCAN.write_sarif(self.temp / 'out.sarif', 'current-source', result['findings'])
        self.assertNotIn(value, json.dumps(result))
        self.assertNotIn(value, (self.temp / 'out.sarif').read_text())

    def test_only_commit_scoped_unique_fingerprints(self):
        for text in ['file:rule:1', 'a' * 40 + ':file:rule:1\n' + 'a' * 40 + ':file:rule:1',
                     'a' * 40 + ':file:rule:*']:
            self.report.write_text(text)
            with self.assertRaises(SCAN.ScanError):
                SCAN.validate_ignore(self.report)
        SCAN.validate_ignore(ROOT / '.gitleaksignore')
        entries = [s for s in (ROOT / '.gitleaksignore').read_text().splitlines() if s and not s.startswith('#')]
        self.assertEqual(len(entries), 6)

    def test_repository_historical_fingerprints_are_exact(self):
        SCAN.validate_ignore(ROOT / '.gitleaksignore')
        entries = [line.strip() for line in (ROOT / '.gitleaksignore').read_text().splitlines()
                   if line.strip() and not line.lstrip().startswith('#')]
        expected = {
            '6ec7be88e320990506553c8a5660b5668d41e35b:docs/product/CONCEPT_CODE_GAP.md:generic-api-key:424',
            '119181e921c19f177dad97120a42c3bc3af66d35:core-data/src/test/kotlin/com/example/bot/data/client/onboarding/OnboardingFoundationContract.kt:generic-api-key:63',
            'f06af8dfcbb301d0cb037a9960347ef3e5430435:core-data/src/test/kotlin/com/example/bot/data/repo/PaymentsRepositoryH2Test.kt:generic-api-key:80',
            'f88a089df8b0b78874bc069592a40d472cfe4108:scripts/dev-env.sh:telegram-bot-api-token:5',
            '91683210bc776488a3f2ff13c675807a04f630b9:miniapp/tests/channel-posts.spec.ts:generic-api-key:6',
            '91683210bc776488a3f2ff13c675807a04f630b9:miniapp/tests/channel-posts.spec.ts:generic-api-key:73',
        }
        self.assertEqual(set(entries), expected)
        self.assertEqual(len(entries), len(expected))

    def test_snapshot_includes_untracked_and_refuses_symlinks(self):
        repo = self.temp / 'repo'; repo.mkdir(); git(repo, 'init', '-q')
        (repo / 'untracked.txt').write_text('synthetic input')
        snap = self.temp / 'snap'; snap.mkdir()
        self.assertEqual(SCAN.candidate_snapshot(repo, snap)['files'], 1)
        self.assertEqual((snap / 'untracked.txt').read_text(), 'synthetic input')
        (repo / 'link').symlink_to(self.report)
        with self.assertRaises(SCAN.ScanError):
            SCAN.candidate_snapshot(repo)

    def test_empty_and_broken_common_dir_refuse(self):
        repo = self.temp / 'repo'; repo.mkdir(); git(repo, 'init', '-q')
        with self.assertRaises(SCAN.ScanError):
            SCAN.candidate_snapshot(repo)
        with self.assertRaises(SCAN.ScanError):
            SCAN.repository_state(repo)
        linked = self.temp / 'linked'; linked.mkdir()
        (linked / '.git').write_text('gitdir: /nonexistent-clb-synthetic-git\n')
        with self.assertRaises(SCAN.ScanError):
            SCAN.repository_state(linked)

    def test_readonly_mounts_and_pinned_scanner(self):
        repo = self.temp / 'repo'; common = self.temp / 'common'
        command = SCAN.docker_command(repo, {'common_dir': str(common)}, self.temp / 'source', self.temp / 'out', SCAN.IMAGE)
        mounts = [command[i + 1] for i, arg in enumerate(command) if arg == '--mount']
        self.assertEqual(sum(m.endswith(',readonly') for m in mounts), 3)
        self.assertIn('--read-only', command)
        self.assertIn('--network=none', command)
        with self.assertRaises(SCAN.ScanError):
            SCAN.docker_command(repo, {'common_dir': str(common)}, repo, repo, 'unpinned:latest')



class SelfcheckIntegrationTest(unittest.TestCase):
    """Exercise the real wrapper/verify boundary without starting Docker or Gradle."""
    def setUp(self):
        temp = tempfile.TemporaryDirectory(prefix='clb-secret-cli-')
        self.addCleanup(temp.cleanup)
        self.temp = Path(temp.name).resolve()
        self.repo = self.temp / 'repo'; self.repo.mkdir()
        git(self.repo, 'init', '-q')
        for relative in ('scripts/verify.sh', 'scripts/secret-scan.py',
                         'scripts/quality-gates.env', '.gitleaks.toml', '.gitleaksignore'):
            target = self.repo / relative
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes((ROOT / relative).read_bytes())
        commit(self.repo)
        self.calls = self.temp / 'calls.jsonl'
        self.docker = self.temp / 'fake-docker'
        self.docker.write_text(
            '#!/usr/bin/env python3\n'
            'import json,os,sys\n'
            'with open(os.environ["FAKE_DOCKER_CALLS"], "a") as calls:\n'
            '    calls.write(json.dumps(sys.argv[1:]) + "\\n")\n'
            'if "detect" in sys.argv or os.environ.get("FAKE_FAIL_PREFLIGHT") == "1":\n'
            '    raise SystemExit(23)\n'
            'print("SCANNER_PREFLIGHT_OK")\n')
        self.docker.chmod(0o755)

    def invoke(self, fail_preflight=False):
        environment = dict(os.environ, DOCKER_BIN=str(self.docker),
                           FAKE_DOCKER_CALLS=str(self.calls),
                           FAKE_FAIL_PREFLIGHT='1' if fail_preflight else '0',
                           SECRET_SCAN_OUTPUT_DIR=str(self.temp / 'result'))
        result = subprocess.run(['bash', str(self.repo / 'scripts/verify.sh'), 'secret-scan'],
                                env=environment, capture_output=True, text=True, timeout=30)
        self.assertEqual(result.returncode, 2, result.stdout + result.stderr)
        self.assertNotIn('verify.sh completed', result.stdout)
        self.assertNotIn('Secret scan PASS', result.stdout)
        return result, [json.loads(line) for line in self.calls.read_text().splitlines()]

    def test_preflight_failure_blocks_before_detect(self):
        result, calls = self.invoke(fail_preflight=True)
        self.assertIn('Container cannot verify read-only Git history', result.stdout)
        self.assertEqual(len(calls), 1)
        self.assertNotIn('detect', calls[0])

    def test_started_scanner_failure_is_blocked_with_expected_arguments(self):
        result, calls = self.invoke()
        self.assertIn('Secret scan BLOCKED: Scanner execution failed', result.stdout)
        self.assertEqual(len(calls), 2)
        preflight, scan = calls
        self.assertIn('--entrypoint', preflight)
        self.assertIn(SCAN.IMAGE, scan)
        for argument in ('detect', '--source', '--redact=100', '--no-color', '--no-git',
                         '--config', '.gitleaks.toml', '--gitleaks-ignore-path',
                         '.gitleaksignore', '--read-only', '--network=none'):
            self.assertIn(argument, scan)
        self.assertNotIn('--exit-code', scan)
        self.assertNotIn('--no-verify', scan)


@unittest.skipUnless(os.environ.get('CLB_SECRET_SCAN_DOCKER_TESTS') == '1', 'explicit pinned Docker regressions')
class WrapperDockerTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory(prefix='clb-secret-integration-')
        self.addCleanup(temp.cleanup)
        self.temp = Path(temp.name).resolve()
        self.repo = self.temp / 'repo'; self.repo.mkdir()
        git(self.repo, 'init', '-q')
        (self.repo / '.gitleaks.toml').write_bytes((ROOT / '.gitleaks.toml').read_bytes())
        (self.repo / '.gitleaksignore').write_text('# exact synthetic fingerprints only\n')
        (self.repo / 'README').write_text('Synthetic scanner fixture.\n')
        commit(self.repo)
        self.number = 0

    def scan(self, repo=None):
        self.number += 1
        return SCAN.scan(repo or self.repo, self.temp / f'output-{self.number}')

    def test_regular_checkout_and_current_untracked_finding(self):
        # Preserve the existing exact runtime-checksum exception in both scopes.
        rel = Path('scripts/deploy/stage-compose-env-semantic-runtime.json')
        (self.repo / rel).parent.mkdir(parents=True)
        (self.repo / rel).write_bytes((ROOT / rel).read_bytes())
        commit(self.repo)
        result = self.scan()
        self.assertEqual(result['verdict'], 'PASS')
        self.assertGreater(result['history']['scanned_commits'], 0)
        value = hashlib.sha256(b'synthetic untracked test canary').hexdigest()
        (self.repo / 'untracked.txt').write_text('synthetic_api_key = "' + value + '"\n')
        result = self.scan()
        self.assertEqual(result['verdict'], 'FINDINGS')
        self.assertEqual(len(result['current-source']['findings']), 1)
        self.assertEqual(result['history']['findings'], [])
        self.assertNotIn(value, json.dumps(result))

    def test_all_refs_history_and_shallow_refusal(self):
        initial = git(self.repo, 'rev-parse', 'HEAD')
        value = hashlib.sha256(b'synthetic other ref canary').hexdigest()
        (self.repo / 'only-in-other-ref.txt').write_text('synthetic_api_key = "' + value + '"\n')
        commit(self.repo)
        git(self.repo, 'tag', 'synthetic-side-ref')
        git(self.repo, 'checkout', '--detach', initial)
        result = self.scan()
        self.assertEqual(result['current-source']['findings'], [])
        self.assertEqual(len(result['history']['findings']), 1)
        shallow = self.temp / 'shallow'
        git(self.temp, 'clone', '-q', '--depth=1', self.repo.as_uri(), str(shallow))
        with self.assertRaisesRegex(SCAN.ScanError, 'Shallow'):
            self.scan(shallow)

    def test_managed_worktree_and_unavailable_container_common_dir(self):
        linked = self.temp / 'linked'
        git(self.repo, 'worktree', 'add', '--detach', str(linked), 'HEAD')
        self.assertEqual(self.scan(linked)['verdict'], 'PASS')
        original = SCAN.docker_command

        def without_common(*args, **kwargs):
            command = original(*args, **kwargs)
            common = str(self.repo / '.git')
            index = next(i for i, arg in enumerate(command) if arg.startswith('type=bind,src=' + common + ','))
            del command[index - 1:index + 1]
            return command

        with mock.patch.object(SCAN, 'docker_command', without_common), self.assertRaises(SCAN.ScanError):
            self.scan(linked)

    def test_exact_historical_fingerprints_do_not_hide_future_or_current(self):
        # Match all six historical file/rule/line shapes using only generated test values.
        specs = [('docs/product/CONCEPT_CODE_GAP.md', 424, False),
                 ('core-data/src/test/kotlin/com/example/bot/data/client/onboarding/OnboardingFoundationContract.kt', 63, False),
                 ('core-data/src/test/kotlin/com/example/bot/data/repo/PaymentsRepositoryH2Test.kt', 80, False),
                 ('scripts/dev-env.sh', 5, True),
                 ('miniapp/tests/channel-posts.spec.ts', 6, False),
                 ('miniapp/tests/channel-posts.spec.ts', 73, False)]

        def write_canaries(generation):
            by_path = {}
            for name, line, telegram in specs:
                value = hashlib.sha256(f'{name}:{line}:{generation}'.encode()).hexdigest()
                if telegram:
                    value = '1000000000' + ':' + 'A' + value[:34]
                key = 'synthetic_telegram_token' if telegram else 'synthetic_api_key'
                rows = by_path.setdefault(self.repo / name, [])
                rows.extend([''] * (line - len(rows)))
                rows[line - 1] = key + ' = "' + value + '"'
            for path, rows in by_path.items():
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_text('\n'.join(rows) + '\n')

        def check_all(findings):
            self.assertCountEqual(
                [(f['File'], f['StartLine'], f['RuleID']) for f in findings],
                [(name, line, 'telegram-bot-api-token' if telegram else 'generic-api-key')
                 for name, line, telegram in specs],
            )

        write_canaries(1); commit(self.repo)
        first = self.scan()
        check_all(first['history']['findings'])
        (self.repo / '.gitleaksignore').write_text('\n'.join(f['Fingerprint'] for f in first['history']['findings']) + '\n')
        still_current = self.scan()
        self.assertEqual(still_current['history']['findings'], [])
        check_all(still_current['current-source']['findings'])
        for name in {name for name, _, _ in specs}:
            (self.repo / name).unlink()
        commit(self.repo)
        self.assertEqual(self.scan()['verdict'], 'PASS')
        write_canaries(2); commit(self.repo)
        future = self.scan()
        check_all(future['history']['findings'])
        check_all(future['current-source']['findings'])
        self.assertIn('telegram-bot-api-token', [f['RuleID'] for f in future['history']['findings']])
        self.assertTrue(set(f['Fingerprint'] for f in first['history']['findings']).isdisjoint(
            f['Fingerprint'] for f in future['history']['findings']))


if __name__ == '__main__':
    unittest.main()
