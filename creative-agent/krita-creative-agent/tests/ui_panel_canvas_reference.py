"""Run: uv run -q --with pyqt5 python tests/ui_panel_canvas_reference.py (and --with pyqt6). A UI script like
ui_panel_auto_approve: it stubs krita for the whole process. The canvas reference card (canvas-reference.ts; the artist,
2026-10-25: "not make the edits but make a reference generation of what the edit would look like"): the canvas and the
reference side by side in one picture, the card's notes (the change's share, a warning when it changed a lot, where the
canvas was sent) always visible, and Use as the target / Use as the new goal / Try again / Discard, each sending the card's answer once. It is
never answered by Auto-approve, even set to Immediately. The clock is faked; the picture is written to a temporary
folder that is removed. No dialog opens and no profile is touched (Qt's test mode for standard paths)."""
import json
import os
from pathlib import Path
import shutil
import sys
import tempfile
import types
import unittest
os.environ.setdefault('QT_QPA_PLATFORM', 'offscreen')
os.environ['KRITA_CREATIVE_NO_AUTOSTART'] = '1'
import importlib
import importlib.util

PLUGIN = Path(__file__).resolve().parents[2] / 'krita-mcp/krita-plugin/kritamcp'
package = types.ModuleType('panel_reference_test'); package.__path__ = [str(PLUGIN)]; sys.modules['panel_reference_test'] = package
from panel_reference_test.qt_compat import QApplication, QDockWidget, QStandardPaths, QPushButton, QLabel, QImage, QColor, QObject
from panel_reference_test import auto_approve
from panel_reference_test import canvas_reference_viewer as viewer_module
from panel_reference_test.qt_compat import QtCore, QPoint, Qt
QTest = importlib.import_module(QtCore.__name__.split('.')[0] + '.QtTest').QTest
QStandardPaths.setTestModeEnabled(True)


class Instance:
    activeDocument = staticmethod(lambda: None)
    documents = staticmethod(lambda: [])
    addDockWidgetFactory = staticmethod(lambda factory: None)


stub = types.ModuleType('krita'); stub.DockWidget = QDockWidget
stub.DockWidgetFactory = object; stub.DockWidgetFactoryBase = types.SimpleNamespace(DockRight=2)
stub.Krita = types.SimpleNamespace(instance=lambda: Instance)
stub.Selection = object
sys.modules['krita'] = stub
spec = importlib.util.spec_from_file_location('panel_reference_test.creative_docker', PLUGIN / 'creative_docker.py')
module = importlib.util.module_from_spec(spec); spec.loader.exec_module(module)
app = QApplication.instance() or QApplication([])
QProcess = module.QProcess

FIELD = {'key': 'auto_approve', 'label': 'Auto-approve', 'accessible': 'Auto-approve', 'tooltip': 't', 'note': '', 'control': 'combo',
         'options': [{'value': 'off', 'label': 'Off'}, {'value': 0, 'label': 'Immediately'}, {'value': 10, 'label': '10 s'},
                     {'value': 30, 'label': '30 s'}, {'value': 60, 'label': '60 s'}]}
OPTIONS = ['Use as the target', 'Use as the new goal', 'Try again', 'Discard']
ACTIONS = ['use', 'goal', 'retry', 'discard']
MESSAGE = ('A reference of “add more ghosts”: the canvas (left) and the reference (right). The change covers 18% of the canvas, '
           'outlined in red. Nothing is painted until you use it.\n\nYour canvas was sent to ChatGPT (your Codex sign-in) to make this picture.')


class Rules(unittest.TestCase):
    def test_the_canvas_reference_is_never_offered(self):
        class Owner(QObject):
            def show_auto_status(self, text): pass
            def auto_answered(self, card): pass
        owner = Owner(); auto = auto_approve.AutoApprove(owner, clock=lambda: 0.0); auto.set_delay(0)
        self.assertIn('canvas_reference', auto_approve.NEVER)
        self.assertFalse(auto.offer('ref:r1', 'canvas_reference', 'use', 'Using', 'x', lambda panel: None))
        self.assertFalse(auto.counting())


