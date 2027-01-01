# SPDX-FileCopyrightText: 2026 Yakub Rabiutheen <yakub.rabiutheen@gmail.com>
# SPDX-License-Identifier: GPL-3.0-or-later
"""The canvas edit reference, up close (openspec canvas-reference-viewer; the artist, 2026-10-31: "I want it to actually be
zoomable for me to be able to click on the image … something similar to ChatGPT's edit image chat").

Clicking the card's picture opens this window (its own window, never over the canvas):
  - the reference large: the wheel or a pinch zooms around the pointer, dragging pans, the zoom menu has Fit and 50-200 %;
  - Before / after: the toggle, or hold Space, shows the canvas the reference was made from;
  - Show area: the found change in red;
  - Mark: drag a box, or draw around a part. The mark goes with every answer as a polygon in 0-1 canvas coordinates
    (canvas-reference.ts readMark): the area to use, and the area later pictures are compared in;
  - Describe edits: words along the bottom, sent with Return, edit the reference (Try again with words);
  - the card's answers. Any answer closes the window and the card's buttons.
The geometry (normalized, simplified, box_points) is plain Python, tested without Qt."""
import math

from .qt_compat import (QBrush, QButtonGroup, QCheckBox, QColor, QComboBox, QEvent, QGraphicsPathItem, QGraphicsPixmapItem, QGraphicsScene,
                        QGraphicsView, QHBoxLayout, QIcon, QImage, QLabel, QLineEdit, QPainter, QPainterPath, QPen, QPixmap, QPointF,
                        QPushButton, QRectF, QSizePolicy, Qt, QVBoxLayout, QWidget, pyqtSignal)

ZOOMS = (('Fit', None), ('50%', 0.5), ('100%', 1.0), ('200%', 2.0))
MIN_ZOOM, MAX_ZOOM, WHEEL_STEP = 0.05, 8.0, 1.15


def box_points(x0, y0, x1, y1):
    """A box as four corners, clockwise from its top left, whichever way it was dragged."""
    left, right, top, bottom = min(x0, x1), max(x0, x1), min(y0, y1), max(y0, y1)
    return [(left, top), (right, top), (right, bottom), (left, bottom)]


def simplified(points, step):
    """Freehand points, keeping one at least `step` from the last kept (a drawn outline has hundreds a second)."""
    kept = []
    for x, y in points:
        if not kept or (x - kept[-1][0]) ** 2 + (y - kept[-1][1]) ** 2 >= step * step:
            kept.append((x, y))
    return kept


def normalized(points, width, height):
    """Points on the picture (pixels) as a mark in 0-1 canvas coordinates, or None when it encloses nothing."""
    if width <= 0 or height <= 0 or len(points) < 3:
        return None
    mark = [[round(min(1.0, max(0.0, x / width)), 5), round(min(1.0, max(0.0, y / height)), 5)] for x, y in points]
    twice_area = sum(mark[i][0] * mark[i - 1][1] - mark[i - 1][0] * mark[i][1] for i in range(len(mark)))
    return mark if abs(twice_area) / 2 >= 1e-5 else None


def event_point(event):
    """The pointer's position on the widget (PyQt6 position(), PyQt5 pos())."""
    return event.position().toPoint() if hasattr(event, 'position') else event.pos()


class PictureButton(QLabel):
    """The card's picture, clickable: it opens the viewer."""
    clicked = pyqtSignal()

    def __init__(self):
        super().__init__()
        self.setCursor(Qt.CursorShape.PointingHandCursor)
        self.setToolTip('Click to look closer, mark the area and describe edits')

    def mouseReleaseEvent(self, event):
        if event.button() == Qt.MouseButton.LeftButton:
            self.clicked.emit()
        super().mouseReleaseEvent(event)


