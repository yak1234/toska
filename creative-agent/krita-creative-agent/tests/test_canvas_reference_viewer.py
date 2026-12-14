"""Run: uv run -q --with pyqt5 python -m unittest tests.test_canvas_reference_viewer (and --with pyqt6). The asset edit viewer's
geometry (plain Python) and its two stages driven offscreen (unified-asset-painting task 9): Stage 1 normalizes and updates
its box, the picture chips toggle up to four, and Stage 3 sends the mask mode (auto_diff / whole_box) as asset_edit_mask.
No dialog opens; nothing is written to disk."""
import os
from pathlib import Path
import sys
import types
import unittest
os.environ.setdefault('QT_QPA_PLATFORM', 'offscreen')

PLUGIN = Path(__file__).resolve().parents[2] / 'krita-mcp/krita-plugin/kritamcp'
package = types.ModuleType('viewer_geometry_test'); package.__path__ = [str(PLUGIN)]; sys.modules['viewer_geometry_test'] = package
try:
    from viewer_geometry_test.qt_compat import QApplication, QColor, QPixmap, QPointF, Qt
except ImportError:                    # the plain-Python suite has no Qt: this runs under uv run --with pyqt5 / pyqt6
    raise unittest.SkipTest('PyQt is not installed')
from viewer_geometry_test import canvas_reference_viewer as v
app = QApplication.instance() or QApplication([])


def picture(width, height, color=(90, 110, 160)):
    pixmap = QPixmap(width, height); pixmap.fill(QColor(*color)); return pixmap


class Geometry(unittest.TestCase):
    def test_a_box_is_whole_canvas_pixels_inside_the_canvas(self):
        self.assertEqual(v.normalize_box([10.4, 20.6, 100.2, 50], (6000, 4500)), [10, 20, 101, 51])
        self.assertEqual(v.normalize_box([-50, -50, 100, 100], (6000, 4500)), [0, 0, 50, 50], 'clamped to the canvas')
        self.assertEqual(v.normalize_box([5900, 4400, 500, 500], (6000, 4500)), [5900, 4400, 100, 100])
        for bad in (None, [], [1, 2, 3], [10, 10, 0, 5], [7000, 10, 50, 50], 'x'):
            self.assertIsNone(v.normalize_box(bad, (6000, 4500)))

    def test_points_on_a_smaller_picture_become_canvas_pixels(self):
        # The canvas picture is 600 x 450 for a 6000 x 4500 canvas: every picture pixel is 10 canvas pixels.
        self.assertEqual(v.box_from_points([(10, 20), (110, 20), (110, 70), (10, 70)], 0.1, 0.1, (6000, 4500)), [100, 200, 1000, 500])
        self.assertEqual(v.box_from_points([(0, 0), (700, 600)], 0.1, 0.1, (6000, 4500)), [0, 0, 6000, 4500], 'beyond the picture is clamped')
        self.assertIsNone(v.box_from_points([(5, 5), (5, 5)], 0.1, 0.1, (6000, 4500)), 'a click is no box')
        self.assertEqual(v.scene_box([100, 200, 1000, 500], 0.1, 0.1), [10, 20, 100, 50])

    def test_a_moved_box_stays_whole_inside_the_canvas(self):
        self.assertEqual(v.moved_box([100, 100, 200, 100], 50, -20, (1000, 500)), [150, 80, 200, 100])
        self.assertEqual(v.moved_box([100, 100, 200, 100], 9000, 9000, (1000, 500)), [800, 400, 200, 100])
        self.assertEqual(v.moved_box([100, 100, 200, 100], -9000, -9000, (1000, 500)), [0, 0, 200, 100])

    def test_at_most_four_pictures_can_be_chosen(self):
        chosen = []
        for name in 'abcd':
            chosen, changed = v.toggle_asset(chosen, name); self.assertTrue(changed)
        self.assertEqual(chosen, list('abcd'))
        self.assertEqual(v.toggle_asset(chosen, 'e'), (list('abcd'), False), 'a fifth is refused')
        self.assertEqual(v.toggle_asset(chosen, 'b'), (list('acd'), True), 'one comes off')
        self.assertEqual(v.toggle_asset(list('acd'), 'e'), (list('acde'), True))

    def test_a_mark_on_the_preview_is_a_polygon_in_canvas_0_1(self):
        # The crop starts at (1000, 500) in a 4000 x 2000 canvas, 800 x 400 canvas pixels, shown at half size.
        mark = v.mark_in_canvas([(0, 0), (400, 0), (400, 200), (0, 200)], [1000, 500, 800, 400], 0.5, 0.5, (4000, 2000))
        self.assertEqual(mark, [[0.25, 0.25], [0.45, 0.25], [0.45, 0.45], [0.25, 0.45]])
        self.assertIsNone(v.mark_in_canvas([(0, 0), (4, 4)], [1000, 500, 800, 400], 0.5, 0.5, (4000, 2000)))
        self.assertIsNone(v.mark_in_canvas([(0, 0), (4, 0), (4, 4)], None, 0.5, 0.5, (4000, 2000)), 'no crop known')


