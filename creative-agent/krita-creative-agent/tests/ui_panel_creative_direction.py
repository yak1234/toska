"""Run: uv run -q --with pyqt5 python tests/ui_panel_creative_direction.py (and --with pyqt6).

The panel's Creative direction section (creative_direction_panel.py, openspec creative-direction D14) on its own: it shows
what the companion publishes (presets, nine sliders with their band, the summary, overrides and locks), sends slider
moves as one change at the revision it showed, sends preset, Reset, Save preset and Remove commands, offers Turn on for
a chat from before the feature, and never overwrites a slider the artist is still moving. No dialog opens; nothing is
written to disk."""
import os
from pathlib import Path
import sys
import types
import unittest
os.environ.setdefault('QT_QPA_PLATFORM', 'offscreen')

PLUGIN = Path(__file__).resolve().parents[2] / 'krita-mcp/krita-plugin/kritamcp'
package = types.ModuleType('panel_direction_test'); package.__path__ = [str(PLUGIN)]; sys.modules['panel_direction_test'] = package
from panel_direction_test.qt_compat import QApplication, QT6  # noqa: E402
from panel_direction_test.creative_direction_panel import CreativeDirectionSection, band_label  # noqa: E402

app = QApplication.instance() or QApplication(sys.argv)
ASPECTS = [{'id': a, 'label': l} for a, l in [('composition', 'Composition'), ('pose', 'Pose and gesture'), ('identity', 'Subject identity'),
           ('silhouette', 'Silhouette and form'), ('environment', 'Environment'), ('palette', 'Palette'), ('lighting', 'Lighting'),
           ('brushwork', 'Brushwork'), ('detail', 'Details')]]
SPIN = {'composition': 85, 'pose': 85, 'identity': 85, 'silhouette': 80, 'environment': 65, 'palette': 65, 'lighting': 60, 'brushwork': 40, 'detail': 55}
PRESETS = [{'id': 'faithful', 'name': 'Faithful reconstruction', 'builtin': True}, {'id': 'faithful_spin', 'name': 'Faithful with a spin', 'builtin': True},
           {'id': 'creative_studio', 'name': 'Creative studio', 'builtin': True}, {'id': 'custom-night', 'name': 'Night arrivals', 'builtin': False}]


def view(revision=1, values=None, custom=False, preset='faithful_spin', constraints=(), overrides=()):
    return {'direction': {'revision': revision, 'preset': preset, 'values': dict(values or SPIN), 'constraints': list(constraints), 'overrides': list(overrides)},
            'presets': PRESETS, 'aspects': ASPECTS, 'summary': 'Preserve the composition; adapt the palette.', 'custom': custom}