class ReferenceView(QGraphicsView):
    """The picture: zoom around the pointer, pan by dragging; in a mark tool, dragging marks instead."""
    zoomed = pyqtSignal(float)
    marked = pyqtSignal(object)            # the mark's points in picture pixels, or None when cleared

    def __init__(self, reference, canvas, area):
        super().__init__()
        self.setScene(QGraphicsScene(self))
        self.setRenderHint(QPainter.RenderHint.SmoothPixmapTransform)
        self.setTransformationAnchor(QGraphicsView.ViewportAnchor.AnchorUnderMouse)
        self.setBackgroundBrush(QColor(30, 30, 32))
        self.reference = self.scene().addPixmap(reference)
        size = reference.size()
        # The canvas view is smaller than the reference: scaled to it, both share one set of coordinates.
        self.canvas = self.scene().addPixmap(canvas.scaled(size, Qt.AspectRatioMode.IgnoreAspectRatio, Qt.TransformationMode.SmoothTransformation)) if not canvas.isNull() else None
        if self.canvas: self.canvas.setVisible(False)
        self.area = self.scene().addPixmap(area.scaled(size, Qt.AspectRatioMode.IgnoreAspectRatio, Qt.TransformationMode.FastTransformation)) if not area.isNull() else None
        self.mark_item = QGraphicsPathItem()
        pen = QPen(QColor(255, 214, 10)); pen.setWidth(2); pen.setCosmetic(True); pen.setStyle(Qt.PenStyle.DashLine)
        self.mark_item.setPen(pen); self.mark_item.setBrush(QColor(255, 214, 10, 40)); self.mark_item.setZValue(3)
        self.scene().addItem(self.mark_item)
        self.tool = 'move'; self.drawing = None; self.fit = True
        self.set_tool('move')

    def picture_size(self):
        return self.reference.pixmap().width(), self.reference.pixmap().height()

    def zoom(self):
        return self.transform().m11()

    def set_zoom(self, value):
        """A zoom (1 = 100 %), or None to fit the window."""
        if value is None:
            self.fit = True
            self.fitInView(self.reference, Qt.AspectRatioMode.KeepAspectRatio)
        else:
            self.fit = False
            self.resetTransform(); self.scale(value, value)
        self.zoomed.emit(self.zoom())

    def zoom_by(self, factor):
        target = min(MAX_ZOOM, max(MIN_ZOOM, self.zoom() * factor))
        if target != self.zoom():
            self.fit = False
            self.scale(target / self.zoom(), target / self.zoom()); self.zoomed.emit(self.zoom())

    def resizeEvent(self, event):
        super().resizeEvent(event)
        if self.fit: self.set_zoom(None)

    def wheelEvent(self, event):
        steps = event.angleDelta().y() / 120.0
        if steps: self.zoom_by(WHEEL_STEP ** steps)

    def viewportEvent(self, event):
        # A trackpad pinch on macOS arrives as a native zoom gesture.
        if event.type() == QEvent.Type.NativeGesture and event.gestureType() == Qt.NativeGestureType.ZoomNativeGesture:
            self.zoom_by(1.0 + event.value()); return True
        return super().viewportEvent(event)

    def show_before(self, before):
        if self.canvas: self.canvas.setVisible(before)

    def show_area(self, shown):
        if self.area: self.area.setVisible(shown)

    def set_tool(self, tool):
        """'move' pans; 'box' and 'draw' mark."""
        self.tool = tool
        self.setDragMode(QGraphicsView.DragMode.ScrollHandDrag if tool == 'move' else QGraphicsView.DragMode.NoDrag)
        self.viewport().setCursor(Qt.CursorShape.OpenHandCursor if tool == 'move' else Qt.CursorShape.CrossCursor)

    def scene_point(self, event):
        point = self.mapToScene(event_point(event))
        width, height = self.picture_size()
        return min(float(width), max(0.0, point.x())), min(float(height), max(0.0, point.y()))

    def mousePressEvent(self, event):
        if self.tool != 'move' and event.button() == Qt.MouseButton.LeftButton:
            self.drawing = [self.scene_point(event)]; return
        super().mousePressEvent(event)

    def mouseMoveEvent(self, event):
        if self.drawing is not None:
            point = self.scene_point(event)
            if self.tool == 'box': self.drawing = [self.drawing[0], point]
            else: self.drawing.append(point)
            self.draw_mark(self.current_points()); return
        super().mouseMoveEvent(event)

    def mouseReleaseEvent(self, event):
        if self.drawing is not None:
            point = self.scene_point(event)               # the release point ends the box or the outline, moved or not
            if self.tool == 'box': self.drawing = [self.drawing[0], point]
            else: self.drawing.append(point)
            points = self.current_points(); self.drawing = None
            self.draw_mark(points if len(points) >= 3 else [])
            self.marked.emit(points if len(points) >= 3 else None); return
        super().mouseReleaseEvent(event)

    def current_points(self):
        if not self.drawing: return []
        if self.tool == 'box':
            if len(self.drawing) < 2: return []
            (x0, y0), (x1, y1) = self.drawing
            return box_points(x0, y0, x1, y1)
        return simplified(self.drawing, max(1.0, 3.0 / max(self.zoom(), 1e-6)))

    def draw_mark(self, points):
        path = QPainterPath()
        if points:
            path.moveTo(QPointF(*points[0]))
            for point in points[1:]: path.lineTo(QPointF(*point))
            path.closeSubpath()
        self.mark_item.setPath(path)


def area_pixmap(mask_path):
    """The found area as a red tint (transparent outside it)."""
    mask = QImage(mask_path) if mask_path else QImage()
    if mask.isNull():
        return QPixmap()
    tint = QImage(mask.size(), QImage.Format.Format_ARGB32); tint.fill(QColor(235, 40, 40))
    tint.setAlphaChannel(mask.convertToFormat(QImage.Format.Format_Grayscale8))     # opaque inside the area, clear outside
    faded = QImage(tint.size(), QImage.Format.Format_ARGB32); faded.fill(QColor(0, 0, 0, 0))
    painter = QPainter(faded); painter.setOpacity(0.35); painter.drawImage(0, 0, tint); painter.end()
    return QPixmap.fromImage(faded)


