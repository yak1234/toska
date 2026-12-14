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
