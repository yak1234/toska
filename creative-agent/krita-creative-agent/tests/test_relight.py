# SPDX-License-Identifier: GPL-3.0-or-later
import unittest

import numpy as np
import test_snow_craft as snow
from creative_test_package.relight import relight_pixels


class Lighting(unittest.TestCase):
    def test_lift_preserves_texture_and_chroma_and_respects_transparency(self):
        image = np.full((48, 48, 4), [70, 90, 110, 255], np.uint8)
        image[::2, :, :3] += 9
        image[11, 12, 3] = 100
        lit = relight_pixels(image, .7)
        self.assertEqual(int(lit[11, 12, 3]), 0)
        self.assertGreater(int(lit[24, 24, 1]), 105)
        self.assertLess(int(lit[0, 0, 3]), int(lit[24, 24, 3]))
        self.assertAlmostEqual(int(lit[24, 24, 1]) - int(lit[25, 24, 1]), 9, delta=1)
        self.assertEqual(int(lit[24, 24, 2]) - int(lit[24, 24, 1]), 20)
        self.assertLess(int(relight_pixels(image, -.7)[24, 24, 1]), 80)


class RelightOperations(unittest.TestCase):
    def setUp(self):
        self.fixture = snow.SnowTests()
        self.fixture.setUp()
        self.addCleanup(self.fixture.doCleanups)
        self.h = self.fixture.h
        self.addCleanup(self._close_journal)
        self.params = dict(name='Key light', box=[50, 50, 100, 120], amount=-.7,
                           expected_revision=self.h._creative_revision(self.h.doc))

    def _close_journal(self):
        journal = self.h._creative_session.get("journal")
        if journal:
            journal.close()

    def test_preview_matches_commit_clips_to_found_shape_and_stage_undo(self):
        import cv2
        before = self.fixture.shown()
        self.params['inside_shape'] = self.fixture.full('hair', [80, 70, 70, 62])
        preview = snow.region_tests.run(self.h, 'relight_preview', self.params)
        self.assertEqual(preview['status'], 'ok', preview)
        self.assertEqual(preview['revision'], self.params['expected_revision'])
        self.assertEqual(len(self.h.doc.root.childNodes()), 1)
        expected = cv2.imread(preview['image_path'], cv2.IMREAD_UNCHANGED)
        result = snow.region_tests.run(self.h, 'relight', dict(self.params, stage_id='move-1'), 'r1')
        self.assertEqual(result['status'], 'ok', result)
        self.assertGreater(result['relight']['changed_pixels'], 100)
        self.assertEqual([c.label for c in self.fixture.stage().childNodes()], ['Key light'])
        shown = self.fixture.shown()
        np.testing.assert_allclose(shown[50:170, 50:150, :3], expected[..., :3], atol=1)
        np.testing.assert_array_equal(before[:, :80], shown[:, :80])
        self.assertLess(shown[100, 100, 1], before[100, 100, 1])
        undo = snow.region_tests.run(self.h, 'review_pass', {'pass_id': 'stage:move-1', 'action': 'reject'}, 'undo')
        self.assertEqual(undo['status'], 'ok', undo)
        np.testing.assert_allclose(self.fixture.shown(), before, atol=1)

    def test_stale_preview_and_invalid_inputs_make_no_layers(self):
        stale = snow.region_tests.run(self.h, 'relight_preview', dict(self.params, expected_revision='old'))
        self.assertEqual(stale['error_code'], 'canvas_changed')
        for patch in [dict(amount=0), dict(amount=1.1), dict(feather=-1), dict(box=[0, 0, 601, 20])]:
            with self.assertRaises(ValueError):
                snow.region_tests.run(self.h, 'relight', dict(self.params, **patch), 'bad')
        self.assertEqual(len(self.h.doc.root.childNodes()), 1)

    def test_preview_and_commit_skip_protected_features_and_legacy_areas(self):
        from types import SimpleNamespace
        import cv2
        feature = np.zeros((120, 100), np.uint8)
        feature[:, 15:25] = 255
        legacy = np.zeros_like(feature)
        legacy[60:80] = 255
        self.h._feature_active = lambda doc: True
        self.h.doc.protectedSelection = lambda: SimpleNamespace(pixelData=lambda *rect: feature.tobytes())
        self.h._protect_area_masks = lambda doc, rect: [('kept', legacy.tobytes())]
        preview = snow.region_tests.run(self.h, 'relight_preview', self.params)
        expected = cv2.imread(preview['image_path'], cv2.IMREAD_UNCHANGED)
        original = cv2.imread(preview['before_path'], cv2.IMREAD_UNCHANGED)
        inside = (legacy | feature) > 0
        np.testing.assert_array_equal(expected[inside], original[inside])
        self.assertTrue(np.any(expected[~inside] != original[~inside]))
        snow.region_tests.run(self.h, 'relight', dict(self.params, stage_id='move-1'), 'r1')
        alpha = self.fixture.stage().childNodes()[0].data[50:170, 50:150, 3]
        self.assertEqual(int(alpha[inside].max()), 0)
        self.assertGreater(int(alpha[~inside].max()), 0)
