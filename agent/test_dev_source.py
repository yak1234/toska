# SPDX-License-Identifier: GPL-3.0-or-later
from pathlib import Path
from tempfile import TemporaryDirectory
import subprocess
import unittest

import sync_dev_source as sync


class SourceTest(unittest.TestCase):
    def test_sync_only_verified_commit_to_clean_opted_in_checkout(self):
        with TemporaryDirectory() as tmp:
            root = Path(tmp).resolve()
            source, target = root / 'publisher', root / 'qa'
            def git(repo, *args):
                return subprocess.check_output(['git', '-c', 'user.name=Test', '-c', 'user.email=test@example.org',
                                                '-C', str(repo), *args], text=True).strip()
            source.mkdir()
            git(source, 'init', '-q')
            f = source / 'file'
            f.write_text('old')
            git(source, 'add', 'file')
            git(source, 'commit', '-qm', 'first')
            git(root, 'clone', '-q', str(source), str(target))
            f.write_text('new')
            git(source, 'commit', '-qam', 'second')
            sha = git(source, 'rev-parse', 'HEAD')
            git(source, 'update-ref', 'refs/publish/main', sha)
            with self.assertRaises(ValueError):
                sync.update(source, target, sha)
            git(target, 'config', 'toska.managedDev', 'true')
            with self.assertRaises(ValueError):
                sync.update(source, target, '0' * 40)
            self.assertEqual((target / 'file').read_text(), 'old')
            sync.update(source, target, sha)
            self.assertEqual(git(target, 'rev-parse', 'HEAD'), sha)
            (target / 'file').write_text('local')
            with self.assertRaises(ValueError):
                sync.update(source, target, sha)
            self.assertEqual((target / 'file').read_text(), 'local')


if __name__ == '__main__':
    unittest.main()
