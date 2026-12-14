# SPDX-License-Identifier: GPL-3.0-or-later
"""A synthetic fixture and checks on the saved KRA, independent of the agent's verdict."""
import json
from pathlib import Path
import sys
import xml.etree.ElementTree as ET
import zipfile

import numpy as np
from PyQt6.QtGui import QImage, QColor


def fixture(out):
    image = QImage(512, 384, QImage.Format.Format_RGB32)
    image.fill(QColor('white'))
    for y in range(152, 232):
        for x in range(80, 160):
            image.setPixelColor(x, y, QColor('#c33127'))
    if not image.save(str(out / 'Toska QA.png')):
        raise OSError('Could not write QA fixture')


def pixels(image):
    if (image.width(), image.height()) != (512, 384):
        raise ValueError('Invalid canvas dimensions or unreadable image')
    rgba = image.convertToFormat(QImage.Format.Format_RGBA8888)
    return np.frombuffer(rgba.constBits().asstring(rgba.sizeInBytes()), dtype=np.uint8).reshape(384, 512, 4).astype(int)


def compare(before, after, step):
    y, x = np.ogrid[:384, :512]
    distance = (x - 380)**2 + (y - (100 if step == 1 else 284))**2
    changed = np.abs(after - before).max(axis=2) > 8
    channel = 2 if step == 1 else 1
    other = after[:, :, [0, 3-channel]].max(axis=2)
    target = (after[:, :, channel] > other + 55) & (after[:, :, 3] > 245)
    return dict(core=float((target & changed)[distance <= 30**2].mean()),
                ink=int((target & changed).sum()), spill=int(changed[distance > 58**2].sum()),
                guard=int(changed[:, :256].sum()))


def verify(out, step):
    before = QImage(str(out / ('Toska QA.png' if step == 1 else '1.png')))
    with zipfile.ZipFile(out / f'{step}.kra') as archive:
        image = QImage.fromData(archive.read('mergedimage.png'))
        doc = ET.fromstring(archive.read('maindoc.xml')).find('{*}IMAGE')
    layers = [l for l in doc.findall('./{*}layers//{*}layer') if l.get('nodetype') == 'paintlayer']
    visible = [l for l in layers if l.get('visible') == '1' and int(l.get('opacity')) > 0]
    metrics = compare(pixels(before), pixels(image), step)
    metrics.update(layers=len(layers), visible=len(visible))
    if not image.save(str(out / f'{step}.png')):
        raise OSError('Cannot save evidence')
    (out / f'{step}-metrics.json').write_text(json.dumps(metrics, indent=2))
    print(metrics, flush=True)
    if len(visible) < 2 or doc.get('width') != '512' or doc.get('height') != '384':
        raise ValueError('Expected original dimensions and separate visible paint layers')
    if metrics['guard'] or metrics['spill'] or metrics['core'] < .90 or not 3200 <= metrics['ink'] <= 8000:
        raise ValueError('Missing target colour, wrong coverage, or changes outside the requested area')


if __name__ == '__main__':
    path, stage = Path(sys.argv[1]), int(sys.argv[2])
    if stage:
        verify(path, stage)
    else:
        fixture(path)
