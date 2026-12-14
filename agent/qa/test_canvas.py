# SPDX-License-Identifier: GPL-3.0-or-later
from pathlib import Path
import tempfile
import unittest
from zipfile import ZipFile

from PyQt6.QtGui import QImage, QColor
from canvas import fixture, verify


class SavedPainting(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.out = Path(tmp.name)
        fixture(self.out)

    def candidate(self, colour='blue', spill=False, layers=2):
        image = QImage(str(self.out / 'Toska QA.png'))
        for y in range(60, 141):
            for x in range(340, 421):
                if (x-380)**2 + (y-100)**2 <= 1600:
                    image.setPixelColor(x, y, QColor(colour))
        if spill:
            image.setPixelColor(100, 170, QColor('white'))
        image.save(str(self.out / 'test.png'))
        layer = '<layer nodetype="paintlayer" visible="1" opacity="255"/>'
        with ZipFile(self.out / '1.kra', 'w') as archive:
            archive.write(self.out / 'test.png', 'mergedimage.png')
            archive.writestr('maindoc.xml', '<DOC xmlns="urn:test"><IMAGE width="512" height="384"><layers>'
                             + layer*layers + '</layers></IMAGE></DOC>')
        verify(self.out, 1)

    def test_valid(self):
        self.candidate()

    def test_regressions(self):
        for args in [dict(colour='white'), dict(colour='green'), dict(spill=True), dict(layers=1)]:
            with self.subTest(args=args), self.assertRaises(ValueError):
                self.candidate(**args)


if __name__ == '__main__':
    unittest.main()