class ViewerGeometry(unittest.TestCase):
    """The viewer's mark (canvas_reference_viewer.py): plain Python, no Qt."""
    def test_a_box_is_four_corners_whichever_way_it_is_dragged(self):
        self.assertEqual(viewer_module.box_points(30, 40, 10, 5), [(10, 5), (30, 5), (30, 40), (10, 40)])

    def test_a_mark_is_in_0_1_canvas_coordinates_clamped_or_none_when_it_encloses_nothing(self):
        self.assertEqual(viewer_module.normalized([(0, 0), (200, 0), (200, 100), (0, 100)], 400, 200), [[0, 0], [0.5, 0], [0.5, 0.5], [0, 0.5]])
        self.assertEqual(viewer_module.normalized([(-5, 0), (500, 0), (500, 300)], 400, 200), [[0, 0], [1, 0], [1, 1]], 'clamped to the picture')
        self.assertIsNone(viewer_module.normalized([(10, 10), (20, 20), (30, 30)], 400, 200), 'a line encloses nothing')
        self.assertIsNone(viewer_module.normalized([(10, 10), (20, 20)], 400, 200))

    def test_freehand_keeps_points_a_step_apart(self):
        points = [(x * 0.5, 0) for x in range(41)]
        self.assertEqual(viewer_module.simplified(points, 5), [(0, 0), (5.0, 0), (10.0, 0), (15.0, 0), (20.0, 0)])


