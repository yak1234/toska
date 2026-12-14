# SPDX-License-Identifier: GPL-3.0-or-later
"""Exercise only the Creative Agent dock while live Dev QA owns the canvas."""
from pathlib import Path
import re

from krita import Krita
from .creative_document_identity import document_id, open_documents
from .qt_compat import QApplication, QDockWidget, QThread


def available(port):
    return port == 5680 and QApplication.organizationName() == 'ToskaDev'


def check_dock(port, params):
    if not available(port) or QThread.currentThread() != QApplication.instance().thread():
        return {'error': 'Dock QA requires the Dev UI thread'}
    app = Krita.instance()
    doc = app.activeDocument()
    if doc is None or open_documents() != [doc] or params != {'document_id': document_id(doc)}:
        return {'error': 'Expected only the active Dev QA document'}
    root = Path.home() / 'Library/Application Support/ToskaDev/paintings/benchmark-runs'
    path = Path(doc.fileName())
    if (path.resolve() != path or path.parent.parent.parent != root or path.suffix != '.kra'
            or not re.fullmatch(r'[0-9]{12}-tool-choice', path.parent.parent.name)
            or not re.fullmatch(r'qa-[0-9]+', path.parent.name)):
        return {'error': 'Expected a saved Dev QA fixture'}

    window = app.activeWindow()
    if not window or QApplication.activeModalWidget():
        return {'error': 'Dev window unavailable'}
    docks = window.qwindow().findChildren(QDockWidget, 'krita_creative_agent')
    if len(docks) != 1:
        return {'error': 'Expected one Creative Agent dock'}
    dock = docks[0]
    action = dock.toggleViewAction()
    initial = action.isChecked()
    if not action.isEnabled() or not action.isCheckable() or dock.isVisible() != initial:
        return {'error': 'Creative Agent dock unavailable'}

    # Qt delivers the action synchronously. Do not pump the event loop or
    # allow another command to intervene before restoring the original state.
    try:
        action.trigger()
        changed = action.isChecked() != initial and dock.isVisible() != initial
    finally:
        if action.isChecked() != initial:
            action.trigger()
    if action.isChecked() != initial or dock.isVisible() != initial:
        return {'error': 'Creative Agent dock did not restore'}
    if not changed:
        return {'error': 'Creative Agent dock did not toggle'}
    return {'status': 'ok', 'changed': True, 'restored': True}
