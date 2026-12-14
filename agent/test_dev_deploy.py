# SPDX-License-Identifier: GPL-3.0-or-later
import json
from pathlib import Path
import plistlib
import tempfile
import unittest
from unittest.mock import patch
from types import SimpleNamespace

import dev_deploy as deploy


class History(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.base = Path(temp.name)

    def test_pass_and_fail_are_each_attempted_once(self):
        calls = []
        def apply():
            calls.append(1)
            if len(calls) == 1:
                raise ValueError('QA failed')
        with self.assertRaises(ValueError):
            deploy.once(self.base, 'first', apply)
        self.assertEqual(deploy.once(self.base, 'first', apply), 'failed')
        self.assertEqual(deploy.once(self.base, 'second', apply), 'passed')
        self.assertEqual(deploy.once(self.base, 'second', apply), 'passed')
        self.assertEqual(len(calls), 2)
        self.assertEqual(json.loads((self.base / 'first.json').read_text())['error'], 'QA failed')

    def test_interrupted_run_blocks_next_build(self):
        with self.assertRaises(KeyboardInterrupt):
            deploy.once(self.base, 'first', lambda: (_ for _ in ()).throw(KeyboardInterrupt()))
        with self.assertRaisesRegex(RuntimeError, 'interrupted'):
            deploy.once(self.base, 'next', lambda: self.fail('must not run'))

    def test_launch_agent_uses_explicit_checkout_and_background_job(self):
        job = plistlib.loads(deploy.launch_agent())
        self.assertEqual(job['ProgramArguments'][-1], '--apply')
        self.assertEqual(Path(job['WorkingDirectory']), Path(__file__).resolve().parents[1])
        self.assertEqual(job['StartInterval'], 900)
        self.assertFalse(job.get('KeepAlive'))


    def test_poll_uses_disposable_download_and_skips_duplicate_run(self):
        import dev_session
        folder = 'a' * 40 + '-123'
        downloads = []
        def stage(base=None):
            self.assertIsNotNone(base)
            app = base / folder / 'Toska Dev.app'
            app.mkdir(parents=True)
            downloads.append(app)
            return app
        with patch.object(deploy, 'STATE', self.base), \
                patch.object(deploy.fetch, 'latest', return_value=('a' * 40, '123')), \
                patch.object(dev_session, 'busy', return_value=False), \
                patch.object(deploy, 'install') as install, patch.object(deploy.fetch, 'stage', stage):
            self.assertEqual(deploy.poll(), 'passed')
            self.assertEqual(deploy.poll(), 'passed')
            install.assert_called_once()
        self.assertEqual(len(downloads), 1)
        self.assertFalse(downloads[0].exists())
        self.assertTrue((self.base / (folder + '.json')).exists())

    def test_busy_dev_defers_without_downloading_or_marking_failure(self):
        import dev_session
        with patch.object(deploy, 'STATE', self.base), \
                patch.object(deploy.fetch, 'latest', return_value=('a' * 40, '123')), \
                patch.object(dev_session, '_processes', return_value='12'), \
                patch.object(deploy.gate, 'live_health', return_value={'has_canvas': True}), \
                patch.object(deploy.fetch, 'stage', side_effect=AssertionError('unexpected download')):
            self.assertEqual(deploy.poll(), 'deferred')
        self.assertFalse(list(self.base.glob('*.json')))
        self.assertFalse((self.base / 'active').exists())

    def test_failed_live_qa_restores_and_relaunches_old_app(self):
        installed = self.base / 'Toska Dev.app'
        candidate = self.base / 'staging/Toska Dev.app'
        for app, version in [(installed, 'old'), (candidate, 'new')]:
            (app / 'Contents').mkdir(parents=True)
            (app / 'Contents/Info.plist').write_bytes(plistlib.dumps({'CFBundleIdentifier': 'local.toskadev'}))
            (app / 'version').write_text(version)
        events = []
        def live():
            events.append((installed / 'version').read_text())
            raise RuntimeError('bad painting')
        session = SimpleNamespace(stop=lambda: events.append('stop'), test=live,
                                  start=lambda: events.append((installed / 'version').read_text()))
        with patch.object(deploy.gate, 'DEV', installed), patch.object(deploy.gate, 'inspect_app'), \
                patch.object(deploy, 'verify_installed'):
            # Only the signature check is simulated. Use the real ditto and filesystem.
            with self.assertRaisesRegex(RuntimeError, 'bad painting'):
                deploy.install(candidate, 'a' * 40, session)
        self.assertEqual(events, ['stop', 'new', 'stop', 'old'])
        self.assertEqual((installed / 'version').read_text(), 'old')


if __name__ == '__main__':
    unittest.main()