class Section(unittest.TestCase):
    def setUp(self):
        self.sent = []; self.name = 'Night arrivals'
        self.section = CreativeDirectionSection(self.sent.append, lambda: self.name)
        self.section.toggle.setChecked(True)

    def tearDown(self):
        self.section.deleteLater(); app.processEvents()

    def test_bands_follow_the_brief(self):
        self.assertEqual([band_label(v) for v in (0, 25, 26, 50, 51, 75, 76, 95, 96, 100)],
                         ['Reinvent', 'Reinvent', 'Freely reinterpret', 'Freely reinterpret', 'Adapt', 'Adapt', 'Closely preserve', 'Closely preserve', 'Strict', 'Strict'])

    def test_shows_the_published_direction(self):
        self.section.present(view())
        self.assertTrue(self.section.isVisibleTo(self.section.parentWidget() or self.section))
        self.assertEqual(len(self.section.sliders), 9)
        self.assertEqual(self.section.sliders['brushwork']['slider'].value(), 40)
        self.assertEqual(self.section.sliders['brushwork']['value'].text(), '40 · Freely reinterpret')
        self.assertEqual(self.section.preset.currentText(), 'Faithful with a spin')
        self.assertEqual(self.section.preset_name.text(), 'Faithful with a spin')
        self.assertEqual(self.section.summary.text(), 'Preserve the composition; adapt the palette.')
        self.assertEqual(self.sent, [], 'showing sends nothing')

    def test_slider_moves_are_one_change_at_the_shown_revision(self):
        self.section.present(view(revision=3))
        self.section.sliders['palette']['slider'].setValue(20); self.section.sliders['detail']['slider'].setValue(30)
        self.section.flush()
        self.assertEqual(self.sent, [{'type': 'creative_direction', 'action': 'values', 'base': 3, 'values': {'palette': 20, 'detail': 30}}])
        self.assertEqual(self.section.sliders['palette']['value'].text(), '20 · Reinvent')
        self.section.sliders['lighting']['slider'].setValue(10); self.section.flush()
        self.assertEqual(self.sent[-1]['base'], 4, 'a second change follows before the publish')

    def test_a_publish_does_not_overwrite_a_value_still_being_sent(self):
        self.section.present(view(revision=1))
        self.section.sliders['palette']['slider'].setValue(10)
        self.section.present(view(revision=1))
        self.assertEqual(self.section.sliders['palette']['slider'].value(), 10)
        self.section.flush(); self.section.present(view(revision=2, values=dict(SPIN, palette=10), custom=True))
        self.assertEqual(self.section.preset.currentText(), 'Custom (Faithful with a spin, edited)')
        self.assertEqual(self.section.preset_name.text(), 'Faithful with a spin, edited')

    def test_preset_reset_save_and_remove(self):
        self.section.present(view(revision=5, constraints=[{'id': 'c1', 'kind': 'pose', 'description': 'Her pose', 'note': 'Checked by the decision model', 'target': {'id': 'p', 'name': 'Protagonist'}}],
                                  overrides=[{'id': 'o1', 'target': {'id': 'crowd', 'name': 'The crowd'}, 'values': {'brushwork': 5}}]))
        index = self.section.preset.findData('creative_studio'); self.section.choose_preset(index)
        self.assertEqual(self.sent[-1], {'type': 'creative_direction', 'action': 'preset', 'base': 5, 'preset': 'creative_studio'})
        self.section.present(view(revision=6))
        self.section.reset_button.click(); self.assertEqual(self.sent[-1]['action'], 'reset')
        self.section.present(view(revision=7))
        self.section.save_button.click(); self.assertEqual(self.sent[-1], {'type': 'creative_direction', 'action': 'save_preset', 'base': 7, 'name': 'Night arrivals'})
        self.name = None; count = len(self.sent); self.section.save_button.click(); self.assertEqual(len(self.sent), count, 'a cancelled name sends nothing')
        self.section.present(view(revision=8, constraints=[{'id': 'c1', 'kind': 'pose', 'description': 'Her pose', 'note': 'n', 'target': {'id': 'p'}}],
                                  overrides=[{'id': 'o1', 'target': {'id': 'crowd', 'name': 'The crowd'}, 'values': {'brushwork': 5}}]))
        texts = [row.findChildren(type(self.section.summary))[0].text() for row in self.section.item_rows]
        self.assertEqual(texts, ['Locked pose · Her pose', 'The crowd · brushwork reinvent'])
        buttons = [row.findChildren(type(self.section.reset_button))[0] for row in self.section.item_rows]
        buttons[0].click(); self.assertEqual(self.sent[-1], {'type': 'creative_direction', 'action': 'remove_constraint', 'base': 8, 'id': 'c1'})
        buttons[1].click(); self.assertEqual(self.sent[-1]['action'], 'remove_override'); self.assertEqual(self.sent[-1]['id'], 'o1')

    def test_an_older_chat_offers_turn_on_and_no_chat_hides(self):
        self.section.present({'direction': None, 'presets': PRESETS, 'aspects': ASPECTS})
        self.assertFalse(self.section.controls.isVisibleTo(self.section)); self.assertTrue(self.section.legacy.isVisibleTo(self.section))
        self.assertEqual(self.section.preset_name.text(), 'Off')
        self.section.enable_button.click(); self.assertEqual(self.sent[-1], {'type': 'creative_direction', 'action': 'enable'})
        self.section.present(None); self.assertTrue(self.section.isHidden())


if __name__ == '__main__':
    print('binding:', 'PyQt6' if QT6 else 'PyQt5')
    unittest.main()
