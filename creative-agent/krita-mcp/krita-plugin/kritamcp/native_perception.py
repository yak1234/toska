# SPDX-License-Identifier: GPL-3.0-or-later
"""Read named document masks alongside a canvas observation. Coordinates are always document pixels."""
from .creative_validation import canvas_pixel, fields, text
from .paint_only_here import is_system_feature


MAX_MATCHES = 12
MAX_NAME_CHARS = 1000


def _matches(features):
    """Keep complete names for later selection expressions. Omitted counts exclude private masks."""
    names, used, omitted = [], 0, 0
    for feature in features:
        if is_system_feature(feature):
            continue
        name = feature.name()
        if len(names) >= MAX_MATCHES or used + len(name) > MAX_NAME_CHARS:
            omitted += 1
            continue
        names.append(name)
        used += len(name)
    return {'names': names, 'omitted': omitted}


def inspect_masks(doc, query):
    """No segmentation or guessing from bounds. Missing capabilities and empty answers are distinct."""
    fields(query, ('point', 'feature'))
    if len(query) != 1:
        raise ValueError('Inspect exactly one point or named feature.')
    if 'point' in query:
        point = query['point']
        if not isinstance(point, list) or len(point) != 2:
            raise ValueError('Expected point [x, y] in document pixels.')
        x, y = canvas_pixel(*point, 'x', 'y', doc.width(), doc.height())
        if not callable(getattr(doc, 'featuresAt', None)):
            return {'status': 'unavailable'}
        return {'status': 'ok', 'point': [x, y], 'covering': _matches(doc.featuresAt(x, y))}

    name = text(query['feature'], 'feature', 256)
    if not all(callable(getattr(doc, method, None)) for method in
               ('feature', 'featuresTouching', 'featuresOverlapping')):
        return {'status': 'unavailable'}
    feature = doc.feature(name)
    if feature is None or is_system_feature(feature):
        return {'status': 'missing'}
    bounds = feature.bounds()
    colour = feature.meanColor()
    return {
        'status': 'ok', 'feature': name, 'protected': bool(feature.isProtected()),
        'bounds': [bounds.x(), bounds.y(), bounds.width(), bounds.height()],
        'area_pixels': feature.area(),
        'mean_color_when_mask_set': colour.name() if colour.isValid() else None,
        'touching': _matches(doc.featuresTouching(feature)),
        'overlapping': _matches(doc.featuresOverlapping(feature)),
    }
