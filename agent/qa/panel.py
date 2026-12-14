# SPDX-License-Identifier: GPL-3.0-or-later
"""Exercise the actual Qt panel in a temporary Qt window with the test host."""
import sys
from pathlib import Path
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / 'creative-agent/krita-creative-agent/tests'))
import ui_panel_tabs as host
from PyQt6.QtTest import QTest
from PyQt6.QtCore import Qt


class PanelInteraction(host.Tabs):
    def test_question(self):
        panel = self.panel
        sent = []
        panel.send = sent.append
        panel.busy = False
        panel.study_active = True
        panel.accepted_model = {'provider': 'test', 'id': 'qa'}
        tabs = panel.tabs
        bar = tabs.tabBar()
        original = tabs.currentIndex()
        for page in [panel.layers_page, panel.brushes_page, tabs.widget(original)]:
            index = tabs.indexOf(page)
            self.assertGreaterEqual(index, 0)
            QTest.mouseClick(bar, Qt.MouseButton.LeftButton, pos=bar.tabRect(index).center())
            host.settle()
            self.assertTrue(page.isVisible())
        card = dict(type='question', id='qa-plan', question='Plan this step?',
                    options=['Plan it step by step', 'Just do it'])
        panel.handle_event(card)
        panel.handle_event(card)
        host.settle()
        self.assertEqual(len(panel.findChildren(host.QPushButton, 'questionChoice')), 3)
        button = panel.question_controls[1]
        self.assertTrue(button.isVisible() and button.isEnabled())
        self.assertTrue(panel.grab().save(str(output / 'question.png')))
        QTest.mouseClick(button, Qt.MouseButton.LeftButton)
        host.settle()
        self.assertFalse(any(b.isEnabled() for b in panel.question_controls))
        self.assertEqual([c.get('text') for c in sent if c['type'] == 'prompt'], ['Just do it'])
        self.assertIsNone(host.app.activeModalWidget())


if __name__ == '__main__':
    output = Path(sys.argv.pop(1))
    result = unittest.TextTestRunner(verbosity=2).run(PanelInteraction('test_question'))
    sys.exit(not result.wasSuccessful())
