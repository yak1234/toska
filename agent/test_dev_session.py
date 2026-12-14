# SPDX-License-Identifier: GPL-3.0-or-later
import plistlib
import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import dev_session as session


class DevSessionTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.dev = Path(tmp.name).resolve() / 'Toska Dev.app'
        (self.dev / 'Contents/MacOS').mkdir(parents=True)
        (self.dev / 'Contents/MacOS/krita-app').touch()
        self.info = self.dev / 'Contents/Info.plist'
        self.info.write_bytes(plistlib.dumps(dict(CFBundleIdentifier='local.toskadev',
                                                 KritaAgentPackagedHead='abcd123' + '0'*33)))
        self.health = dict(status='ok', settings_folder='ToskaDev', bridge_port=5680,
                           has_canvas=False, krita_version='6.1 (git abcd123)')
        self.process = f'  42 {self.dev}/Contents/MacOS/krita-app\n'
        self.other = '  52 /Applications/Toska.app/Contents/MacOS/krita-app\n'
        self.mock(session.gate, 'DEV', self.dev)
        self.run = self.mock(subprocess, 'run')
        self.live = self.mock(session.gate, 'live_health', return_value=self.health)
        self.mock(session.gate, 'dev_pid', return_value='42')
        self.mock(session.time, 'sleep')

    def mock(self, obj, name, *args, **kwargs):
        p = patch.object(obj, name, *args, **kwargs)
        self.addCleanup(p.stop)
        return p.start()

    def snapshots(self, *rows):
        self.mock(session, '_processes', side_effect=rows)

    def test_exact_path_and_duplicate_refusal(self):
        self.run.return_value.stdout = self.other + self.process + self.process.replace('42', '43')
        with self.assertRaises(ValueError):
            session.stop()
        self.run.return_value.stdout = self.other
        session.stop()
        self.assertEqual(self.run.call_count, 2)

    def test_launcher_or_alias_blocks_swap(self):
        for path in [self.process.replace('krita-app', 'krita'), self.process.lower()]:
            self.run.return_value.stdout = path
            with self.assertRaises(ValueError):
                session.stop()
        self.live.assert_not_called()

    def test_failed_launch_without_listener_can_quit(self):
        self.snapshots('42', None)
        self.live.side_effect = subprocess.CalledProcessError(1, ['lsof'])
        session.stop()
        command = self.run.call_args.args[0]
        self.assertIn('42', command)
        self.assertIn('terminate()', ' '.join(command))
        self.assertGreater(self.run.call_args.kwargs['timeout'], 0)

    def test_refuse_open_canvas_or_wrong_profile(self):
        for changed in [dict(has_canvas=True), dict(settings_folder='KritaAgent')]:
            with patch.dict(self.health, changed), patch.object(session, '_processes', return_value='42'):
                with self.assertRaises(ValueError):
                    session.stop()
        self.run.assert_not_called()

    def test_quit_cancelled(self):
        self.snapshots('42', '42')
        with self.assertRaises(RuntimeError):
            session.stop()
        self.assertEqual(self.run.call_count, 1)

    def test_wrong_bundle(self):
        self.snapshots(None)
        self.info.write_bytes(plistlib.dumps(dict(CFBundleIdentifier='local.kritaagent')))
        with self.assertRaises(ValueError):
            session.start()
        self.run.assert_not_called()

    def test_start_hidden_waits_for_health(self):
        self.snapshots(None)
        self.live.side_effect = [ConnectionRefusedError(), self.health]
        session.start()
        launch, hide = self.run.call_args_list
        self.assertEqual(launch.args[0], ['open', '-gj', str(self.dev), '--args', '--nosplash'])
        self.assertEqual(hide.args[0][-2:], ['42', 'hide'])

    def test_recovery_accepts_local_snapshot(self):
        self.snapshots(None)
        self.info.write_bytes(plistlib.dumps(dict(CFBundleIdentifier='local.toskadev',
                                                  KritaAgentPackagedHead='uncommitted-direction-and-native-perception',
                                                  KritaAgentBinariesBuiltFrom='abcd123')))
        self.health['krita_version'] = '(git abcd1234)'
        session.start()

    def test_wrong_version(self):
        self.snapshots(None)
        self.health['krita_version'] = '(git 7654321)'
        with self.assertRaises(ValueError):
            session.start()

    def test_start_timeout(self):
        self.snapshots(None)
        self.mock(session.time, 'monotonic', side_effect=[0, 200])
        self.live.side_effect = ConnectionRefusedError()
        with self.assertRaises(TimeoutError):
            session.start()

    def test_failed_preflight_skips_qa(self):
        start = self.mock(session, 'start')
        self.run.side_effect = subprocess.CalledProcessError(1, ['preflight'])
        with patch.object(subprocess, 'Popen') as popen, self.assertRaises(subprocess.CalledProcessError):
            session.test()
        start.assert_called_once()
        popen.assert_not_called()

    def test_timeout_stops_qa_group(self):
        self.mock(session, 'start')
        with patch.object(subprocess, 'Popen') as popen, patch.object(session.os, 'killpg') as stop:
            popen.return_value.wait.side_effect = [subprocess.TimeoutExpired('qa', 1200), -15]
            with self.assertRaises(subprocess.TimeoutExpired):
                session.test()
            self.assertTrue(popen.call_args.kwargs['start_new_session'])
            stop.assert_called_once_with(popen.return_value.pid, session.signal.SIGTERM)

    def test_qa_failure_propagates(self):
        self.mock(session, 'start')
        with patch.object(subprocess, 'Popen') as popen, self.assertRaises(subprocess.CalledProcessError):
            popen.return_value.wait.return_value = 1
            session.test()
        self.assertIn('agent/qa-dev.sh', popen.call_args.args[0])
        self.assertGreater(popen.return_value.wait.call_args.kwargs['timeout'], 0)


if __name__ == '__main__':
    unittest.main()
