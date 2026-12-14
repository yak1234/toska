# SPDX-License-Identifier: GPL-3.0-or-later
"""Read-only observations through the plugin dispatch on a fake document."""
import unittest
from types import SimpleNamespace
from unittest.mock import Mock

from test_feature_guard import Setup, Feature, run
from creative_test_package.native_perception import inspect_masks, MAX_MATCHES
from creative_test_package.paint_only_here import SYSTEM_KIND


class PerceptionTests(Setup, unittest.TestCase):
    def setUp(self):
        super().setUp()
        self.sky, self.moon = self.doc.feature_list
        self.internal = Feature('private', (0, 0, 2, 2), kind=SYSTEM_KIND, protected=True)
        self.doc.feature_list.append(self.internal)
        self.doc.featuresAt = Mock(return_value=[])
        self.doc.featuresTouching = Mock(return_value=[self.internal])
        self.doc.featuresOverlapping = Mock(return_value=[self.internal])
        self.h._creative_session['seam_candidates'] = []

    def test_ordinary_observe(self):
        result = run(self.h, 'observe', {})
        self.assertEqual(result['status'], 'ok', result)
        self.assertNotIn('inspection', result)
        self.doc.featuresAt.assert_not_called()
        self.doc.featuresTouching.assert_not_called()
        self.doc.featuresOverlapping.assert_not_called()

    def test_crop_uses_document_point_and_filters_private_masks(self):
        self.doc.featuresAt.return_value = [self.sky, self.internal, self.moon]
        result = run(self.h, 'observe', {'region': [2, 0, 2, 2], 'inspect': {'point': [3, 0]}})
        self.assertEqual(result['status'], 'ok', result)
        self.assertEqual(result['inspection']['covering'], {'names': ['Sky', 'Moon'], 'omitted': 0})
        self.doc.featuresAt.assert_called_once_with(3, 0)
        self.assertEqual(self.doc.agent_calls, [])
        self.assertNotIn('private', str(result))

    def test_existing_artwork_with_neighbours(self):
        self.sky.area = lambda: 7
        self.sky.prot = True
        self.sky.meanColor = lambda: SimpleNamespace(isValid=lambda: True, name=lambda: '#123456')
        self.doc.featuresTouching.return_value += [Feature('Hill', (0, 2, 4, 1))]
        self.doc.featuresOverlapping.return_value += [self.moon]
        result = run(self.h, 'observe', {'inspect': {'feature': 'Sky'}})
        self.assertEqual(result['status'], 'ok', result)
        self.assertEqual(result['inspection'], {
            'status': 'ok', 'feature': 'Sky', 'protected': True, 'bounds': [0, 0, 4, 2],
            'area_pixels': 7, 'mean_color_when_mask_set': '#123456',
            'touching': {'names': ['Hill'], 'omitted': 0},
            'overlapping': {'names': ['Moon'], 'omitted': 0}})
        self.doc.featuresTouching.assert_called_once_with(self.sky)
        self.doc.featuresOverlapping.assert_called_once_with(self.sky)
        self.assertEqual(self.doc.agent_calls, [])
        self.sky.meanColor = lambda: SimpleNamespace(isValid=lambda: False)
        self.assertIsNone(inspect_masks(self.doc, {'feature': 'Sky'})['mean_color_when_mask_set'])

    def test_empty_document_and_missing_binding_are_distinct(self):
        self.doc.feature_list.clear()
        query = {'point': [0, 0]}
        self.assertEqual(inspect_masks(self.doc, query)['covering'], {'names': [], 'omitted': 0})
        self.doc.featuresAt = None
        self.assertEqual(run(self.h, 'observe', {'inspect': query})['inspection'], {'status': 'unavailable'})
        self.doc.featuresTouching = None
        self.assertEqual(inspect_masks(self.doc, {'feature': 'Sky'}), {'status': 'unavailable'})

    def test_unknown_and_internal_names_are_indistinguishable(self):
        for name in ('absent', 'private'):
            self.assertEqual(inspect_masks(self.doc, {'feature': name}), {'status': 'missing'})

    def test_bounded_matches(self):
        self.doc.featuresAt.return_value = [self.internal] + [
            Feature(str(i), (0, 0, 1, 1)) for i in range(MAX_MATCHES + 5)]
        result = inspect_masks(self.doc, {'point': [0, 0]})['covering']
        self.assertEqual(len(result['names']), MAX_MATCHES)
        self.assertEqual(result['omitted'], 5)

    def test_invalid_queries_never_reach_spatial_calls(self):
        for query in (None, {}, {'other': 1}, {'feature': ' '}, {'point': [0, 0], 'feature': 'Sky'},
                      *({'point': p} for p in ([True, 1], [1.1, 0], [0, -1], [0, self.doc.height()],
                                                [self.doc.width(), 0], [0], '12'))):
            with self.subTest(query=query), self.assertRaises(ValueError):
                inspect_masks(self.doc, query)
        self.doc.featuresAt.assert_not_called()
        self.doc.featuresTouching.assert_not_called()