class PanelCanvasReference(unittest.TestCase):
    def setUp(self):
        self.folder = tempfile.mkdtemp(prefix='ui-canvas-reference-')
        self.picture = os.path.join(self.folder, 'compare.png')
        image = QImage(408, 150, QImage.Format.Format_RGB32); image.fill(QColor(90, 110, 160)); image.save(self.picture)
        # The viewer's pictures: the reference (400 x 300), the canvas view it was made from, the found area (a mask).
        self.paths = {name: os.path.join(self.folder, name + '.png') for name in ('reference', 'canvas', 'mask')}
        for name, size, color in (('reference', (400, 300), QColor(200, 120, 60)), ('canvas', (200, 150), QColor(60, 90, 200)), ('mask', (100, 75), QColor(0, 0, 0))):
            picture = QImage(*size, QImage.Format.Format_RGB32); picture.fill(color); picture.save(self.paths[name])
        self.commands = []; self.now = [1000.0]
        self.panel = module.CreativeAgentDocker(); self.panel.resize(320, 900); self.panel.show()
        self.panel.process = types.SimpleNamespace(state=lambda: QProcess.ProcessState.Running,
                                                   write=lambda data: self.commands.append(json.loads(data)))
        self.panel.auto_approve.clock = lambda: self.now[0]
        self.panel.handle_event({'type': 'ready', 'models': [{'provider': 'openrouter', 'id': 'm', 'name': 'M', 'configured': True}],
                                 'bridge': {}, 'build': {'version': '1', 'build_id': 'b'}})
        self.panel.handle_event({'type': 'settings_schema', 'fields': [FIELD]})
        self.panel.handle_event({'type': 'execution_settings', 'settings': {'auto_approve': 0, 'reasoning': 'auto'}})   # Immediately
        self.commands.clear()

    def tearDown(self):
        self.panel.process = None; self.panel.close(); self.panel.deleteLater()
        for _ in range(4): app.processEvents()
        module.QCoreApplication.sendPostedEvents(None, module.QEvent.Type.DeferredDelete)
        shutil.rmtree(self.folder, ignore_errors=True)

    def card(self, **extra):
        event = dict({'type': 'canvas_reference', 'id': 'r1', 'title': 'Canvas reference', 'message': MESSAGE, 'image_path': self.picture,
                      'options': OPTIONS, 'actions': ACTIONS, 'share': 0.18, 'wide': False, 'auto_approve': False}, **extra)
        self.panel.handle_event(event); app.processEvents()
        return [b for b in self.panel.canvas_reference_controls]

    def wait(self, seconds):
        self.now[0] += seconds; self.panel.auto_approve.tick(); app.processEvents()

    def texts(self):
        return [label.text() for label in self.panel.findChildren(QLabel) if label.isVisible()]

    def test_the_card_shows_both_pictures_its_notes_and_its_answers(self):
        buttons = self.card()
        self.assertEqual([b.text() for b in buttons], OPTIONS)
        pictures = [l for l in self.panel.findChildren(QLabel) if l.objectName() == 'questionImage' and l.isVisible()]
        self.assertTrue(pictures and not pictures[-1].pixmap().isNull(), 'the side-by-side picture')
        shown = '\n'.join(self.texts())
        self.assertIn('18% of the canvas', self.panel.transcript.toPlainText())
        self.assertIn('Your canvas was sent to ChatGPT', shown, 'the upload notice is always visible, not folded away')

    def test_auto_approve_never_answers_it(self):
        self.card()
        self.wait(0); self.wait(120)
        self.assertEqual([c for c in self.commands if c['type'] in ('canvas_reference', 'auto_approved')], [])
        self.assertFalse([t for t in self.texts() if t.startswith('Auto-approve:')])

    def test_each_answer_is_sent_once(self):
        for action, index in (('use', 0), ('goal', 1), ('retry', 2), ('discard', 3)):
            self.commands.clear()
            buttons = self.card(id='r-' + action)
            buttons[index].click(); app.processEvents()
            self.assertEqual([c for c in self.commands if c['type'] == 'canvas_reference'], [{'type': 'canvas_reference', 'id': 'r-' + action, 'action': action}])
            self.assertTrue(all(not b.isEnabled() for b in buttons), 'answered once')

    def test_a_wide_change_is_warned_about(self):
        self.card(message=MESSAGE.split('\n\n')[0] + '\n\nThe model changed a lot (72% of the canvas): try a narrower instruction, or name an area (… in the sky).', wide=True)
        self.assertTrue(any('changed a lot' in t for t in self.texts()))

    def viewer_card(self):
        buttons = self.card(reference_path=self.paths['reference'], canvas_path=self.paths['canvas'], mask_path=self.paths['mask'], mask_size=[100, 75])
        picture = [l for l in self.panel.findChildren(QLabel) if l.objectName() == 'questionImage' and l.isVisible()][-1]
        QTest.mouseClick(picture, Qt.MouseButton.LeftButton); app.processEvents()
        viewer = self.panel.reference_viewer
        self.assertTrue(viewer.isVisible() and viewer.isWindow(), 'clicking the picture opens its own window')
        return buttons, viewer

    def test_the_viewer_zooms_pans_and_shows_the_canvas_before(self):
        _buttons, viewer = self.viewer_card()
        self.assertEqual([b.text() for b in viewer.answer_buttons], OPTIONS, "the card's answers")
        viewer.view.set_zoom(1.0); self.assertAlmostEqual(viewer.view.zoom(), 1.0); self.assertEqual(viewer.zoom_label.text(), '100%')
        viewer.zoom_box.activated.emit(3); self.assertAlmostEqual(viewer.view.zoom(), 2.0, msg='the 200% item')
        QTest.mouseClick(viewer.view.viewport(), Qt.MouseButton.LeftButton)            # a click in Move marks nothing
        self.assertIsNone(viewer.mark)
        viewer.view.wheelEvent(types.SimpleNamespace(angleDelta=lambda: QPoint(0, 240)))
        self.assertAlmostEqual(viewer.view.zoom(), 2.0 * viewer_module.WHEEL_STEP ** 2, places=3)
        self.assertFalse(viewer.view.canvas.isVisible())
        QTest.keyPress(viewer, Qt.Key.Key_Space); self.assertTrue(viewer.view.canvas.isVisible(), 'hold Space: the canvas as it was')
        QTest.keyRelease(viewer, Qt.Key.Key_Space); self.assertFalse(viewer.view.canvas.isVisible())
        viewer.before.click(); self.assertTrue(viewer.view.canvas.isVisible(), 'or the toggle')
        self.assertTrue(viewer.view.area.isVisible()); viewer.show_found.click(); self.assertFalse(viewer.view.area.isVisible())
        self.assertEqual(self.commands, [], 'looking sends nothing')

    def test_a_marked_box_goes_with_use_and_closes_the_card(self):
        buttons, viewer = self.viewer_card()
        viewer.view.set_zoom(1.0); viewer.view.centerOn(200, 150); app.processEvents()
        viewer.tool_buttons['box'].click()
        start = viewer.view.mapFromScene(100, 75); end = viewer.view.mapFromScene(300, 225)
        QTest.mousePress(viewer.view.viewport(), Qt.MouseButton.LeftButton, Qt.KeyboardModifier.NoModifier, start)
        QTest.mouseMove(viewer.view.viewport(), end)
        QTest.mouseRelease(viewer.view.viewport(), Qt.MouseButton.LeftButton, Qt.KeyboardModifier.NoModifier, end)
        self.assertEqual(len(viewer.mark), 4)
        for (x, y), (ex, ey) in zip(viewer.mark, [(0.25, 0.25), (0.75, 0.25), (0.75, 0.75), (0.25, 0.75)]):
            self.assertAlmostEqual(x, ex, delta=0.01); self.assertAlmostEqual(y, ey, delta=0.01)
        self.assertTrue(viewer.clear.isEnabled())
        viewer.answer_buttons[0].click(); app.processEvents()
        sent = [c for c in self.commands if c['type'] == 'canvas_reference']
        self.assertEqual(len(sent), 1); self.assertEqual(sent[0]['action'], 'use'); self.assertEqual(sent[0]['area'], viewer.mark)
        self.assertFalse(viewer.isVisible(), 'the window closes')
        self.assertTrue(all(not b.isEnabled() for b in buttons), "the card's buttons close too")
        self.panel.open_reference_viewer({}, None, buttons)
        self.assertIn('already answered', self.panel.status.text())

    def test_a_card_closed_by_the_companion_says_how_and_its_picture_points_to_the_newer_one(self):
        # The artist, 2026-10-31: a typed edit replaced the card, its buttons stayed live, and clicking its picture said only
        # "already answered". The companion now closes it whatever answered it, and the card says how.
        buttons = self.card(id='old', reference_path=self.paths['reference'], canvas_path=self.paths['canvas'])
        self.assertTrue(all(b.isEnabled() for b in buttons))
        self.panel.handle_event({'type': 'canvas_reference_closed', 'id': 'old', 'state': 'replaced'}); app.processEvents()
        self.assertTrue(all(not b.isEnabled() for b in buttons), 'a typed edit closes the card too')
        self.assertIn('Replaced by your edit: the newer reference is below.', self.texts())
        newer = self.card(id='new')
        picture = [l for l in self.panel.findChildren(QLabel) if l.objectName() == 'questionImage' and l.isVisible()][0]
        QTest.mouseClick(picture, Qt.MouseButton.LeftButton); app.processEvents()
        self.assertEqual(self.panel.status.text(), 'This reference was replaced by your edit: answer the newest one below.')
        self.assertIsNone(getattr(self.panel, 'reference_viewer', None), 'no viewer for a closed card')
        self.panel.handle_event({'type': 'canvas_reference_closed', 'id': 'old', 'state': 'used'}); app.processEvents()
        self.assertEqual(self.texts().count('Replaced by your edit: the newer reference is below.'), 1, 'closed once')
        self.assertTrue(all(b.isEnabled() for b in newer), 'the newer card waits')
        self.panel.handle_event({'type': 'canvas_reference_closed', 'id': 'new', 'state': 'used'}); app.processEvents()
        self.assertIn('Used: a move paints toward this reference.', self.texts())

    def test_an_open_viewer_closes_with_its_card(self):
        _buttons, viewer = self.viewer_card()
        self.panel.handle_event({'type': 'canvas_reference_closed', 'id': 'r1', 'state': 'discarded'}); app.processEvents()
        self.assertFalse(viewer.isVisible())
        self.assertEqual([c for c in self.commands if c['type'] == 'canvas_reference'], [], 'closing it sends nothing')

    def test_describe_edits_sends_try_again_with_the_words_and_clear_drops_the_mark(self):
        _buttons, viewer = self.viewer_card()
        viewer.set_mark([(0, 0), (200, 0), (200, 150)]); self.assertIsNotNone(viewer.mark)
        viewer.clear.click(); self.assertIsNone(viewer.mark)
        viewer.describe.setText('  make the general older  '); QTest.keyClick(viewer.describe, Qt.Key.Key_Return); app.processEvents()
        self.assertEqual([c for c in self.commands if c['type'] == 'canvas_reference'],
                         [{'type': 'canvas_reference', 'id': 'r1', 'action': 'retry', 'text': 'make the general older'}])

    def test_no_change_offers_only_try_again_and_discard(self):
        buttons = self.card(options=['Try again', 'Discard'], actions=['retry', 'discard'])
        self.assertEqual([b.text() for b in buttons], ['Try again', 'Discard'])
        buttons[0].click()
        self.assertEqual(self.commands[-1], {'type': 'canvas_reference', 'id': 'r1', 'action': 'retry'})


