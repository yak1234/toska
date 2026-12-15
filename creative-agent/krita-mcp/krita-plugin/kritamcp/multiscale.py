# SPDX-License-Identifier: GPL-3.0-or-later
"""One transient native before image per session. Never put pixels into history or the journal."""
import base64
import uuid

import numpy as np

from .geometry_data import bounds
from .shape_mask import read_shape

MAX_PIXELS = 32_000_000  # holds a 6000 x 4500 painting, at most 128 MB retained
SIDE = 512
LIMIT = 2


def _crop(rect, w, h):
    x, y, rw, rh = bounds(rect, w, h)
    cw, ch = min(SIDE, w), min(SIDE, h)
    return [min(w - cw, max(0, x + (rw - cw) // 2)), min(h - ch, max(0, y + (rh - ch) // 2)), cw, ch]


def _png(image, rect):
    import cv2
    x, y, w, h = rect
    ok, data = cv2.imencode('.png', image[y:y+h, x:x+w])
    if not ok:
        raise ValueError('Native detail encoding failed.')
    return base64.b64encode(data).decode('ascii')


def measure(before, after, shape):
    """Count visible BGRA changes, strip by strip. Return the strongest changed target pixel for an extra crop."""
    import cv2
    h, w = before.shape[:2]
    if shape:
        (x, y, rw, rh), raw = shape
        mask = np.frombuffer(raw, np.uint8).reshape(rh, rw)
        total = int(np.count_nonzero(mask))
    else:
        total = w * h
    left, top, right, bottom = w, h, 0, 0
    count = significant = outside = peak = 0
    focus = None
    rows = max(1, 1_000_000 // w)
    for start in range(0, h, rows):
        stop = min(h, start + rows)
        a, b = before[start:stop], after[start:stop]
        delta = cv2.absdiff(a, b).max(axis=2)
        delta[(a[:, :, 3] == 0) & (b[:, :, 3] == 0)] = 0
        if shape:
            selected = np.zeros_like(delta)
            lo, hi = max(start, y), min(stop, y+rh)
            if hi > lo:
                selected[lo-start:hi-start, x:x+rw] = mask[lo-y:hi-y]
            outside += int(np.count_nonzero(delta[selected == 0]))
            delta[selected == 0] = 0
        n = int(np.count_nonzero(delta))
        if not n:
            continue
        count += n
        significant += int(np.count_nonzero(delta >= 8))
        dx, dy, dw, dh = cv2.boundingRect(delta)
        left, top = min(left, dx), min(top, start + dy)
        right, bottom = max(right, dx + dw), max(bottom, start + dy + dh)
        _, maximum, _, point = cv2.minMaxLoc(delta)
        if maximum > peak:
            peak = maximum
            focus = [point[0], point[1] + start, 1, 1]
    return {'changed_pixels': count, 'target_pixels': total, 'coverage': count / total,
            'significant_pixels': significant, 'outside_pixels': outside,
            'bounds': [left, top, right-left, bottom-top] if count else None}, focus


def inspect(host, doc, session, params):
    w, h = doc.width(), doc.height()
    # Consume matching baselines once. Opening a new move always retires unreviewed snapshots.
    previous = session.get('_multiscale')
    if 'token' in params:
        if not previous or previous[0] != params['token'] or previous[1].shape != (h, w, 4):
            return {'status': 'stale'}
    else:
        previous = None
    # A non-retaining look inside a brush pass must leave the stage's baseline intact.
    sample = not previous and params.get('retain') is False
    if not sample:
        session.pop('_multiscale', None)
    if w*h > MAX_PIXELS or doc.colorModel() != 'RGBA' or doc.colorDepth() != 'U8':
        return {'status': 'unavailable'}
    if params['expected_revision'] != host._creative_revision(doc):
        return {'status': 'stale'}
    if not previous:
        regions = params.get('regions', [])
        if not isinstance(regions, list) or len(regions) > LIMIT:
            raise ValueError('Expected at most two detail regions.')
        shape = read_shape(params['shape'], session.get('output'), w, h) if 'shape' in params else None
        crops = []
        for rect in regions:
            crop = _crop(rect, w, h)
            if crop not in crops:
                crops.append(crop)
    read, done = host._area_reader(doc, session)
    try:
        if sample:
            tiles = [{'rect': r, 'png': _png(read(r), [0, 0, r[2], r[3]])} for r in crops]
            return {'status': 'ok', 'token': uuid.uuid4().hex, 'tiles': tiles}
        current = read([0, 0, w, h])
    finally:
        done()
    if not previous:
        tiles = [{'rect': r, 'png': _png(current, r)} for r in crops]
        token = uuid.uuid4().hex
        if params.get('retain', True):
            session['_multiscale'] = token, current, shape, crops
        return {'status': 'ok', 'token': token, 'tiles': tiles}
    _, before, shape, crops = previous
    change, focus = measure(before, current, shape)
    if focus and not any(x <= focus[0] < x+rw and y <= focus[1] < y+rh for x, y, rw, rh in crops):
        crops = crops[:LIMIT-1] + [_crop(focus, w, h)]
    pairs = [{'rect': r, 'before': _png(before, r), 'after': _png(current, r)} for r in crops] if focus else []
    return {'status': 'ok', 'change': change, 'pairs': pairs}
