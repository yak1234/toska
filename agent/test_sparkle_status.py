# SPDX-License-Identifier: GPL-3.0-or-later
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import sparkle_status as updater


class StableFeed(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.stage = Path(self.tmp.name)
        (self.stage / 'feed').mkdir()
        self.archive = self.stage / 'Toska-1.0.0.dmg'
        self.archive.write_bytes(b'test')
        self.xml = f'''<rss xmlns:sparkle="{updater.SP[1:-1]}"><channel><item>
        <sparkle:version>202612140001</sparkle:version>
        <sparkle:shortVersionString>1.0.0</sparkle:shortVersionString>
        <enclosure url="{updater.RELEASES}/v1.0.0/{self.archive.name}" length="4" sparkle:edSignature="test"/>
        </item></channel></rss>'''
        (self.stage / 'feed/appcast.xml').write_text(self.xml)
        self.meta = dict(CFBundleIdentifier=updater.BUNDLE_ID, CFBundleVersion='202612140001',
                         CFBundleShortVersionString='1.0.0', SUFeedURL=updater.UPDATE_FEED,
                         SUPublicEDKey=updater.UPDATE_PUBLIC_KEY)

    def test_reject_wrong_feed(self):
        for old, new in [('1.0.0.dmg', '1.0.1.dmg'), ('edSignature', 'unused'),
                         ('<item>', '<item><sparkle:channel>dev</sparkle:channel>'),
                         ('202612140001', 'bad'), ('</item>', '</item><item/>')]:
            with self.subTest(new=new), self.assertRaises(ValueError):
                updater.parse(self.xml.replace(old, new))

    def test_reject_wrong_package(self):
        for key in self.meta:
            with self.subTest(key=key), self.assertRaises(ValueError):
                updater.verify(updater.parse(self.xml), self.archive, {**self.meta, key: 'bad'})
        with self.assertRaises(ValueError):
            updater.verify(updater.parse(self.xml.replace('length="4"', 'length="3"')), self.archive, self.meta)

    def test_build_must_advance_both(self):
        with patch.object(updater, 'info', return_value=self.meta), patch.object(updater.subprocess, 'run') as run:
            for floors in [[202612140001, 202611010000], [202611010000, 202612140002]]:
                with self.assertRaises(ValueError):
                    updater.verify_stage(self.stage, self.archive, floors)
            run.assert_not_called()
            updater.verify_stage(self.stage, self.archive, [202611010000, 202612130000])
            self.assertTrue(run.call_args.kwargs['check'])
            self.assertEqual(run.call_args.args[0][-3:], [updater.UPDATE_PUBLIC_KEY, 'test', str(self.archive)])


if __name__ == '__main__':
    unittest.main()
