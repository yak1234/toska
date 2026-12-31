# SPDX-License-Identifier: GPL-3.0-or-later
import importlib.util
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase

spec = importlib.util.spec_from_file_location('scene_builder', Path(__file__).resolve().parents[1] / 'scripts/build-release.py')
builder = importlib.util.module_from_spec(spec)
spec.loader.exec_module(builder)


class SceneRelease(TestCase):
    def test_engine_license_is_copied_in_full_regardless_of_npm_metadata(self):
        with TemporaryDirectory() as tmp:
            root = Path(tmp)
            package = root / 'deps/@surrealdb/node-native-darwin-arm64'
            package.mkdir(parents=True)
            (package/'package.json').write_text('{"license":"Apache-2.0"}')
            terms = 'Business Source License 1.1\nFull engine terms'
            (package/'LICENSE').write_text(terms)
            companion = root/'companion'
            notice = builder.bundle_surreal(root/'deps', companion, 'arm64')
            self.assertIn(terms, notice)
            self.assertEqual((companion/'SURREALDB-NOTICE.txt').read_text(), notice)

    def test_unexpected_engine_license_fails_build(self):
        with TemporaryDirectory() as tmp:
            root = Path(tmp)
            package = root / 'deps/@surrealdb/node-native-darwin-x64'
            package.mkdir(parents=True)
            (package/'package.json').write_text('{}')
            (package/'LICENSE').write_text('Changed terms')
            with self.assertRaisesRegex(ValueError, 'license'):
                builder.bundle_surreal(root/'deps', root/'companion', 'x64')

    def test_release_rejects_user_history(self):
        with TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root/'main.mjs').touch()
            builder.reject_profile_data(root)
            for name in ('records.sqlite', 'records.sqlite-wal', 'chat-history', 'scene-memory', 'chats', ':memory:.ses'):
                (root/name).touch()
                with self.assertRaisesRegex(ValueError, 'Private profile'):
                    builder.reject_profile_data(root)
                (root/name).unlink()

    def test_relocates_only_the_staged_native_engine(self):
        from unittest.mock import patch
        with TemporaryDirectory() as tmp:
            root = Path(tmp)
            package = Path('@surrealdb/node-native-darwin-arm64')
            source = root / 'deps' / package
            source.mkdir(parents=True)
            (source / 'package.json').write_text('{}')
            (source / 'LICENSE').write_text('Business Source License 1.1')
            (source / 'engine.node').write_bytes(bytes.fromhex('cffaedfe00000000'))
            staged = root / 'companion' / 'node_modules' / package / 'engine.node'
            with patch.object(builder.subprocess, 'run') as run:
                builder.bundle_surreal(root / 'deps', root / 'companion', 'arm64')
            run.assert_called_once_with(['install_name_tool', '-id', '@rpath/engine.node', str(staged)], check=True)
