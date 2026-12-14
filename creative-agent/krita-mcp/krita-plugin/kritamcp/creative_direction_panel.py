"""The panel's Creative direction section (openspec creative-direction, design D14).

How closely the painting follows its references, aspect by aspect: a preset chooser, nine sliders with the band each
value falls in, a one-sentence summary, Save preset and Reset, and the overrides and locks the artist kept from the chat
(each removable). A chat from before this feature has no direction: the section says so and offers Turn on.

The section only shows what the companion publishes (the goal event's `creative_direction`, creative-direction-host.ts)
and sends commands back with the revision it showed; a stale revision is refused there and the next publish reloads it.
Every widget is made here through qt_compat, so the plugin runs under PyQt5 and PyQt6.
"""
from .qt_compat import (Qt, QTimer, QFrame, QWidget, QVBoxLayout, QHBoxLayout, QGridLayout, QLabel, QPushButton,
                        QToolButton, QComboBox, QSlider, QSizePolicy)

BAND_RANGES = ((25, 'Reinvent'), (50, 'Freely reinterpret'), (75, 'Adapt'), (95, 'Closely preserve'), (100, 'Strict'))


def band_label(value):
    """The brief's ranges: 0–25, 26–50, 51–75, 76–95, 96–100 (creative-direction.ts `band`)."""
    for top, label in BAND_RANGES:
        if int(value) <= top:
            return label
    return 'Strict'


