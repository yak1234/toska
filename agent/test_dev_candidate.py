# SPDX-License-Identifier: GPL-3.0-or-later
import hashlib
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

import fetch_dev_candidate as fetch
import package_notices
import package_app


class CandidateTest(unittest.TestCase):
    head = 'a' * 40
    sha = 'b' * 40

    def test_only_successful_main(self):
        run = dict(head_branch='main', head_sha=self.sha, event='push', id=5,
                   head_repository={'full_name': fetch.REPO}, conclusion='success')
        self.assertEqual(fetch.select_run([run], self.sha), '5')
        for change in [dict(event='pull_request'), dict(head_branch='other'), dict(head_sha=self.head),
                       dict(head_repository={'full_name': 'other/toska'}), dict(conclusion='failure'),
                       dict(conclusion=None)]:
            with self.subTest(change=change), self.assertRaises(ValueError):
                fetch.select_run([dict(run, **change)], self.sha)
        with self.assertRaises(ValueError):
            fetch.select_run([dict(run, conclusion='failure'), run], self.sha)

    def test_latest(self):
        run = dict(head_branch='main', head_sha=self.sha, event='workflow_dispatch', id=5,
                   head_repository={'full_name': fetch.REPO}, conclusion='success')
        for state in ('success', 'skipped', 'failure', None):
            jobs = [] if state is None else [dict(name='Build and test Toska Dev (Apple Silicon)', conclusion=state)]
            with self.subTest(state=state), patch.object(fetch, 'output', side_effect=[self.sha, '']), patch.object(
                    fetch, 'api', side_effect=[{'sha': self.sha}, {'workflow_runs': [run]}, {'jobs': jobs}]):
                if state == 'success':
                    self.assertEqual(fetch.latest(), (self.sha, '5'))
                else:
                    expected = fetch.DeferredBuild if state == 'skipped' else ValueError
                    with self.assertRaises(expected) as raised:
                        fetch.latest()
                    self.assertIs(type(raised.exception), expected)

    def test_stage_refreshes_even_if_previous_bundle_appears_valid(self):
        def execute(args, check):
            if args[0] == 'gh':
                folder = Path(args[-1])
                (folder / 'ToskaDev.zip').write_bytes(b'package')
                (folder / 'ToskaDev.sha256').write_text(hashlib.sha256(b'package').hexdigest())
            else:
                self.assertEqual(args[0], 'ditto')
                app = Path(args[-1]) / 'Toska Dev.app'
                app.mkdir()
                (app / 'binary').write_bytes(b'trusted')

        with TemporaryDirectory() as tmp, patch.object(fetch, 'ROOT', Path(tmp).resolve()), \
             patch.object(fetch, 'latest', return_value=(self.sha, '5')) as latest, \
             patch.object(fetch.subprocess, 'run', side_effect=execute), \
             patch.object(fetch, 'inspect_app') as inspect:
            app = fetch.stage()
            self.assertEqual(app, Path(tmp).resolve() / '_package/candidates' / (self.sha + '-5') / 'Toska Dev.app')
            (app / 'binary').write_bytes(b'resigned')
            self.assertEqual(fetch.stage(), app)
            self.assertEqual((app / 'binary').read_bytes(), b'trusted')
            self.assertEqual(inspect.call_count, 2)
            latest.side_effect = [(self.sha, '5'), (self.sha, '6')]
            with self.assertRaises(ValueError):
                fetch.stage()
            self.assertEqual((app / 'binary').read_bytes(), b'trusted')

    def test_stage_refuses_redirected_cache(self):
        with TemporaryDirectory() as tmp, patch.object(fetch, 'ROOT', Path(tmp).resolve()), \
             patch.object(fetch, 'latest', return_value=(self.sha, '5')), \
             patch.object(fetch.subprocess, 'run') as execute:
            base = fetch.ROOT / '_package/candidates'
            base.mkdir(parents=True)
            (base / (self.sha + '-5')).symlink_to(fetch.ROOT)
            with self.assertRaises(ValueError):
                fetch.stage()
            execute.assert_not_called()

    def test_public_replay(self):
        with patch.object(package_notices, 'publish_map', return_value={self.head: self.sha}):
            with patch.object(package_notices, 'git', return_value='same'):
                fetch.verify_source(self.head, self.sha)
                with self.assertRaises(ValueError):
                    fetch.verify_source(self.head, 'c' * 40)
            with patch.object(package_notices, 'git', side_effect=['first', 'second']), self.assertRaises(ValueError):
                fetch.verify_source(self.head, self.sha)

    def test_checksum(self):
        with TemporaryDirectory() as tmp:
            folder = Path(tmp)
            archive = folder / 'ToskaDev.zip'
            archive.write_bytes(b'package')
            (folder / 'ToskaDev.sha256').write_text(hashlib.sha256(b'package').hexdigest() + '  ToskaDev.zip')
            fetch.verify_archive(folder)
            archive.write_bytes(b'changed')
            with self.assertRaises(ValueError):
                fetch.verify_archive(folder)

    def test_dev_packaging_requires_no_feed(self):
        with TemporaryDirectory() as tmp:
            root = Path(tmp)
            install = root / '_install'
            (install / 'bin/krita.app').mkdir(parents=True)
            (root / '_build').mkdir()
            (root / '_build/CMakeCache.txt').write_text('KRITA_APP_SETTINGS_FOLDER:STRING=ToskaDev\n')
            args = ['package', str(install), '--out', str(root / 'out')]
            def check_identity(*_):
                self.assertEqual(package_app.BUNDLE_ID, 'local.toskadev')
                self.assertEqual(package_app.APP_NAME, 'Toska Dev.app')
                raise package_app.Refused('stop here')

            with patch('sys.stderr'), patch.object(package_app, 'check_output_folder', side_effect=check_identity) as check:
                self.assertEqual(package_app.main(args), 2)
                check.assert_not_called()
                self.assertEqual(package_app.main(args + ['--no-feed']), 2)
                check.assert_called_once()
                self.assertEqual(package_app.BUNDLE_ID, 'local.kritaagent')


if __name__ == '__main__':
    unittest.main()
