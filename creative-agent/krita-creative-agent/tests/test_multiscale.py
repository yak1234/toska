# SPDX-License-Identifier: GPL-3.0-or-later
import base64
import unittest
import cv2
import numpy as np
import test_area_compare  # registers the plugin test package
from creative_test_package import multiscale


class Host:
    revision = 'before'
    restored = 0

    def __init__(self):
        self.canvas = np.zeros((600, 1300, 4), np.uint8)
        self.canvas[:, :, 3] = 255

    def width(self): return self.canvas.shape[1]
    def height(self): return self.canvas.shape[0]
    def colorModel(self): return 'RGBA'
    def colorDepth(self): return 'U8'
    def _creative_revision(self, doc): return self.revision

    def _area_reader(self, doc, session):
        def done(): self.restored += 1
        def read(rect):
            x, y, w, h = rect
            return self.canvas[y:y+h, x:x+w].copy()
        return read, done


class MultiscaleTests(unittest.TestCase):
    def setUp(self):
        self.h = Host()
        self.session = {'document_id': 'doc'}

    def op(self, token=None, **params):
        if token:
            params['token'] = token
        params.setdefault('expected_revision', self.h.revision)
        return multiscale.inspect(self.h, self.h, self.session, params)

    def test_same_canvas_native_pair_includes_change_invisible_at_preview_size(self):
        start = self.op(regions=[[1290, 590, 10, 10]] * 2)
        self.assertEqual(len(start['tiles']), 1)
        self.h.revision = 'after'
        self.h.canvas[-1, -1, 2] = 90
        result = self.op(start['token'])
        self.assertEqual(result['change']['changed_pixels'], 1)
        self.assertEqual(result['change']['bounds'], [1299, 599, 1, 1])
        self.assertEqual(result['change']['target_pixels'], 600*1300)
        pair = result['pairs'][0]
        self.assertEqual(start['tiles'][0]['png'], pair['before'])
        decode = lambda key: cv2.imdecode(np.frombuffer(base64.b64decode(pair[key]), np.uint8), -1)
        self.assertEqual(decode('before')[-1, -1, 2], 0)
        self.assertEqual(decode('after')[-1, -1, 2], 90)
        self.assertEqual(self.h.restored, 2)
        self.assertEqual(self.op(start['token'])['status'], 'stale')

    def test_empty_change_and_stale_view(self):
        self.assertEqual(self.op(expected_revision='old')['status'], 'stale')
        self.assertEqual(self.op(self.op()['token'])['change']['changed_pixels'], 0)
        start = self.op()
        self.session = {'document_id': 'another'}
        self.assertEqual(self.op(start['token'])['status'], 'stale')

    def test_finds_actual_edit_when_no_focal_box(self):
        start = self.op()
        self.h.canvas[300:303, 899:902, 0] = 12
        result = self.op(start['token'])
        self.assertEqual(result['change']['significant_pixels'], 9)
        x, y, w, h = result['pairs'][0]['rect']
        self.assertTrue(x <= 900 < x+w and y <= 301 < y+h)
        self.assertLessEqual(max(w, h), 512)

    def test_coverage_is_exact_inside_an_irregular_selection_and_ignores_hidden_rgb(self):
        before = self.h.canvas
        before[0, 0, 3] = 0
        after = before.copy()
        after[0, 0, 0] = 40
        after[399:401, 100:102, 0] = [[1, 90], [0, 80]]
        mask = ([100, 399, 2, 2], bytes([255, 0, 0, 255]))
        change, _ = multiscale.measure(before, after, mask)
        self.assertEqual(change['target_pixels'], 2)
        self.assertEqual(change['changed_pixels'], 2)
        self.assertEqual(change['significant_pixels'], 1)
        self.assertEqual(change['outside_pixels'], 1)
        self.assertEqual(change['coverage'], 1)

    def test_memory_limit_is_explicit(self):
        from unittest.mock import patch
        with patch.object(multiscale, 'MAX_PIXELS', 10):
            self.assertEqual(self.op()['status'], 'unavailable')
            self.assertEqual(self.h.restored, 0)

    def test_brush_inspection_reads_only_the_requested_tile_and_keeps_stage_baseline(self):
        stage = self.op()
        self.h.canvas[10, 1000, 1] = 65
        reads = []
        original = self.h._area_reader
        def reader(*args):
            read, done = original(*args)
            return lambda box: (reads.append(box), read(box))[1], done
        self.h._area_reader = reader
        detail = self.op(regions=[[995, 10, 10, 10]], retain=False)
        self.assertEqual(reads, [[744, 0, 512, 512]])
        tile = cv2.imdecode(np.frombuffer(base64.b64decode(detail['tiles'][0]['png']), np.uint8), -1)
        self.assertEqual(tile[10, 256, 1], 65)
        self.assertEqual(self.op(stage['token'])['change']['significant_pixels'], 1)