class ReferenceViewer(QWidget):
    """The window: the view, its tools, Describe edits and the card's answers. `answer(action, extra)` sends one."""

    def __init__(self, event, answer, parent=None):
        super().__init__(parent, Qt.WindowType.Window)
        self.setObjectName('referenceViewer'); self.setWindowTitle(event.get('title') or 'Canvas edit reference')
        self.answer = answer; self.answered = False; self.mark = None; self.before_held = False; self.reference_id = event.get('id')
        reference = QPixmap(event.get('reference_path') or event.get('image_path') or '')
        self.view = ReferenceView(reference, QPixmap(event.get('canvas_path') or ''), area_pixmap(event.get('mask_path')))
        self.view.zoomed.connect(self.show_zoom); self.view.marked.connect(self.set_mark)

        tools = QHBoxLayout()
        self.zoom_box = QComboBox(); self.zoom_box.setAccessibleName('Zoom')
        for label, _value in ZOOMS: self.zoom_box.addItem(label)
        self.zoom_box.activated.connect(lambda index: self.view.set_zoom(ZOOMS[index][1]))
        self.zoom_label = QLabel(); self.zoom_label.setObjectName('muted'); self.zoom_label.setMinimumWidth(44)
        self.before = QPushButton('Before / after'); self.before.setCheckable(True)
        self.before.setToolTip('Show your canvas as it was (or hold Space)')
        self.before.toggled.connect(lambda on: self.view.show_before(on))
        self.before.setEnabled(self.view.canvas is not None)
        self.show_found = QCheckBox('Show area'); self.show_found.setChecked(True)
        self.show_found.setToolTip('The change Toska found, in red'); self.show_found.toggled.connect(self.view.show_area)
        self.show_found.setEnabled(self.view.area is not None)
        self.tool_group = QButtonGroup(self)
        self.tool_buttons = {}
        for tool, label, tip in (('move', 'Move', 'Drag to move around the picture'), ('box', 'Mark box', 'Drag a box around the part to change'),
                                 ('draw', 'Mark freehand', 'Draw around the part to change')):
            button = QPushButton(label); button.setCheckable(True); button.setToolTip(tip)
            button.clicked.connect(lambda _checked=False, chosen=tool: self.view.set_tool(chosen))
            self.tool_group.addButton(button); self.tool_buttons[tool] = button; tools.addWidget(button)
        self.tool_buttons['move'].setChecked(True)
        self.clear = QPushButton('Clear mark'); self.clear.setEnabled(False); self.clear.clicked.connect(lambda: self.set_mark(None, drawn=False))
        tools.addWidget(self.clear); tools.addStretch(1)
        for widget in (self.show_found, self.before, self.zoom_label, self.zoom_box): tools.addWidget(widget)

        self.hint = QLabel('Scroll or pinch to zoom, drag to move. Hold Space to see your canvas as it was.')
        self.hint.setObjectName('muted'); self.hint.setWordWrap(True)

        edits = QHBoxLayout()
        self.describe = QLineEdit(); self.describe.setPlaceholderText('Describe edits'); self.describe.setAccessibleName('Describe edits')
        self.describe.returnPressed.connect(self.send_edit)
        self.send = QPushButton('Send'); self.send.clicked.connect(self.send_edit)
        edits.addWidget(self.describe, 1); edits.addWidget(self.send)

        answers = QHBoxLayout(); self.answer_buttons = []
        for label, action in zip(event.get('options') or [], event.get('actions') or []):
            button = QPushButton(label); button.setSizePolicy(QSizePolicy.Policy.Preferred, QSizePolicy.Policy.Fixed)
            button.clicked.connect(lambda _checked=False, chosen=action: self.choose(chosen))
            answers.addWidget(button); self.answer_buttons.append(button)

        layout = QVBoxLayout(self)
        layout.addLayout(tools); layout.addWidget(self.view, 1); layout.addWidget(self.hint); layout.addLayout(edits); layout.addLayout(answers)
        self.resize(1100, 860)
        self.view.set_zoom(None)

    def show_zoom(self, value):
        self.zoom_label.setText(f'{round(value * 100)}%')

    def set_mark(self, points, drawn=True):
        width, height = self.view.picture_size()
        self.mark = normalized(points, width, height) if points else None
        if not drawn or self.mark is None: self.view.draw_mark([])
        self.clear.setEnabled(self.mark is not None)
        self.hint.setText('The marked area goes with your answer: Use paints inside it, an edit is compared inside it.' if self.mark
                          else 'Scroll or pinch to zoom, drag to move. Hold Space to see your canvas as it was.')

    def extra(self):
        return {'area': self.mark} if self.mark else {}

    def choose(self, action):
        self.finish(action, self.extra())

    def send_edit(self):
        words = self.describe.text().strip()
        if words: self.finish('retry', dict(self.extra(), text=words))

    def finish(self, action, extra):
        if self.answered: return
        self.answered = True
        for button in self.answer_buttons + [self.send]: button.setEnabled(False)
        self.answer(action, extra)
        self.close()

    def keyPressEvent(self, event):
        if event.key() == Qt.Key.Key_Space and not event.isAutoRepeat() and not self.describe.hasFocus():
            self.before_held = True; self.view.show_before(True); return
        super().keyPressEvent(event)

    def keyReleaseEvent(self, event):
        if event.key() == Qt.Key.Key_Space and not event.isAutoRepeat() and self.before_held:
            self.before_held = False; self.view.show_before(self.before.isChecked()); return
        super().keyReleaseEvent(event)