class CreativeDirectionSection(QFrame):
    """`send(command)`: the panel's companion channel. `ask_name()`: a preset name from the artist, or None (a dialog
    in the panel, a fake in tests)."""
    LEGACY = 'This chat started before creative direction, so it follows its references as it always has.'
    SEND_DELAY_MS = 350          # one command for a burst of keyboard steps or a drag's last position

    def __init__(self, send, ask_name):
        super().__init__(); self.setObjectName('creativeDirectionSection')
        self.setSizePolicy(QSizePolicy.Policy.Preferred, QSizePolicy.Policy.Fixed)
        self.send = send; self.ask_name = ask_name; self.view = None; self.revision = None; self.sliders = {}
        self.pending_values = {}; self.showing = False; self.item_rows = []
        self.timer = QTimer(self); self.timer.setSingleShot(True); self.timer.setInterval(self.SEND_DELAY_MS); self.timer.timeout.connect(self.flush)
        layout = QVBoxLayout(self); layout.setContentsMargins(0, 0, 0, 0); layout.setSpacing(2)
        header = QHBoxLayout(); header.setSpacing(6)
        self.toggle = QToolButton(); self.toggle.setObjectName('creativeDirectionToggle'); self.toggle.setText('Creative direction')
        self.toggle.setCheckable(True); self.toggle.setAccessibleName('Show or hide the creative direction')
        self.toggle.setToolButtonStyle(Qt.ToolButtonStyle.ToolButtonTextBesideIcon); self.toggle.setArrowType(Qt.ArrowType.RightArrow)
        self.toggle.toggled.connect(self.expand); header.addWidget(self.toggle)
        self.preset_name = QLabel(''); self.preset_name.setObjectName('muted'); self.preset_name.setTextFormat(Qt.TextFormat.PlainText)
        header.addWidget(self.preset_name, 1); layout.addLayout(header)

        self.body = QWidget(); body = QVBoxLayout(self.body); body.setContentsMargins(4, 0, 0, 4); body.setSpacing(4)
        # A chat from before the feature.
        self.legacy = QWidget(); legacy = QHBoxLayout(self.legacy); legacy.setContentsMargins(0, 0, 0, 0)
        self.legacy_text = QLabel(self.LEGACY); self.legacy_text.setWordWrap(True); self.legacy_text.setObjectName('muted'); legacy.addWidget(self.legacy_text, 1)
        self.enable_button = QPushButton('Turn on'); self.enable_button.setToolTip('Use creative direction in this chat from now on, starting with your last preset')
        self.enable_button.clicked.connect(lambda: self.send({'type': 'creative_direction', 'action': 'enable'})); legacy.addWidget(self.enable_button)
        body.addWidget(self.legacy)
        # The controls.
        self.controls = QWidget(); controls = QVBoxLayout(self.controls); controls.setContentsMargins(0, 0, 0, 0); controls.setSpacing(4)
        presets = QHBoxLayout(); presets.setSpacing(6)
        self.preset = QComboBox(); self.preset.setAccessibleName('Creative direction preset'); self.preset.activated.connect(self.choose_preset)
        presets.addWidget(self.preset, 1)
        self.save_button = QPushButton('Save preset…'); self.save_button.setToolTip('Save these values as a preset of your own')
        self.save_button.clicked.connect(self.save_preset); presets.addWidget(self.save_button)
        self.reset_button = QPushButton('Reset'); self.reset_button.setToolTip('Put every slider back to the preset\'s values')
        self.reset_button.clicked.connect(lambda: self.command('reset')); presets.addWidget(self.reset_button)
        controls.addLayout(presets)
        self.grid = QGridLayout(); self.grid.setHorizontalSpacing(6); self.grid.setVerticalSpacing(1); controls.addLayout(self.grid)
        self.summary = QLabel(''); self.summary.setWordWrap(True); self.summary.setObjectName('planSummary'); self.summary.setTextFormat(Qt.TextFormat.PlainText)
        controls.addWidget(self.summary)
        self.items_title = QLabel('Overrides and locks'); self.items_title.setObjectName('muted'); controls.addWidget(self.items_title)
        self.items = QWidget(); self.items_layout = QVBoxLayout(self.items); self.items_layout.setContentsMargins(0, 0, 0, 0); self.items_layout.setSpacing(0)
        controls.addWidget(self.items)
        self.items_hint = QLabel('Ask in the chat to lock or free one part, e.g. "keep the tower exact".'); self.items_hint.setWordWrap(True)
        self.items_hint.setObjectName('muted'); controls.addWidget(self.items_hint)
        body.addWidget(self.controls)
        layout.addWidget(self.body); self.body.hide()

    def expand(self, on):
        self.toggle.setArrowType(Qt.ArrowType.DownArrow if on else Qt.ArrowType.RightArrow); self.body.setVisible(on)

    # What the companion published.
    def present(self, view):
        """Show the goal event's `creative_direction` (None: no chat). Values the artist is still moving are not
        overwritten by an older publish."""
        self.view = view
        if not view:
            self.hide(); return
        self.show()
        direction = view.get('direction')
        self.legacy.setVisible(direction is None); self.controls.setVisible(direction is not None)
        if direction is None:
            self.revision = None; self.preset_name.setText('Off'); return
        self.revision = direction.get('revision')
        if not self.sliders: self.build_sliders(view.get('aspects') or [])
        self.showing = True
        try:
            presets = view.get('presets') or []
            self.preset.clear()
            for preset in presets: self.preset.addItem(preset['name'], preset['id'])
            custom = bool(view.get('custom'))
            name = next((p['name'] for p in presets if p['id'] == direction.get('preset')), 'Custom')
            if custom: self.preset.addItem('Custom (%s, edited)' % name, None)
            self.preset.setCurrentIndex(self.preset.count() - 1 if custom else max(0, self.preset.findData(direction.get('preset'))))
            self.preset_name.setText(('%s, edited' % name) if custom else name)
            values = direction.get('values') or {}
            for aspect, row in self.sliders.items():
                if aspect in self.pending_values or row['slider'].isSliderDown(): continue
                row['slider'].setValue(int(values.get(aspect, row['slider'].value()))); self.show_value(aspect)
            self.summary.setText(view.get('summary') or '')
            self.show_items(direction)
        finally:
            self.showing = False

    def build_sliders(self, aspects):
        for index, aspect in enumerate(aspects):
            label = QLabel(aspect['label']); label.setTextFormat(Qt.TextFormat.PlainText)
            slider = QSlider(Qt.Orientation.Horizontal); slider.setRange(0, 100); slider.setSingleStep(1); slider.setPageStep(5)
            slider.setAccessibleName('%s adherence' % aspect['label'])
            slider.setToolTip('Low: free to reinvent. High: follow the reference closely.')
            value = QLabel(''); value.setObjectName('muted'); value.setMinimumWidth(130); value.setTextFormat(Qt.TextFormat.PlainText)
            slider.valueChanged.connect(lambda _v, a=aspect['id']: self.moved(a))
            slider.sliderReleased.connect(self.flush)
            self.grid.addWidget(label, index, 0); self.grid.addWidget(slider, index, 1); self.grid.addWidget(value, index, 2)
            self.sliders[aspect['id']] = {'slider': slider, 'value': value, 'label': label}

    def show_value(self, aspect):
        row = self.sliders[aspect]; v = row['slider'].value()
        row['value'].setText('%d · %s' % (v, band_label(v)))

    def show_items(self, direction):
        for row in self.item_rows:
            row.hide(); row.deleteLater()
        self.item_rows = []
        entries = [('lock', c) for c in direction.get('constraints') or []] + [('override', o) for o in direction.get('overrides') or []]
        for kind, entry in entries:
            widget = QWidget(); line = QHBoxLayout(widget); line.setContentsMargins(0, 1, 0, 1); line.setSpacing(6)
            target = entry.get('target') or {}
            name = target.get('name') or target.get('id') or ''
            if kind == 'lock':
                text = 'Locked %s · %s' % (entry.get('kind'), entry.get('description'))
                tip = entry.get('note') or ''
            else:
                labels = {a['id']: a['label'] for a in (self.view or {}).get('aspects') or []}
                text = '%s · %s' % (name, ', '.join('%s %s' % (labels.get(a, a).lower(), band_label(v).lower()) for a, v in (entry.get('values') or {}).items()))
                tip = 'Overrides the sliders for %s only.' % name
            label = QLabel(text); label.setTextFormat(Qt.TextFormat.PlainText); label.setToolTip(tip); label.setWordWrap(True)
            label.setSizePolicy(QSizePolicy.Policy.Ignored, QSizePolicy.Policy.Preferred); line.addWidget(label, 1)
            remove = QPushButton('Remove'); remove.setAccessibleName('Remove %s' % text)
            remove.clicked.connect(lambda _c=False, k=kind, i=entry.get('id'): self.command('remove_constraint' if k == 'lock' else 'remove_override', id=i))
            line.addWidget(remove)
            self.items_layout.addWidget(widget); self.item_rows.append(widget)
        self.items_title.setVisible(bool(entries)); self.items.setVisible(bool(entries))

    # What the artist changes.
    def command(self, action, **extra):
        command = {'type': 'creative_direction', 'action': action, 'base': self.revision}
        command.update(extra); self.send(command)
        # The companion moves the revision on by one for each change; counting it here lets a second change follow before
        # the next publish arrives. A wrong guess is refused as stale and the publish that follows reloads the section.
        if self.revision is not None and action != 'save_preset': self.revision += 1

    def moved(self, aspect):
        self.show_value(aspect)
        if self.showing: return
        self.pending_values[aspect] = self.sliders[aspect]['slider'].value()
        if not self.sliders[aspect]['slider'].isSliderDown(): self.timer.start()

    def flush(self):
        """Send the moved values as one change at the revision shown."""
        self.timer.stop()
        if not self.pending_values or self.revision is None: return
        values, self.pending_values = dict(self.pending_values), {}
        self.command('values', values=values)

    def choose_preset(self, index):
        preset = self.preset.itemData(index)
        if preset: self.command('preset', preset=preset)

    def save_preset(self):
        name = self.ask_name()
        if name and name.strip(): self.command('save_preset', name=name.strip())
