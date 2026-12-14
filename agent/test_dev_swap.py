# SPDX-License-Identifier: GPL-3.0-or-later
import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

import dev_swap


class SwapTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        root = Path(temp.name)
        self.installed = root / 'Applications/Toska Dev.app'
        self.candidate = root / 'candidate/Toska Dev.app'
        self.stable = self.installed.with_name('Toska.app')
        self.work = self.installed.with_name('.toska-dev-swap')
        for app, version in [(self.installed, 'old'), (self.candidate, 'new'), (self.stable, 'stable')]:
            app.mkdir(parents=True)
            (app / 'version').write_text(version)
        (self.candidate / 'link').symlink_to('version')
        self.validate = Mock()
        self.stop = Mock()
        self.test = Mock()

    def swap(self):
        dev_swap.swap(self.candidate, self.installed, self.validate, self.stop, self.test)

    def tearDown(self):
        self.assertEqual((self.stable / 'version').read_text(), 'stable')
        self.assertEqual((self.candidate / 'version').read_text(), 'new')

    def test_sequence(self):
        def validate(app):
            self.stop.assert_not_called()
            self.assertTrue(app.is_relative_to(self.work))
            self.assertTrue((app / 'link').is_symlink())
            self.assertEqual((app / 'version').read_text(), 'new')

        def stop():
            self.validate.assert_called_once()
            self.assertEqual((self.installed / 'version').read_text(), 'old')

        def test():
            self.stop.assert_called_once()
            self.assertEqual((self.installed / 'version').read_text(), 'new')
            self.assertEqual((self.work / 'previous/version').read_text(), 'old')

        self.validate.side_effect = validate
        self.stop.side_effect = stop
        self.test.side_effect = test
        self.swap()
        self.test.assert_called_once()
        self.assertEqual((self.installed / 'version').read_text(), 'new')
        self.assertFalse(self.work.exists())

    def test_refuse_stable_and_links(self):
        link = self.installed.parent / 'links/Toska Dev.app'
        link.parent.mkdir()
        link.symlink_to(self.stable)
        for source, target in [(self.candidate, self.stable), (self.stable, self.installed),
                               (self.candidate, link), (link, self.installed), (self.installed, self.installed)]:
            with self.assertRaises(ValueError):
                dev_swap.swap(source, target, self.validate, self.stop, self.test)
        self.stop.assert_not_called()

    def test_copy_failure(self):
        with patch.object(subprocess, 'run', side_effect=OSError), self.assertRaises(OSError):
            self.swap()
        self.validate.assert_not_called()
        self.stop.assert_not_called()
        self.assertFalse(self.work.exists())

    def test_validation_or_quit_failure(self):
        for callback in [self.validate, self.stop]:
            callback.side_effect = ValueError('failed')
            with self.assertRaisesRegex(ValueError, 'failed'):
                self.swap()
            if callback is self.validate:
                self.stop.assert_not_called()
            callback.side_effect = None
            self.test.assert_not_called()
            self.assertEqual((self.installed / 'version').read_text(), 'old')
            self.assertFalse(self.work.exists())

    def test_failed_install_restores_original(self):
        rename = Path.rename

        def fail_install(source, dest):
            if source.parent == self.work and source.name == self.installed.name:
                raise OSError('install failed')
            return rename(source, dest)

        with patch.object(Path, 'rename', fail_install), self.assertRaisesRegex(OSError, 'install failed'):
            self.swap()
        self.stop.assert_called_once()
        self.test.assert_not_called()
        self.assertEqual((self.installed / 'version').read_text(), 'old')
        self.assertFalse(self.work.exists())

    def test_failed_qa_or_interrupt_rolls_back(self):
        for error in [ValueError, KeyboardInterrupt]:
            self.stop.reset_mock()
            self.test.side_effect = error
            with self.assertRaises(error):
                self.swap()
            self.assertEqual(self.stop.call_count, 2)
            self.assertEqual((self.installed / 'version').read_text(), 'old')
            self.assertFalse(self.work.exists())

    def test_interrupted_between_renames(self):
        self.work.mkdir()
        self.installed.rename(self.work / 'previous')
        with self.assertRaises(dev_swap.RecoveryRequired):
            self.swap()
        self.assertEqual((self.work / 'previous/version').read_text(), 'old')
        self.stop.assert_not_called()

    def test_failed_quit_during_rollback_blocks_future_swaps(self):
        self.stop.side_effect = [None, RuntimeError('still running')]
        self.test.side_effect = ValueError('QA failed')
        for _ in range(2):
            with self.assertRaises(dev_swap.RecoveryRequired):
                self.swap()
            self.assertEqual((self.installed / 'version').read_text(), 'new')
            self.assertEqual((self.work / 'previous/version').read_text(), 'old')
        self.assertEqual(self.stop.call_count, 2)


if __name__ == '__main__':
    unittest.main()