# ----- the asset edit viewer: Stage 1 (the region) and Stage 3 (the preview) in one window ------------------------------
# (unified-asset-painting, spec 4.1; the artist, 2026-12: the same zoomable window, first to place the box and choose the
# pictures, then to compare the edit with the canvas, choose the area to paint and answer.) The companion's side is
# studio-asset-edit.ts: it sends asset_edit_region / asset_edit_preview and takes asset_edit_generate / _mask / _paint /
# _adjust_region / _discard. Boxes are canvas pixels [x, y, w, h]; the picture on screen may be smaller than the canvas,
# so every conversion goes through a scale (the pixmap's size over the canvas's).
MAX_ASSETS = 4
DIM_COLOR = (0, 0, 0, 145)             # outside the box, in Stage 1
BOX_COLOR = '#FFD60A'                  # the box and the lasso: vivid yellow
MASK_MODES = (('auto_diff', 'Auto diff mask'), ('whole_box', 'Whole rough box'))


def normalize_box(box, canvas_size):
    """A box [x, y, w, h] in whole canvas pixels, inside the canvas, or None when it is missing, empty or off the canvas."""
    if not box or len(box) != 4 or not canvas_size:
        return None
    try:
        x, y, w, h = (float(v) for v in box); cw, ch = int(canvas_size[0]), int(canvas_size[1])
    except (TypeError, ValueError):
        return None
    left, top = max(0, min(cw, math.floor(x))), max(0, min(ch, math.floor(y)))
    right, bottom = max(0, min(cw, math.ceil(x + w))), max(0, min(ch, math.ceil(y + h)))
    return [left, top, right - left, bottom - top] if right - left >= 1 and bottom - top >= 1 else None


def box_from_points(points, sx, sy, canvas_size):
    """The canvas box around points on the picture (pixels; the picture is sx, sy times the canvas), or None."""
    if not points or sx <= 0 or sy <= 0:
        return None
    xs, ys = [p[0] / sx for p in points], [p[1] / sy for p in points]
    return normalize_box([min(xs), min(ys), max(xs) - min(xs), max(ys) - min(ys)], canvas_size)


def scene_box(box, sx, sy):
    """A canvas box as a rectangle on the picture."""
    return [box[0] * sx, box[1] * sy, box[2] * sx, box[3] * sy]


def moved_box(box, dx, dy, canvas_size):
    """The box moved by (dx, dy) canvas pixels, kept whole inside the canvas."""
    cw, ch = int(canvas_size[0]), int(canvas_size[1])
    return [int(max(0, min(cw - box[2], round(box[0] + dx)))), int(max(0, min(ch - box[3], round(box[1] + dy)))), box[2], box[3]]


def toggle_asset(selected, asset_id, limit=MAX_ASSETS):
    """(the chosen ids, whether it changed): an id on is taken off, one off is added unless `limit` are chosen already."""
    chosen = list(selected)
    if asset_id in chosen:
        chosen.remove(asset_id); return chosen, True
    if len(chosen) >= limit:
        return chosen, False
    chosen.append(asset_id); return chosen, True


def mark_in_canvas(points, crop, sx, sy, canvas_size):
    """A mark drawn on the preview (pixels of the crop's picture) as the companion reads it: a polygon in 0-1 canvas
    coordinates. None when it encloses nothing, or the crop or canvas is not known."""
    if not points or not crop or not canvas_size or sx <= 0 or sy <= 0:
        return None
    cw, ch = canvas_size
    return normalized([(crop[0] + x / sx, crop[1] + y / sy) for x, y in points], cw, ch)


def mask_overlay_pixmap(mask_path, mask_bounds, crop, size):
    """The found area (a mask file at `mask_bounds`, canvas pixels) as a red tint on the crop's picture (`size`)."""
    tint = area_pixmap(mask_path)
    if tint.isNull() or not mask_bounds or not crop or crop[2] <= 0 or crop[3] <= 0:
        return QPixmap()
    sx, sy = size.width() / crop[2], size.height() / crop[3]
    overlay = QImage(size, QImage.Format.Format_ARGB32); overlay.fill(QColor(0, 0, 0, 0))
    painter = QPainter(overlay)
    painter.drawPixmap(QRectF((mask_bounds[0] - crop[0]) * sx, (mask_bounds[1] - crop[1]) * sy, mask_bounds[2] * sx, mask_bounds[3] * sy),
                       tint, QRectF(tint.rect()))
    painter.end()
    return QPixmap.fromImage(overlay)


def box_overlay_pixmap(box, crop, size):
    """The whole rough box (canvas pixels) as a red tint on the crop's picture (`size`)."""
    if not box or not crop or crop[2] <= 0 or crop[3] <= 0:
        return QPixmap()
    sx, sy = size.width() / crop[2], size.height() / crop[3]
    overlay = QImage(size, QImage.Format.Format_ARGB32); overlay.fill(QColor(0, 0, 0, 0))
    painter = QPainter(overlay)
    painter.fillRect(QRectF((box[0] - crop[0]) * sx, (box[1] - crop[1]) * sy, box[2] * sx, box[3] * sy), QColor(235, 40, 40, 90))
    painter.end()
    return QPixmap.fromImage(overlay)


