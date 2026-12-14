# SPDX-License-Identifier: GPL-3.0-or-later
"""Local dodge and burn. Preview and commit share one guide-free crop and the same light field."""
import os
import tempfile

import numpy as np

from .creative_validation import fields, numeric, text
from .geometry_data import bounds


def relight_pixels(canvas, amount, feather=0.25, mask=None):
    """Return a normal BGRA paint layer. Only change the low-frequency value, preserving texture."""
    import cv2
    height, width = canvas.shape[:2]
    size = min(height, width)
    radius = min(96, max(2, round(size / 28)))
    value = cv2.cvtColor(canvas, cv2.COLOR_BGRA2GRAY)
    base = cv2.blur(value, (2 * radius + 1,) * 2).astype(np.float32)
    # Attenuate near clipping. Add the same offset to each channel to keep local colour differences.
    headroom = (255 - base) if amount > 0 else base
    offset = np.rint(headroom * (0.5 * amount)).astype(np.int16)
    overlay = np.empty_like(canvas)
    for channel in range(3):
        overlay[..., channel] = np.clip(canvas[..., channel] + offset, 0, 255)
    alpha = np.full((height, width), 255, np.uint8) if mask is None else mask.copy()
    if feather:
        # Include the crop's exterior, even when the found area fills the whole box.
        distance = cv2.distanceTransform(np.pad(alpha, 1), cv2.DIST_L2, 3)[1:-1, 1:-1]
        t = np.clip((distance - .5) / (feather * size / 2), 0, 1)
        alpha = np.rint(alpha * t * t * (3 - 2 * t)).astype(np.uint8)
    # A normal overlay cannot preserve partial alpha. Leave translucent edges and empty canvas alone.
    alpha[(canvas[..., 3] != 255) | (np.abs(offset) * alpha.astype(np.int32) < 128)] = 0
    overlay[..., 3] = alpha
    overlay[alpha == 0] = 0
    return overlay


def _layer(params):
    return dict({k: params[k] for k in ('name', 'stage_id', 'panel') if k in params}, type='paint')


def prepare(host, doc, session, params):
    from . import shape_mask
    from .paint_only_here import AREAS
    fields(params, ('name', 'stage_id', 'panel', 'box', 'amount', 'feather', 'inside_shape', 'expected_revision'),
           ('name', 'amount', 'box'))
    text(params['name'], 'name')
    amount = numeric(params['amount'], 'amount', -1, 1)
    if not amount:
        raise ValueError('Choose a nonzero relighting amount.')
    feather = numeric(params.get('feather', .25), 'feather', 0, 1)
    rect = bounds(params['box'], doc.width(), doc.height())
    x, y, w, h = rect
    if w * h > 4194304:
        raise ValueError('Relight a smaller area, at most 4 megapixels at a time.')
    host._craft_check_rgba(doc, 'Relight')
    host._comic_validate_scope(doc, session, 'create_layer', params)
    host._craft_validate_create(doc, session, _layer(params))
    mask = np.full((h, w), 255, np.uint8)
    if 'inside_shape' in params:
        (sx, sy, sw, sh), plane = shape_mask.read_shape(params['inside_shape'], session['output'], doc.width(), doc.height())
        x0, y0, x1, y1 = max(x, sx), max(y, sy), min(x + w, sx + sw), min(y + h, sy + sh)
        if x1 <= x0 or y1 <= y0:
            raise ValueError('The found shape misses the relighting box.')
        mask.fill(0)
        mask[y0-y:y1-y, x0-x:x1-x] = np.frombuffer(plane, np.uint8).reshape(sh, sw)[y0-sy:y1-sy, x0-sx:x1-sx]
    if AREAS.area(doc) and not AREAS.present(doc):
        raise ValueError('Restore Paint only here before relighting.')
    if host._feature_active(doc):
        protected = bytes(doc.protectedSelection().pixelData(*rect))
        mask[np.frombuffer(protected, np.uint8).reshape(h, w) > 0] = 0
    for _, protected in host._protect_area_masks(doc, rect):
        mask[np.frombuffer(protected, np.uint8).reshape(h, w) > 0] = 0
    read, done = host._area_reader(doc, session)
    try:
        canvas = read(rect)
    finally:
        done()
    overlay = relight_pixels(canvas, amount, feather, mask)
    changed = int(np.count_nonzero(overlay[..., 3]))
    if not changed:
        raise ValueError('No visible change on editable opaque pixels. Check the box, amount and protections.')
    return canvas, overlay, dict(box=list(rect), amount=amount, feather=feather, changed_pixels=changed)


def preview(host, doc, session, params):
    import cv2
    from .texture_craft import TextureCraft
    revision = host._creative_revision(doc)
    if params.get('expected_revision') != revision:
        return dict(error='Observe the fresh canvas before previewing the light.', error_code='canvas_changed')
    canvas, overlay, report = prepare(host, doc, session, params)

    def save(image):
        with tempfile.NamedTemporaryFile(dir=session['output'], prefix='relight-', suffix='.png', delete=False) as f:
            ok, encoded = cv2.imencode('.png', image)
            if not ok:
                raise RuntimeError('Could not encode the lighting preview.')
            f.write(encoded.tobytes())
            return os.path.abspath(f.name)

    return dict(status='ok', region=report['box'], revision=revision, relight=report,
                before_path=save(canvas), image_path=save(TextureCraft._texture_over(canvas, overlay)))


def apply(host, doc, session, params, prepared):
    from . import canvas_projection
    _, overlay, report = prepared
    created = host._craft_create(doc, session, _layer(params))
    layer = host._creative_node(doc, created['layer_id'])
    if layer.setPixelData(overlay.tobytes(), *report['box']) is False:
        raise RuntimeError('Toska rejected the lighting layer.')
    canvas_projection.pixels_written(doc, tuple(report['box']))
    return dict(created, layer_type='relight', relight=report)