class ChangeEvidenceTests(unittest.TestCase):
    def setUp(self):
        self.doc = Mock()
        self.doc.width.return_value = self.doc.height.return_value = 1000
        self.doc.revision.return_value = 13
        self.doc.changedRect.return_value = SimpleNamespace(x=lambda: 0, y=lambda: 0,
                                                           width=lambda: 1000, height=lambda: 1000)
        self.session = {'document_id': 'alpha'}
        self.image = Mock()
        self.image.width.return_value = self.image.height.return_value = 1000
        self.image.copy.side_effect = self.crop

    def crop(self, x, y, w, h):
        return SimpleNamespace(isNull=lambda: False, width=lambda: w, height=lambda: h, copy=self.crop)

    def query(self, query, identity='alpha'):
        from creative_test_package.native_perception import change_evidence
        return change_evidence(self.doc, self.session, query, self.image, 13, identity,
                               lambda image, bounds: 'preview.png')

    def test_expired_history_is_not_pixel_damage(self):
        self.assertEqual(self.query({'track': [0, 0, 30, 10]})['context'], [0, 0, 94, 74])
        self.doc.changedProjectionPixels.side_effect = [0, 0]
        result = self.query({'compare': True})
        self.assertEqual(result['changed_target_pixels'], 0)
        self.assertEqual(result['redraw_bounds_only'], [0, 0, 1000, 1000])
        self.assertEqual([v['scale'] for v in result['views']], [1, 1, 1, 1])
        self.assertEqual(self.query({'compare': True})['status'], 'unavailable')

    def test_edited_margin_is_separate(self):
        self.query({'track': [930, 910, 70, 90]})
        self.doc.changedProjectionPixels.side_effect = [50, 30]
        result = self.query({'compare': True})
        self.assertEqual(result['changed_context_outside_target_pixels'], 20)
        self.assertEqual(result['changed_target_pixels'], 30)
        self.assertEqual(result['outside_context'], 'unmeasured')

    def test_stale_or_missing(self):
        self.query({'track': [0, 0, 1, 1]})
        self.session['document_id'] = 'beta'
        self.assertEqual(self.query({'compare': True}, 'beta')['status'], 'unavailable')
        self.doc.changedProjectionPixels.assert_not_called()
        self.doc.revision.return_value = 14
        self.assertEqual(self.query({'track': [0, 0, 1, 1]}, 'beta')['status'], 'unavailable')
        self.doc.revision.return_value = 13
        self.doc.changedProjectionPixels = None
        self.assertEqual(self.query({'track': [0, 0, 1, 1]}, 'beta')['status'], 'unavailable')

    def test_validate(self):
        for q in ({'compare': False}, {'track': [0,0,1001,2]}, {'track': [True,0,1,1]},
                  {'track': [0,0,1,1], 'compare': True}, {'track': [0,0,1,1], 'feature': 'Sky'}):
            with self.assertRaises(ValueError):
                self.query(q)


class MaskPreviewTests(unittest.TestCase):
    def test_invalid_or_stale_requests_do_not_run(self):
        from creative_test_package.native_perception import preview_mask
        doc = Mock()
        doc.width.return_value = doc.height.return_value = 2048
        doc.revision.return_value = 2
        for args in ({'seeds': [[2, 3], [2, 3]]}, {'seeds': [[0, 0], [4, 3]]},
                     {'outline': [[1, 2], [2, 1]]}, {'outline': [], 'seeds': []}):
            with self.assertRaises(ValueError):
                preview_mask(doc, {'preview': {'region': [0, 0, 4, 4], **args}}, 2, Mock())
        reply = preview_mask(doc, {'preview': {'region': [0, 0, 4, 4], 'seeds': [[0, 0], [3, 3]]}}, 1, Mock())
        self.assertEqual(reply['status'], 'unavailable')
        doc.maskSnapOutline.assert_not_called()
        doc.maskSegments.assert_not_called()

    def test_detached_preview_and_revision_race(self):
        from unittest.mock import patch
        from creative_test_package.native_perception import preview_mask
        import sys
        doc = Mock()
        doc.width.return_value = doc.height.return_value = 64
        doc.revision.return_value = 2
        mask = Mock()
        mask.pixelData.return_value = bytes([255, 0, 0, 0])
        doc.maskSnapOutline.return_value = mask
        doc.maskSegments.return_value = [mask, Mock()]
        image = Mock()
        image.return_value.copy.return_value.isNull.return_value = False
        save = Mock(return_value='candidate.png')
        with patch.dict(sys.modules, {'creative_test_package.qt_compat': SimpleNamespace(QPointF=Mock(), QImage=image),
                                      'krita': SimpleNamespace(Selection=Mock())}):
            for args in ({'outline': [[1,1], [1,2], [2,1]]}, {'seeds': [[1,1], [2,2]]}):
                query = {'preview': {'region': [1,1,2,2], **args}}
                reply = preview_mask(doc, query, 2, save)
                self.assertFalse(reply['applied'])
                self.assertEqual(reply['views'][0]['path'], 'candidate.png')
            doc.revision.side_effect = [2, 3]
            self.assertEqual(preview_mask(doc, query, 2, save)['status'], 'unavailable')
        self.assertEqual(save.call_count, 2)
        doc.setSelection.assert_not_called()