class PanelAssetEdit(unittest.TestCase):
    """The asset edit's panel side (unified-asset-painting task 9): the Enable AI images card, the region viewer (Stage 1), the
    preview (Stage 3) and the commands each sends. The companion's events are those of studio-asset-edit.ts."""
    setUp = PanelCanvasReference.setUp
    tearDown = PanelCanvasReference.tearDown

    def pictures(self):
        for name, size, color in (('canvas', (600, 450), QColor(60, 90, 200)), ('before', (400, 200), QColor(60, 90, 200)),
                                  ('after', (400, 200), QColor(200, 120, 60)), ('mask', (400, 200), QColor(255, 255, 255)), ('asset', (40, 40), QColor(10, 200, 10))):
            picture = QImage(*size, QImage.Format.Format_RGB32); picture.fill(color); path = os.path.join(self.folder, 'edit-' + name + '.png'); picture.save(path)
            setattr(self, name + '_path', path)

    def region_event(self, **extra):
        self.pictures()
        assets = [{'id': 'asset-%d' % i, 'name': 'Gate %d' % i, 'path': self.asset_path, 'attached': i == 0} for i in range(5)]
        return dict({'type': 'asset_edit_region', 'id': 'e1', 'entry': 'chat', 'part': 'the gate', 'instruction': 'a rusty gate', 'box': None, 'box_source': None,
                     'canvas': {'width': 6000, 'height': 4500}, 'canvas_path': self.canvas_path, 'assets': assets, 'selectedAssetIds': ['asset-0'],
                     'max_assets': 4, 'message': 'Drag a box around where the gate goes, then Generate preview.'}, **extra)

    def preview_event(self, **extra):
        return dict({'type': 'asset_edit_preview', 'id': 'e1', 'entry': 'chat', 'part': 'the gate', 'instruction': 'a rusty gate', 'box': [1100, 550, 400, 200],
                     'crop': [1000, 500, 800, 400], 'before_path': self.before_path, 'after_path': self.after_path, 'mask_path': self.mask_path,
                     'mask_bounds': [1000, 500, 800, 400], 'mask_mode': 'auto_diff', 'mask_share': 0.4, 'drift_warning': None, 'has_goal': True,
                     'assets': self.region_event()['assets'], 'selectedAssetIds': ['asset-0'], 'max_assets': 4}, **extra)

    def sent(self, kind):
        return [c for c in self.commands if c['type'] == kind]

    def auto_on(self):
        self.now = [0.0]; self.panel.auto_approve.clock = lambda: self.now[0]; self.panel.auto_approve.set_delay(0)   # Immediately

    def advance(self, seconds):
        self.now[0] += seconds; self.panel.auto_approve.tick(); app.processEvents()

    def test_the_allowance_card_enables_with_one_click_and_not_now_only_closes(self):
        options = ['Enable AI images for this chat', 'Not now']
        event = {'type': 'asset_edit_allowance', 'id': 'e1', 'part': 'the gate', 'message': 'AI images are off for this chat.', 'entry': 'chat',
                 'title': options[0], 'action': 'enable_ai_images', 'options': options, 'auto': False}
        self.panel.handle_event(event); app.processEvents()
        buttons = self.panel.asset_edit_cards['e1']
        self.assertEqual([b.text() for b in buttons], options)
        buttons[0].click(); app.processEvents()
        self.assertEqual(self.sent('enable_ai_images'), [{'type': 'enable_ai_images', 'id': 'e1'}]); self.assertTrue(all(not b.isEnabled() for b in buttons))
        self.commands.clear(); self.panel.handle_event(dict(event, id='e2')); later = self.panel.asset_edit_cards['e2']
        later[1].click(); app.processEvents()
        self.assertEqual(self.commands, [{'type': 'asset_edit_discard', 'id': 'e2'}], 'Not now releases the edit'); self.assertTrue(all(not b.isEnabled() for b in later))

    def test_the_region_stage_opens_ready_to_drag_and_generate_sends_the_box_and_the_pictures(self):
        self.panel.handle_event(self.region_event()); app.processEvents()
        viewer = self.panel.asset_edit_viewer
        self.assertTrue(viewer.isVisible() and viewer.isWindow(), 'its own window')
        self.assertEqual(viewer.stage, 'region'); self.assertFalse(viewer.generate.isEnabled(), 'no box yet')
        self.assertIn('Drag a box', self.panel.status.text())
        self.assertEqual(sorted(viewer.chips), ['asset-%d' % i for i in range(5)]); self.assertTrue(viewer.chips['asset-0'].isChecked())
        viewer.view.set_zoom(1.0); viewer.view.centerOn(300, 225); app.processEvents()
        start, end = viewer.view.mapFromScene(100, 75), viewer.view.mapFromScene(300, 225)      # a drag with the real mouse
        QTest.mousePress(viewer.view.viewport(), Qt.MouseButton.LeftButton, Qt.KeyboardModifier.NoModifier, start)
        QTest.mouseMove(viewer.view.viewport(), end)
        QTest.mouseRelease(viewer.view.viewport(), Qt.MouseButton.LeftButton, Qt.KeyboardModifier.NoModifier, end)
        self.assertTrue(viewer.generate.isEnabled())
        for got, want in zip(viewer.box, [1000, 750, 2000, 1500]): self.assertAlmostEqual(got, want, delta=40)
        self.assertEqual(viewer.view.dim.brush().color().alpha(), 145)
        viewer.chips['asset-1'].click(); viewer.chips['asset-2'].click(); viewer.chips['asset-3'].click(); viewer.chips['asset-4'].click()
        self.assertEqual(len(viewer.selected), 4, 'at most four')
        viewer.generate.click(); app.processEvents()
        sent = self.sent('asset_edit_generate')
        self.assertEqual(len(sent), 1); self.assertEqual(sent[0]['id'], 'e1'); self.assertEqual(sent[0]['asset_ids'], ['asset-0', 'asset-1', 'asset-2', 'asset-3'])
        self.assertEqual(sent[0]['box'], list(viewer.box)); self.assertNotIn('instruction', sent[0], 'the instruction is unchanged')
        viewer.close_for_companion()

    def test_a_box_from_the_companion_is_shown_and_cancel_discards(self):
        self.panel.handle_event(self.region_event(box=[600, 450, 1200, 900], box_source='selection', error='The preview failed: the model refused.')); app.processEvents()
        viewer = self.panel.asset_edit_viewer
        self.assertEqual(viewer.box, [600, 450, 1200, 900]); self.assertTrue(viewer.generate.isEnabled())
        self.assertIn('model refused', viewer.status.text()); self.assertIn('model refused', self.panel.status.text(), 'in the status, not a popup')
        viewer.cancel.click(); app.processEvents()
        self.assertEqual(self.sent('asset_edit_discard'), [{'type': 'asset_edit_discard', 'id': 'e1'}]); self.assertFalse(viewer.isVisible())

    def test_the_preview_flips_the_window_to_stage_3_and_the_mask_toggle_and_paint_send_their_commands(self):
        self.panel.handle_event(self.region_event(box=[1100, 550, 400, 200])); app.processEvents()
        viewer = self.panel.asset_edit_viewer
        self.panel.handle_event(self.preview_event(drift_warning='The edge may have drifted.')); app.processEvents()
        self.assertIs(self.panel.asset_edit_viewer, viewer, 'the same window'); self.assertEqual(viewer.stage, 'preview')
        self.assertTrue(viewer.paint.isVisible() and viewer.goal_button.isVisible() and viewer.adjust.isVisible() and viewer.discard.isVisible())
        self.assertFalse(viewer.view.area.pixmap().isNull(), 'the red area from the mask file')
        self.assertIn('may have drifted', viewer.status.text()); self.assertIn('may have drifted', self.panel.status.text())
        self.commands.clear()
        viewer.mask_buttons['whole_box'].click(); app.processEvents()
        self.assertEqual(self.commands, [{'type': 'asset_edit_mask', 'id': 'e1', 'mode': 'whole_box'}])
        self.panel.handle_event(self.preview_event(mask_mode='whole_box')); app.processEvents()      # the companion's answer
        self.assertTrue(viewer.mask_buttons['whole_box'].isChecked()); self.assertFalse(viewer.mask_buttons['auto_diff'].isChecked())
        viewer.paint.click(); app.processEvents()
        self.assertEqual(self.sent('asset_edit_paint'), [{'type': 'asset_edit_paint', 'id': 'e1', 'mask_mode': 'whole_box', 'as_new_goal': False}])
        self.panel.handle_event({'type': 'asset_edit_closed', 'id': 'e1', 'reason': 'painted', 'message': 'Painted the gate.'}); app.processEvents()
        self.assertFalse(viewer.isVisible()); self.assertIsNone(self.panel.asset_edit_viewer); self.assertEqual(self.panel.status.text(), 'Painted the gate.')
        self.assertEqual(self.sent('asset_edit_discard'), [], 'a close from the companion is no discard')

    def test_use_as_the_new_goal_only_with_a_goal_and_adjust_and_discard_and_try_again(self):
        self.panel.handle_event(self.region_event(box=[1100, 550, 400, 200])); self.panel.handle_event(self.preview_event(has_goal=False)); app.processEvents()
        viewer = self.panel.asset_edit_viewer
        self.assertFalse(viewer.goal_button.isVisible())
        self.panel.handle_event(self.preview_event()); app.processEvents(); self.commands.clear()
        viewer.goal_button.click(); self.assertEqual(self.commands[-1], {'type': 'asset_edit_paint', 'id': 'e1', 'mask_mode': 'auto_diff', 'as_new_goal': True})
        self.panel.handle_event({'type': 'asset_edit_failed', 'id': 'e1', 'message': 'Painting stopped.'}); app.processEvents()
        self.assertIn('Painting stopped.', viewer.status.text()); self.assertTrue(viewer.paint.isEnabled(), 'live again after a failure')
        viewer.describe.setText('add moss'); QTest.keyClick(viewer.describe, Qt.Key.Key_Return); app.processEvents()
        self.assertEqual(self.commands[-1], {'type': 'asset_edit_generate', 'id': 'e1', 'instruction': 'add moss', 'retry': True, 'asset_ids': ['asset-0']})
        self.panel.handle_event(self.preview_event()); app.processEvents()
        viewer.adjust.click(); self.assertEqual(self.commands[-1], {'type': 'asset_edit_adjust_region', 'id': 'e1'})
        self.panel.handle_event(self.region_event(box=[1100, 550, 400, 200])); app.processEvents()
        self.assertIs(self.panel.asset_edit_viewer, viewer); self.assertEqual(viewer.stage, 'region', 'back to Stage 1 in the same window')
        viewer.close(); app.processEvents()
        self.assertEqual(self.commands[-1], {'type': 'asset_edit_discard', 'id': 'e1'}, 'closing the window discards the edit')

    def test_mark_goes_in_0_1_canvas_coordinates_with_the_command(self):
        self.panel.handle_event(self.region_event(box=[1100, 550, 400, 200])); self.panel.handle_event(self.preview_event()); app.processEvents()
        viewer = self.panel.asset_edit_viewer; viewer.view.set_zoom(1.0); viewer.view.centerOn(200, 100); app.processEvents(); self.commands.clear()
        viewer.tool_buttons['box'].click()
        start, end = viewer.view.mapFromScene(100, 50), viewer.view.mapFromScene(300, 150)
        QTest.mousePress(viewer.view.viewport(), Qt.MouseButton.LeftButton, Qt.KeyboardModifier.NoModifier, start)
        QTest.mouseMove(viewer.view.viewport(), end)
        QTest.mouseRelease(viewer.view.viewport(), Qt.MouseButton.LeftButton, Qt.KeyboardModifier.NoModifier, end)
        sent = self.sent('asset_edit_mask'); self.assertEqual(len(sent), 1)
        for (x, y), (ex, ey) in zip(sent[0]['mark'], [(0.2, 0.1333), (0.2667, 0.1333), (0.2667, 0.1778), (0.2, 0.1778)]):
            self.assertAlmostEqual(x, ex, delta=0.01); self.assertAlmostEqual(y, ey, delta=0.01)
        viewer.close_for_companion()

    def test_events_for_an_edit_the_panel_does_not_hold_are_ignored(self):
        self.pictures(); self.panel.handle_event(self.preview_event()); self.panel.handle_event({'type': 'asset_edit_failed', 'id': 'zzz', 'message': 'x'})
        self.panel.handle_event({'type': 'asset_edit_closed', 'id': 'zzz', 'reason': 'discarded'}); app.processEvents()
        self.assertIsNone(self.panel.asset_edit_viewer); self.assertNotEqual(self.panel.status.text(), 'x')
        self.panel.handle_event(self.region_event(id='e9')); viewer = self.panel.asset_edit_viewer
        self.panel.handle_event(self.preview_event()); self.panel.handle_event({'type': 'asset_edit_closed', 'id': 'e1', 'reason': 'discarded'}); app.processEvents()
        self.assertIs(self.panel.asset_edit_viewer, viewer); self.assertEqual(viewer.stage, 'region', 'another edit\'s events change nothing')
        viewer.close_for_companion()

    def test_auto_approve_paints_a_clean_preview_after_time_to_look(self):
        self.auto_on()
        self.panel.handle_event(self.region_event()); self.panel.handle_event(self.preview_event()); app.processEvents()
        viewer = self.panel.asset_edit_viewer
        self.assertIn('Painting in', viewer.auto_note.text()); self.advance(5); self.assertEqual(self.sent('asset_edit_paint'), [], 'even Immediately leaves time to look')
        self.advance(6)
        self.assertEqual(len(self.sent('asset_edit_paint')), 1); self.assertFalse(self.sent('asset_edit_paint')[0].get('as_new_goal'))
        self.assertEqual([c['kind'] for c in self.sent('auto_approved')], ['asset_edit'])
        viewer.close_for_companion()

    def test_auto_approve_leaves_a_preview_with_a_warning_or_one_the_artist_touched(self):
        self.auto_on()
        self.panel.handle_event(self.region_event()); self.panel.handle_event(self.preview_event(drift_warning='The figure is cut off.')); self.advance(60)
        self.assertEqual(self.sent('asset_edit_paint'), [])
        self.panel.handle_event(self.preview_event(after_path=self.before_path)); self.advance(1)
        viewer = self.panel.asset_edit_viewer; viewer.choose_mask('whole_box'); self.advance(60)
        self.assertEqual(self.sent('asset_edit_paint'), [], 'the artist is working in the viewer')
        self.panel.handle_event(self.preview_event(after_path=self.before_path, mask_mode='whole_box')); self.advance(60)
        self.assertEqual(self.sent('asset_edit_paint'), [], 'the same picture is not offered again')
        viewer.close_for_companion()

    def test_a_missing_canvas_picture_still_opens_a_draggable_sheet(self):
        self.panel.handle_event(self.region_event(canvas_path=None)); app.processEvents()
        viewer = self.panel.asset_edit_viewer
        self.assertEqual(viewer.stage, 'region'); self.assertFalse(viewer.view.reference.pixmap().isNull())
        viewer.close_for_companion()


if __name__ == '__main__':
    unittest.main()