class EditView(ReferenceView):
    """ReferenceView for both stages. Stage 1: the canvas, dimmed outside the yellow box (or the lasso); a drag in a mark
    tool draws a new one, a drag inside the box moves it. Stage 3: the kept edit, the canvas before it (hold Space), the
    red area; a mark drawn in a mark tool goes to the viewer."""
    moved = pyqtSignal(object)             # the moved box's rectangle in picture pixels

    def __init__(self):
        super().__init__(QPixmap(1, 1), QPixmap(), QPixmap())
        self.canvas = self.scene().addPixmap(QPixmap()); self.canvas.setVisible(False)
        self.area = self.scene().addPixmap(QPixmap()); self.area.setZValue(1)
        self.dim = QGraphicsPathItem(); self.dim.setPen(QPen(Qt.PenStyle.NoPen)); self.dim.setBrush(QColor(*DIM_COLOR)); self.dim.setZValue(2)
        self.scene().addItem(self.dim)
        pen = QPen(QColor(BOX_COLOR)); pen.setWidth(2); pen.setCosmetic(True); pen.setStyle(Qt.PenStyle.DashLine)
        self.mark_item.setPen(pen)
        self.region = False; self.shape = []; self.moving = None

    def show_region(self, pixmap, shape):
        """Stage 1: this canvas picture, dimmed outside `shape` (picture-pixel points, or none)."""
        self.region = True; self.reference.setPixmap(pixmap); self.scene().setSceneRect(QRectF(pixmap.rect()))
        self.canvas.setVisible(False); self.area.setPixmap(QPixmap()); self.mark_item.setBrush(QBrush(Qt.BrushStyle.NoBrush))
        self.set_shape(shape); self.set_zoom(None)

    def show_preview(self, before, after, overlay):
        """Stage 3: the edit (scaled to the crop's picture), the canvas before it, and the red area."""
        self.region = False; self.shape = []; self.moving = None
        self.reference.setPixmap(after.scaled(before.size(), Qt.AspectRatioMode.IgnoreAspectRatio, Qt.TransformationMode.SmoothTransformation) if not after.isNull() else before)
        self.scene().setSceneRect(QRectF(before.rect()))
        self.canvas.setPixmap(before); self.area.setPixmap(overlay); self.dim.setPath(QPainterPath())
        self.mark_item.setPath(QPainterPath()); self.mark_item.setBrush(QColor(255, 214, 10, 40)); self.set_zoom(None)

    def set_shape(self, points):
        self.shape = list(points or []); self.draw_mark(self.shape)

    def draw_mark(self, points):
        super().draw_mark(points)
        if self.region:
            full = QPainterPath(); full.addRect(QRectF(self.reference.pixmap().rect()))
            self.dim.setPath(full.subtracted(self.mark_item.path()) if points else full)

    def inside_box(self, point):
        return len(self.shape) == 4 and QRectF(QPointF(*self.shape[0]), QPointF(*self.shape[2])).contains(QPointF(*point))

    def mousePressEvent(self, event):
        if self.region and self.tool == 'box' and event.button() == Qt.MouseButton.LeftButton and self.inside_box(self.scene_point(event)):
            self.moving = (self.scene_point(event), list(self.shape)); return
        super().mousePressEvent(event)

    def mouseMoveEvent(self, event):
        if self.moving is not None:
            (x0, y0), origin = self.moving; x, y = self.scene_point(event)
            dx, dy = x - x0, y - y0
            width, height = self.picture_size()
            dx = max(-min(p[0] for p in origin), min(width - max(p[0] for p in origin), dx))
            dy = max(-min(p[1] for p in origin), min(height - max(p[1] for p in origin), dy))
            self.set_shape([(px + dx, py + dy) for px, py in origin]); return
        super().mouseMoveEvent(event)

    def mouseReleaseEvent(self, event):
        if self.moving is not None:
            self.moving = None; self.moved.emit(list(self.shape)); return
        super().mouseReleaseEvent(event)


