# SPDX-License-Identifier: GPL-3.0-or-later
import json
import plistlib
import tempfile
import subprocess
import unittest
from pathlib import Path
from unittest.mock import patch

import check_dev_release as gate


class DevReleaseTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        root = Path(temp.name)
        self.head = 'abc1234' + '0' * 33
        self.candidate = root / 'Toska.app'
        self.dev = root / 'Toska Dev.app'
        config = root / 'config.json'
        config.write_text(json.dumps(dict(bridge_url=gate.URL, build_id='one')))
        self.health = dict(status='ok', settings_folder='ToskaDev', bridge_port=5680,
                           krita_version='6.1 (git abc1234)')
        for mock in (patch.object(gate, 'DEV', self.dev), patch.object(gate, 'CONFIG', config),
                     patch.object(gate, 'live_health', return_value=self.health), patch.object(gate.subprocess, 'run')):
            mock.start()
            self.addCleanup(mock.stop)
        self.write_app(self.dev, 'local.toskadev')
        self.write_app(self.candidate, 'local.kritaagent')

    def write_app(self, app, identity, stamp='abc1234', build='one'):
        c = app / 'Contents'
        for path in ('creative-agent-bundle/release-manifest.json', 'krita/pykrita/kritamcp/build-info.json'):
            target = c / 'Resources' / path
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_text(json.dumps(dict(build_id=build)))
        (c / 'Info.plist').write_bytes(plistlib.dumps(dict(CFBundleIdentifier=identity,
            KritaAgentPackagedHead=self.head, KritaAgentBinariesBuiltFrom=stamp)))

    def test_matching(self):
        gate.check(self.candidate, self.head)

    def test_stale_native(self):
        self.write_app(self.dev, 'local.toskadev', stamp='123abcd')
        with self.assertRaisesRegex(ValueError, 'stale native'):
            gate.check(self.candidate, self.head)

    def test_changed_companion(self):
        self.write_app(self.candidate, 'local.kritaagent', build='two')
        with self.assertRaisesRegex(ValueError, 'differs'):
            gate.check(self.candidate, self.head)

    def test_wrong_running_instance(self):
        for key, value in [('bridge_port', 5679), ('settings_folder', 'KritaAgent'),
                           ('krita_version', '(git 123abcd)'), ('status', 'error')]:
            with self.subTest(key=key), patch.dict(self.health, {key: value}), self.assertRaises(ValueError):
                gate.check(self.candidate, self.head)


class PromotionTest(unittest.TestCase):
    def test_release_never_uploads_on_failure(self):
        # Exercise the release tail with local shell functions instead of GitHub or live QA.
        script = Path(__file__).with_name('release.sh').read_text()
        tail = script[script.index('echo "== 5/6 live Toska Dev QA"'):]
        prefix = """
set -eu
public_sha=testsha python=verify_feed out=test tag=v1 repo=mock version=1 notes=notes dmg=mock feed_tag=updates feed_folder=mock
fail() { exit 1; }
gh() { echo "mock gh $*"; }
verify_feed() {
    test "$*" = "-IB agent/sparkle_status.py --stage mock" || exit 2
    return "$feed_status"
}
bash() {
    test "$*" = "agent/qa-dev.sh --candidate test/Toska.app" || exit 2
    return "$status"
}
"""
        for status, feed_status in [(1, 0), (127, 0), (0, 1), (0, 0)]:
            with self.subTest(status=status, feed_status=feed_status):
                run = subprocess.run(['/bin/bash', '-c', prefix + f'status={status} feed_status={feed_status}\n' + tail],
                                     text=True, capture_output=True, env={'PATH': '/nonexistent'})
                self.assertEqual(run.returncode == 0, status == feed_status == 0, run.stderr)
                self.assertEqual('mock gh release upload' in run.stdout, status == feed_status == 0)
                if status or feed_status:
                    self.assertNotIn('mock gh', run.stdout)


if __name__ == '__main__':
    unittest.main()
