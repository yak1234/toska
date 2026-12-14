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


def change_evidence(doc, session, query, projection, revision, identity, save):
    """Consume one bounded baseline in this session. Do not infer authorship from a revision."""
    fields(query, ('track', 'compare'))
    if len(query) != 1 or ('compare' in query and query['compare'] is not True):
        raise ValueError('Track one canvas rectangle or compare the last tracked rectangle.')
    baseline = session.pop('_change_baseline', None)
    unavailable = {'status': 'unavailable'}
    if (not identity or identity != session.get('document_id') or not revision
            or not all(callable(getattr(doc, name, None)) for name in
                       ('changedProjectionPixels', 'changedRect', 'revision'))
            or doc.revision() != revision):
        return unavailable
    size = (doc.width(), doc.height())
    if (projection.width(), projection.height()) != size:
        return unavailable
    if 'track' in query:
        area = query['track']
        if not isinstance(area, list) or len(area) != 4 or any(type(v) is not int for v in area):
            raise ValueError('Track [x,y,width,height] in document pixels.')
        x, y, w, h = area
        if min(x, y) < 0 or not (1 <= w <= 1024 and 1 <= h <= 1024) or x+w > size[0] or y+h > size[1]:
            raise ValueError('Track an on-canvas area up to 1024 pixels per side.')
        # A margin on every available side, capped at 2048 square including the target.
        pad = max(64, max(w, h) // 2)
        left, top = max(0, x-pad), max(0, y-pad)
        context = [left, top, min(size[0], x+w+pad)-left, min(size[1], y+h+pad)-top]
        before = projection.copy(*context)
        if before.isNull() or doc.revision() != revision:
            return unavailable
        session['_change_baseline'] = (identity, size, revision, list(area), context, before)
        return {'status': 'tracked', 'target': area, 'context': context, 'native_revision': str(revision)}
    if not baseline:
        return unavailable
    previous, dimensions, start, area, context, before = baseline
    if previous != identity or dimensions != size or start > revision:
        return unavailable
    damage = doc.changedRect(start)
    after = projection.copy(*context)
    x, y, w, h = area
    local = (x-context[0], y-context[1], w, h)
    old, new = before.copy(*local), after.copy(*local)
    total = doc.changedProjectionPixels(before, after)
    changed = doc.changedProjectionPixels(old, new)
    if not 0 <= changed <= total <= context[2]*context[3] or doc.revision() != revision:
        return unavailable
    views = []
    for label, image, bounds in [('context before', before, context), ('context after', after, context),
                                 ('detail before', old, area), ('detail after', new, area)]:
        if bounds == context and label.startswith('context') and area == context:
            continue
        if label.startswith('context') and max(bounds[2:]) > 768:
            from .qt_compat import Qt
            image = image.scaled(768, 768, Qt.AspectRatioMode.KeepAspectRatio, Qt.TransformationMode.SmoothTransformation)
        views.append({'label': label, 'region': bounds, 'scale': round(image.width()/bounds[2], 4),
                      'path': save(image, bounds)})
    return {'status': 'compared', 'target': area, 'context': context,
            'native_revisions': [str(start), str(revision)],
            'redraw_bounds_only': [damage.x(), damage.y(), damage.width(), damage.height()],
            'changed_target_pixels': changed, 'target_pixels': w*h,
            'changed_context_outside_target_pixels': total-changed,
            'outside_context': 'unmeasured', 'views': views}


def preview_mask(doc, query, revision, save):
    """Show a detached candidate within a bounded ROI. Never install a selection."""
    fields(query, ('preview',), ('preview',))
    request = query['preview']
    fields(request, ('region', 'outline', 'seeds'), ('region',))
    if len(request) != 2:
        raise ValueError('Use one closed outline or one pair of inside and outside seed points.')
    region = request['region']
    if not isinstance(region, list) or len(region) != 4 or any(type(v) is not int for v in region):
        raise ValueError('Preview region must be [x,y,width,height].')
    x, y, w, h = region
    if min(x, y) < 0 or not (1 <= w <= 1024 and 1 <= h <= 1024) or x+w > doc.width() or y+h > doc.height():
        raise ValueError('Preview an on-canvas rectangle up to 1024 pixels per side.')
    outline = 'outline' in request
    points = request['outline' if outline else 'seeds']
    if not isinstance(points, list) or not (3 <= len(points) <= 16 if outline else len(points) == 2):
        raise ValueError('Use 3 to 16 outline points or two seeds.')
    for point in points:
        if (not isinstance(point, list) or len(point) != 2 or any(type(v) is not int for v in point)
                or not (x <= point[0] < x+w and y <= point[1] < y+h)):
            raise ValueError('Points must be document pixels inside the preview region.')
    if len(set(map(tuple, points))) != len(points):
        raise ValueError('Use distinct points.')
    method = 'maskSnapOutline' if outline else 'maskSegments'
    unavailable = {'status': 'unavailable'}
    if not revision or not callable(getattr(doc, method, None)) or doc.revision() != revision:
        return unavailable
    from .qt_compat import QImage, QPointF
    if outline:
        candidate = doc.maskSnapOutline([QPointF(*p) for p in points], {'timeoutMs': 1200})
    else:
        from krita import Selection
        hints = [Selection(), Selection()]
        for hint, point in zip(hints, points):
            hint.select(*point, 1, 1, 255)
        masks = doc.maskSegments(hints, {'rect': region, 'timeoutMs': 1200})
        candidate = masks[0] if masks and len(masks) == 2 else None
    if candidate is None or doc.revision() != revision:
        return unavailable
    data = bytes(candidate.pixelData(*region))
    if len(data) != w*h or not any(data):
        return unavailable
    image = QImage(data, w, h, w, QImage.Format.Format_Grayscale8).copy()
    if image.isNull():
        return unavailable
    return {'status': 'preview', 'method': method, 'applied': False, 'region': region,
            'views': [{'label': 'candidate mask, white inside, preview only', 'scale': 1,
                       'region': region, 'path': save(image, region)}]}