class AssetEditViewer(QWidget):
    """The asset edit window. `send(command)` sends one JSON-line command to the companion. Stage 1 (set_region_stage):
    the canvas dimmed outside the yellow box, the pictures as chips, [Generate preview] and [Cancel]. Stage 3
    (set_preview_stage): Before / After, the red area (Auto diff mask or Whole rough box), Mark, Describe edits with Try
    again, and [Paint it] / [Use as the new goal] / [Adjust region] / [Discard]. Closing the window discards the edit."""

    def __init__(self, edit_id, send, parent=None):
        super().__init__(parent, Qt.WindowType.Window)
        self.setObjectName('assetEditViewer'); self.setWindowTitle('Edit with pictures')
        self.edit_id, self.send = edit_id, send
        self.stage = None; self.finished = False; self.busy = False
        self.canvas_size = None; self.box = None; self.crop = None; self.assets = []; self.selected = []; self.max_assets = MAX_ASSETS
        self.mask_mode = 'auto_diff'; self.mark = None; self.has_goal = False; self.instruction = ''; self.before_held = False
        self.sx = self.sy = 1.0; self.chips = {}
        self.view = EditView()
        self.view.zoomed.connect(self.show_zoom); self.view.marked.connect(self.shape_drawn); self.view.moved.connect(self.shape_drawn)

        tools = QHBoxLayout()
        self.zoom_box = QComboBox(); self.zoom_box.setAccessibleName('Zoom')
        for label, _value in ZOOMS: self.zoom_box.addItem(label)
        self.zoom_box.activated.connect(lambda index: self.view.set_zoom(ZOOMS[index][1]))
        self.zoom_label = QLabel(); self.zoom_label.setObjectName('muted'); self.zoom_label.setMinimumWidth(44)
        self.tool_group = QButtonGroup(self); self.tool_buttons = {}
        for tool, label, tip in (('move', 'Move', 'Drag to move around the picture'), ('box', 'Box', 'Drag a box; drag inside it to move it'),
                                 ('draw', 'Freehand', 'Draw around the part')):
            button = QPushButton(label); button.setCheckable(True); button.setToolTip(tip)
            button.clicked.connect(lambda _checked=False, chosen=tool: self.view.set_tool(chosen))
            self.tool_group.addButton(button); self.tool_buttons[tool] = button; tools.addWidget(button)
        self.tool_buttons['move'].setChecked(True)
        self.clear = QPushButton('Clear mark'); self.clear.setEnabled(False); self.clear.clicked.connect(self.clear_shape); tools.addWidget(self.clear)
        tools.addStretch(1)
        self.mask_buttons = {}
        for mode, label in MASK_MODES:
            button = QPushButton(label); button.setCheckable(True); button.setObjectName('maskMode-' + mode)
            button.setToolTip('The part that is painted: ' + ('where the edit differs from the canvas' if mode == 'auto_diff' else 'everything inside the box'))
            button.clicked.connect(lambda _checked=False, chosen=mode: self.choose_mask(chosen))
            self.mask_buttons[mode] = button; tools.addWidget(button)
        self.show_found = QCheckBox('Show area'); self.show_found.setChecked(True); self.show_found.toggled.connect(lambda on: self.view.show_area(on))
        self.before = QPushButton('Before / after'); self.before.setCheckable(True); self.before.setToolTip('Show your canvas as it was (or hold Space)')
        self.before.toggled.connect(lambda on: self.view.show_before(on))
        for widget in (self.show_found, self.before, self.zoom_label, self.zoom_box): tools.addWidget(widget)

        self.chip_row = QHBoxLayout(); self.chip_row.setSpacing(6)
        self.chip_label = QLabel('Pictures:'); self.chip_label.setObjectName('muted')
        self.status = QLabel(); self.status.setWordWrap(True); self.status.setObjectName('muted')

        self.auto_note = QLabel(); self.auto_note.setObjectName('muted'); self.auto_note.hide()      # Auto-approve's countdown

        edits = QHBoxLayout()
        self.describe = QLineEdit(); self.describe.setPlaceholderText('Describe edits'); self.describe.setAccessibleName('Describe edits')
        self.describe.returnPressed.connect(self.describe_entered)
        self.try_again = QPushButton('Try again'); self.try_again.clicked.connect(self.send_try_again)
        edits.addWidget(self.describe, 1); edits.addWidget(self.try_again)

        answers = QHBoxLayout()
        self.generate = QPushButton('Generate preview'); self.generate.clicked.connect(self.send_generate)
        self.cancel = QPushButton('Cancel'); self.cancel.clicked.connect(self.send_discard)
        self.paint = QPushButton('Paint it'); self.paint.clicked.connect(lambda: self.send_paint(False))
        self.goal_button = QPushButton('Use as the new goal'); self.goal_button.clicked.connect(lambda: self.send_paint(True))
        self.adjust = QPushButton('Adjust region'); self.adjust.clicked.connect(self.send_adjust)
        self.discard = QPushButton('Discard'); self.discard.clicked.connect(self.send_discard)
        self.stage_buttons = {'region': [self.generate, self.cancel], 'preview': [self.paint, self.goal_button, self.adjust, self.discard]}
        for button in self.stage_buttons['region'] + self.stage_buttons['preview']: answers.addWidget(button)

        layout = QVBoxLayout(self)
        layout.addLayout(tools); layout.addLayout(self.chip_row); layout.addWidget(self.view, 1); layout.addWidget(self.status)
        layout.addLayout(edits); layout.addWidget(self.auto_note); layout.addLayout(answers)
        self.resize(1100, 860)

    # ----- the stages --------------------------------------------------------------------------------------------------
    def set_region_stage(self, canvas_pixmap, initial_box, assets, selected_asset_ids, instruction, canvas_size=None, max_assets=MAX_ASSETS,
                         message='', error=''):
        """Stage 1: the canvas, dimmed outside the box (None opens ready to drag, Generate off until there is one), the
        pictures as chips, the instruction."""
        self.stage = 'region'; self.busy = False; self.mark = None; self.crop = None
        self.canvas_size = tuple(int(v) for v in canvas_size) if canvas_size else (canvas_pixmap.width(), canvas_pixmap.height())
        self.sx = canvas_pixmap.width() / max(1, self.canvas_size[0]); self.sy = canvas_pixmap.height() / max(1, self.canvas_size[1])
        self.max_assets = int(max_assets or MAX_ASSETS); self.instruction = instruction or ''
        self.describe.setText(self.instruction)
        self.set_assets(assets, selected_asset_ids)
        self.box = normalize_box(initial_box, self.canvas_size)
        self.view.show_region(canvas_pixmap, self.box_points(self.box))
        self.view.set_tool('box'); self.tool_buttons['box'].setChecked(True)
        self.apply_stage(error or message, bool(error))

    def set_preview_stage(self, before_pixmap, after_pixmap, diff_mask_pixmap, box_mask_pixmap, has_goal, drift_warning, crop=None,
                          mask_mode='auto_diff', box=None, canvas_size=None, assets=None, selected_asset_ids=None, max_assets=None, message=''):
        """Stage 3: the edit against the canvas it came from, the red area for the mask mode, and the answers."""
        self.stage = 'preview'; self.busy = False; self.has_goal = bool(has_goal)
        self.crop = list(crop) if crop else None
        if canvas_size: self.canvas_size = tuple(int(v) for v in canvas_size)
        if box is not None: self.box = normalize_box(box, self.canvas_size) if self.canvas_size else None
        self.mask_mode = mask_mode if mask_mode in dict(MASK_MODES) else 'auto_diff'
        if max_assets: self.max_assets = int(max_assets)
        if assets is not None: self.set_assets(assets, selected_asset_ids if selected_asset_ids is not None else self.selected)
        if self.crop and not before_pixmap.isNull():
            self.sx, self.sy = before_pixmap.width() / max(1, self.crop[2]), before_pixmap.height() / max(1, self.crop[3])
        overlay = diff_mask_pixmap if self.mask_mode == 'auto_diff' else box_mask_pixmap
        self.view.show_preview(before_pixmap, after_pixmap, overlay if overlay is not None else QPixmap())
        self.view.set_tool('move'); self.tool_buttons['move'].setChecked(True)
        self.view.show_area(self.show_found.isChecked()); self.before.setChecked(False)
        self.mark = None; self.clear.setEnabled(False)
        self.apply_stage(' '.join(t for t in (drift_warning, message) if t), bool(drift_warning))

    def apply_stage(self, note, alarming=False):
        region = self.stage == 'region'
        for button in self.stage_buttons['region']: button.setVisible(region)
        for button in self.stage_buttons['preview']: button.setVisible(not region)
        self.goal_button.setVisible(not region and self.has_goal)
        for button in self.mask_buttons.values(): button.setVisible(not region)
        for mode, button in self.mask_buttons.items(): button.setChecked(mode == self.mask_mode)
        for widget in (self.before, self.show_found, self.try_again): widget.setVisible(not region)
        self.tool_buttons['box'].setText('Box' if region else 'Mark box'); self.tool_buttons['draw'].setText('Freehand' if region else 'Mark freehand')
        self.describe.setPlaceholderText('What goes in the box? (optional)' if region else 'Describe edits')
        self.clear.setText('Clear box' if region else 'Clear mark'); self.clear.setEnabled(region and self.box is not None)
        self.set_busy(False)
        self.show_note(note, alarming)
        self.view.set_zoom(None)

    def set_busy(self, busy):
        self.busy = busy
        for button in self.stage_buttons['region'] + self.stage_buttons['preview'] + [self.try_again, self.describe, *self.mask_buttons.values(), *self.chips.values()]:
            button.setEnabled(not busy)
        if not busy:
            self.generate.setEnabled(self.stage != 'region' or self.box is not None)
            self.cancel.setEnabled(True)

    def show_note(self, text, alarming=False):
        self.status.setText(text or '')
        self.status.setStyleSheet('color: #E5534B;' if alarming and text else '')

    def show_error(self, text):
        """A failed step: the reason in the status line, the buttons live again."""
        self.set_busy(False); self.show_note(text, True)

    # ----- pictures ----------------------------------------------------------------------------------------------------
    def set_assets(self, assets, selected):
        self.assets = [a for a in (assets or []) if a.get('id')]
        known = {a['id'] for a in self.assets}
        self.selected = [i for i in (selected or []) if i in known][:self.max_assets]
        while self.chip_row.count():
            item = self.chip_row.takeAt(0)
            if item.widget() and item.widget() is not self.chip_label: item.widget().deleteLater()
        self.chips = {}
        self.chip_label.setParent(None); self.chip_row.addWidget(self.chip_label)
        for asset in self.assets:
            chip = QPushButton(asset.get('name') or asset['id']); chip.setCheckable(True); chip.setChecked(asset['id'] in self.selected)
            chip.setObjectName('assetChip'); chip.setToolTip(asset.get('path') or asset['id'])
            icon = QPixmap(asset.get('path') or '')
            if not icon.isNull(): chip.setIcon(QIcon(icon)); chip.setIconSize(icon.size().scaled(28, 28, Qt.AspectRatioMode.KeepAspectRatio))
            chip.clicked.connect(lambda _checked=False, chosen=asset['id']: self.toggle_chip(chosen))
            self.chips[asset['id']] = chip; self.chip_row.addWidget(chip)
        self.chip_row.addStretch(1)
        self.chip_label.setVisible(bool(self.assets))

    def toggle_chip(self, asset_id):
        self.selected, changed = toggle_asset(self.selected, asset_id, self.max_assets)
        self.chips[asset_id].setChecked(asset_id in self.selected)
        if not changed: self.show_note('At most %d pictures at a time: take one off first.' % self.max_assets, True)

    # ----- the box and the mark ----------------------------------------------------------------------------------------
    def box_points(self, box):
        if not box: return []
        x, y, w, h = scene_box(box, self.sx, self.sy)
        return box_points(x, y, x + w, y + h)

    def shape_drawn(self, points):
        """A box or an outline finished on the picture (None: a click that drew nothing)."""
        if self.stage == 'region':
            box = box_from_points(points, self.sx, self.sy, self.canvas_size) if points else None
            if box is None:                                # a click or a speck: the box stays as it was
                self.view.set_shape(self.box_points(self.box))
                if points: self.show_note('That is too small: drag a box.')
                return
            self.box = box; self.generate.setEnabled(not self.busy); self.clear.setEnabled(True)
            lasso = self.view.tool == 'draw' and len(points) != 4
            self.view.set_shape(self.box_points(box))      # what is shown is what is sent: a rectangle
            self.show_note('Freehand outlines become their box.' if lasso else '')
            return
        self.mark = mark_in_canvas(points, self.crop, self.sx, self.sy, self.canvas_size) if points else None
        self.clear.setEnabled(self.mark is not None)
        if points and self.mark is None:
            self.view.draw_mark([])
            self.show_note('That mark could not be used (too small, or the canvas size is not known yet): mark it again.', True); return
        if self.mark: self.send({'type': 'asset_edit_mask', 'id': self.edit_id, 'mode': self.mask_mode, 'mark': self.mark}); self.show_note('Marked: the area is being redrawn.')
        else: self.view.draw_mark([])

    def clear_shape(self):
        if self.stage == 'region':
            self.box = None; self.view.set_shape([]); self.generate.setEnabled(False); self.clear.setEnabled(False)
            return
        had = self.mark is not None
        self.mark = None; self.view.draw_mark([]); self.clear.setEnabled(False)
        if had: self.send({'type': 'asset_edit_mask', 'id': self.edit_id, 'mode': self.mask_mode})

    def choose_mask(self, mode):
        self.mask_mode = mode
        for key, button in self.mask_buttons.items(): button.setChecked(key == mode)
        command = {'type': 'asset_edit_mask', 'id': self.edit_id, 'mode': mode}
        if self.mark: command['mark'] = self.mark
        self.send(command)

    # ----- the answers -------------------------------------------------------------------------------------------------
    def describe_entered(self):
        if self.stage == 'region': self.send_generate()
        else: self.send_try_again()

    def send_generate(self):
        if self.stage != 'region' or self.box is None or self.busy: return
        command = {'type': 'asset_edit_generate', 'id': self.edit_id, 'box': list(self.box), 'asset_ids': list(self.selected)}
        words = self.describe.text().strip()
        if words and words != self.instruction: command['instruction'] = words
        self.set_busy(True); self.show_note('Making the preview…'); self.send(command)

    def send_try_again(self):
        words = self.describe.text().strip()
        if self.stage != 'preview' or not words or self.busy: return
        self.set_busy(True); self.show_note('Trying again…')
        self.send({'type': 'asset_edit_generate', 'id': self.edit_id, 'instruction': words, 'retry': True, 'asset_ids': list(self.selected)})
        self.describe.clear()

    def send_paint(self, as_new_goal):
        if self.stage != 'preview' or self.busy: return
        command = {'type': 'asset_edit_paint', 'id': self.edit_id, 'mask_mode': self.mask_mode, 'as_new_goal': bool(as_new_goal)}
        if self.mark: command['mark'] = self.mark
        self.set_busy(True); self.show_note('Painting…'); self.send(command)

    def send_adjust(self):
        if self.stage == 'preview' and not self.busy:
            self.set_busy(True); self.send({'type': 'asset_edit_adjust_region', 'id': self.edit_id})

    def send_discard(self):
        if self.finished: return
        self.finished = True; self.send({'type': 'asset_edit_discard', 'id': self.edit_id}); self.close()

    def close_for_companion(self):
        """The companion closed the edit: no answer goes back."""
        self.finished = True; self.close()

    def closeEvent(self, event):
        if self.finished: super().closeEvent(event); return
        if self.busy:
            self.show_note('Wait for this to finish, or press Stop in the chat.', True); event.ignore(); return
        self.finished = True; self.send({'type': 'asset_edit_discard', 'id': self.edit_id}); super().closeEvent(event)

    def show_zoom(self, value):
        self.zoom_label.setText(f'{round(value * 100)}%')

    def keyPressEvent(self, event):
        if event.key() == Qt.Key.Key_Space and not event.isAutoRepeat() and not self.describe.hasFocus() and self.stage == 'preview':
            self.before_held = True; self.view.show_before(True); return
        super().keyPressEvent(event)

    def keyReleaseEvent(self, event):
        if event.key() == Qt.Key.Key_Space and not event.isAutoRepeat() and self.before_held:
            self.before_held = False; self.view.show_before(self.before.isChecked()); return
        super().keyReleaseEvent(event)


CanvasReferenceViewer = AssetEditViewer