class Stages(unittest.TestCase):
    def setUp(self):
        self.sent = []
        self.viewer = v.AssetEditViewer('e1', self.sent.append)
        self.assets = [{'id': 'a%d' % i, 'name': 'Asset %d' % i, 'path': '', 'attached': i < 2} for i in range(6)]

    def tearDown(self):
        self.viewer.finished = True; self.viewer.close(); self.viewer.deleteLater(); app.processEvents()

    def region(self, box=None, selected=('a0',)):
        # A 600 x 450 picture of a 6000 x 4500 canvas.
        self.viewer.set_region_stage(picture(600, 450), box, self.assets, list(selected), 'a gate', canvas_size=(6000, 4500))
        self.viewer.show(); app.processEvents()

    def test_stage_1_opens_ready_to_drag_with_generate_off_until_a_box_exists(self):
        self.region(None)
        self.assertEqual(self.viewer.stage, 'region'); self.assertFalse(self.viewer.generate.isEnabled()); self.assertTrue(self.viewer.cancel.isEnabled())
        self.assertEqual(self.viewer.view.tool, 'box', 'ready to drag')
        self.viewer.view.marked.emit([(10, 20), (110, 20), (110, 70), (10, 70)])
        self.assertEqual(self.viewer.box, [100, 200, 1000, 500]); self.assertTrue(self.viewer.generate.isEnabled())
        self.viewer.view.marked.emit([(300, 300), (300, 300), (300, 300), (300, 300)])
        self.assertEqual(self.viewer.box, [100, 200, 1000, 500], 'a click keeps the box')

    def test_a_freehand_lasso_shows_and_sends_its_box(self):
        self.region(None); self.viewer.view.set_tool('draw')
        self.viewer.view.marked.emit([(10, 20), (60, 10), (110, 40), (80, 70), (20, 60)])
        self.assertEqual(self.viewer.box, [100, 100, 1000, 600]); self.assertIn('become their box', self.viewer.status.text())
        dim = self.viewer.view.dim.path()
        self.assertFalse(dim.contains(QPointF(12, 65)), 'inside the box but outside the lasso: clear, as the whole box is sent')
        self.assertTrue(dim.contains(QPointF(5, 5)), 'outside the box: dimmed'); self.assertEqual(len(self.viewer.view.shape), 4)

    def test_a_mark_that_cannot_be_placed_says_so(self):
        self.preview(); self.viewer.canvas_size = None
        self.viewer.view.marked.emit([(0, 0), (200, 0), (200, 100), (0, 100)])
        self.assertIsNone(self.viewer.mark); self.assertEqual(self.sent, []); self.assertIn('could not be used', self.viewer.status.text())

    def test_stage_1_takes_the_initial_box_and_dims_the_outside(self):
        self.region([600, 300, 1200, 900])
        self.assertEqual(self.viewer.box, [600, 300, 1200, 900]); self.assertTrue(self.viewer.generate.isEnabled())
        dim = self.viewer.view.dim
        self.assertEqual(dim.brush().color().alpha(), 145)
        self.assertTrue(dim.path().contains(QPointF(5, 5)), 'dimmed outside'); self.assertFalse(dim.path().contains(QPointF(90, 50)), 'clear inside the box')
        pen = self.viewer.view.mark_item.pen()
        self.assertEqual(pen.color().name().upper(), '#FFD60A'); self.assertEqual(pen.width(), 2); self.assertTrue(pen.isCosmetic())
        self.assertEqual(pen.style(), Qt.PenStyle.DashLine)

    def test_generate_sends_the_box_and_the_chosen_pictures_then_waits(self):
        self.region([600, 300, 1200, 900], selected=['a0'])
        self.viewer.chips['a2'].click(); self.viewer.chips['a0'].click()
        self.viewer.generate.click()
        self.assertEqual(self.sent, [{'type': 'asset_edit_generate', 'id': 'e1', 'box': [600, 300, 1200, 900], 'asset_ids': ['a2']}])
        self.assertFalse(self.viewer.generate.isEnabled(), 'busy until the preview or an error arrives')
        self.viewer.show_error('The picture model refused.')
        self.assertTrue(self.viewer.generate.isEnabled()); self.assertIn('refused', self.viewer.status.text())

    def test_the_chips_stop_at_four(self):
        self.region([0, 0, 100, 100], selected=[])
        for i in range(4): self.viewer.chips['a%d' % i].click()
        self.viewer.chips['a4'].click()
        self.assertEqual(self.viewer.selected, ['a0', 'a1', 'a2', 'a3']); self.assertFalse(self.viewer.chips['a4'].isChecked())
        self.assertIn('At most 4', self.viewer.status.text())
        self.viewer.chips['a1'].click(); self.viewer.chips['a4'].click()
        self.assertEqual(self.viewer.selected, ['a0', 'a2', 'a3', 'a4'])

    def test_cancel_discards_and_a_closed_window_discards_once(self):
        self.region(None); self.viewer.cancel.click()
        self.assertEqual(self.sent, [{'type': 'asset_edit_discard', 'id': 'e1'}]); self.assertFalse(self.viewer.isVisible())
        self.sent.clear(); self.viewer.close(); self.assertEqual(self.sent, [])

    def preview(self, mode='auto_diff', has_goal=True, drift=None):
        before, after = picture(400, 200), picture(400, 200, (200, 120, 60))
        crop = [1000, 500, 800, 400]
        self.viewer.set_preview_stage(before, after, v.mask_overlay_pixmap('', None, crop, before.size()),
                                      v.box_overlay_pixmap([1100, 550, 400, 200], crop, before.size()), has_goal, drift, crop=crop,
                                      mask_mode=mode, box=[1100, 550, 400, 200], canvas_size=(4000, 2000))
        app.processEvents()

    def test_stage_1_flips_in_place_to_stage_3_and_the_mask_toggle_sends_the_mode(self):
        self.region([600, 300, 1200, 900]); self.preview()
        self.assertEqual(self.viewer.stage, 'preview'); self.assertTrue(self.viewer.paint.isVisible()); self.assertFalse(self.viewer.generate.isVisible())
        self.assertTrue(self.viewer.goal_button.isVisible()); self.assertTrue(self.viewer.mask_buttons['auto_diff'].isChecked())
        self.viewer.mask_buttons['whole_box'].click()
        self.assertEqual(self.sent, [{'type': 'asset_edit_mask', 'id': 'e1', 'mode': 'whole_box'}])
        self.viewer.paint.click()
        self.assertEqual(self.sent[-1], {'type': 'asset_edit_paint', 'id': 'e1', 'mask_mode': 'whole_box', 'as_new_goal': False})

    def test_no_goal_hides_use_as_the_new_goal_and_a_drift_warning_shows(self):
        self.preview(has_goal=False, drift='The edge changed.')
        self.assertFalse(self.viewer.goal_button.isVisible()); self.assertIn('The edge changed.', self.viewer.status.text())

    def test_a_mark_goes_with_the_mask_command_and_with_paint(self):
        self.preview()
        self.viewer.view.marked.emit([(0, 0), (200, 0), (200, 100), (0, 100)])
        mark = [[0.25, 0.25], [0.35, 0.25], [0.35, 0.35], [0.25, 0.35]]
        self.assertEqual(self.sent[-1], {'type': 'asset_edit_mask', 'id': 'e1', 'mode': 'auto_diff', 'mark': mark})
        self.viewer.goal_button.click()
        self.assertEqual(self.sent[-1], {'type': 'asset_edit_paint', 'id': 'e1', 'mask_mode': 'auto_diff', 'mark': mark, 'as_new_goal': True})

    def test_describe_edits_tries_again_and_adjust_and_discard_send_their_commands(self):
        self.preview()
        self.viewer.describe.setText('  rust on the hinges '); self.viewer.try_again.click()
        self.assertEqual(self.sent[-1], {'type': 'asset_edit_generate', 'id': 'e1', 'instruction': 'rust on the hinges', 'retry': True, 'asset_ids': []})
        self.viewer.show_error('failed'); self.viewer.adjust.click()
        self.assertEqual(self.sent[-1], {'type': 'asset_edit_adjust_region', 'id': 'e1'})
        self.viewer.show_error('failed'); self.viewer.discard.click()
        self.assertEqual(self.sent[-1], {'type': 'asset_edit_discard', 'id': 'e1'})


if __name__ == '__main__':
    unittest.main()
