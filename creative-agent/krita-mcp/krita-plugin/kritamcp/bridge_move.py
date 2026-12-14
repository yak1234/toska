"""One agent move across several bridge commands: a multi-pass paint (a coarse pass, a local finish, accents) that the
artist keeps or undoes as ONE Krita undo step.

The companion asks for it with the creative operations begin_move and end_move (creative_tools.py), with end_move in a
finally. While the bridge's move is open, every writing call joins it (script_steps.one_step joins a move that is open)
instead of opening and closing its own.

Krita must never be left with the bridge's move open (the panel reads an open move as agent work):
  * end_move closes only the move the bridge opened (the same agentMoveId), forgets it even when Krita raises, and is
    safe to send twice or after an error;
  * begin_move closes the bridge's own earlier move first (a companion that died before its end_move) and refuses
    while a move it did not open is open;
  * Stop, a companion that ended and Krita ending a pass (the artist's Undo, a closed document) release the move, and
    the bridge's timer closes a released move, or one with no bridge command for IDLE_SECONDS, between commands (tick);
  * the painting session's end and a new session's begin close it.

Process-wide state, kept free of krita/PyQt imports and not reloaded by dev_reload (like command_queue), so a reload
never forgets an open move.
"""
import time

# Krita lands an open move's work so far after 120 s without script work (and when the document is saved, or the history
# moves); the move stays open, and the next work continues it as a second step, "<name> (cont.)". So the passes of one
# move must follow each other within KRITA_IDLE_SECONDS, and nothing may save inside it (creative_tools holds the
# checkpoint until the move closes). A gap or an undo seen between calls is reported by end_move as `split`.
KRITA_IDLE_SECONDS = 120
# A bridge move with no bridge command for this long is closed: a companion that went away must not leave it open.
IDLE_SECONDS = 300
NEEDED = ('beginAgentMove', 'endAgentMove', 'agentMoveOpen', 'agentMoveId')

_scope = {}            # doc, key (document id), move (agentMoveId), name, last (monotonic), release (reason or None),
                       # worked (monotonic, the last write in it), undo (undoIndex then), split (reasons it was split)
_closed = {}           # why the last bridge move was closed before its end_move (told to that end_move once)


def available(doc):
    """True in our Krita: the document has agent moves."""
    return doc is not None and all(hasattr(doc, name) for name in NEEDED)


def active():
    """True while the bridge holds a move open."""
    return bool(_scope)


def joined(doc, key):
    """True when `doc` is the bridge move's document and the move open on it is the bridge's."""
    if not _scope or key != _scope['key']:
        return False
    try:
        return bool(doc.agentMoveOpen()) and doc.agentMoveId() == _scope['move']
    except Exception:
        return False


def _close(reason):
    """Close the bridge's move if it is still the move open on its document; forget it whatever Krita says."""
    scope = dict(_scope)
    _scope.clear()
    if not scope:
        return False
    if reason:
        _closed['reason'] = reason
    doc = scope['doc']
    try:
        if doc.agentMoveOpen() and doc.agentMoveId() == scope['move']:
            return bool(doc.endAgentMove())
    except Exception:
        pass                                   # the document was closed or its image replaced: nothing is left open
    return False


def begin(doc, key, name, now=None):
    if not available(doc):
        return {'status': 'ok', 'agent_move': False, 'move_open': False,
                'note': 'This Krita has no agent moves: each change is its own undo step.'}
    stale = _close('a new bridge move began') if _scope else False
    _closed.clear()
    if doc.agentMoveOpen():
        return {'error': 'An agent move the bridge did not open is open on this painting (%s); nothing was begun.'
                % (doc.agentMoveName() if hasattr(doc, 'agentMoveName') else 'unnamed'), 'error_code': 'agent_move_open'}
    if not doc.beginAgentMove(name):
        return {'error': 'Krita would not open an agent move (a macro is open, or the painting has no image).',
                'error_code': 'agent_move_refused'}
    now = time.monotonic() if now is None else now
    _scope.update(doc=doc, key=key, move=doc.agentMoveId(), name=name, last=now, release=None, worked=now, undo=_undo(doc), split=[])
    return {'status': 'ok', 'agent_move': True, 'move_open': True, 'move_id': _scope['move'], 'name': name,
            **({'closed_stale': True} if stale else {})}


def end(doc=None):
    """Close the bridge's move. Idempotent: with none open it answers ok, closed false (and why an earlier one closed)."""
    if not _scope:
        earlier = _closed.pop('reason', None)
        return {'status': 'ok', 'closed': False, 'move_open': False, 'agent_move': available(doc),
                **({'closed_earlier': earlier} if earlier else {})}
    move, split = _scope['move'], list(_scope.get('split') or [])
    closed = _close(None)
    return {'status': 'ok', 'closed': closed, 'move_open': False, 'agent_move': True, 'move_id': move,
            **({'split': split, 'split_note': 'Krita landed this move in more than one undo step.'} if split else {})}


def _undo(doc):
    try:
        return doc.undoIndex() if hasattr(doc, 'undoIndex') else None
    except Exception:
        return None


def call_starts(doc, now=None):
    """A writing call joins the bridge's move: note what has split it since the last one (seen, not guessed: a gap past
    Krita's idle limit, or the history moved back, which lands the move too)."""
    if not _scope:
        return
    now = time.monotonic() if now is None else now
    gap = now - _scope['worked']
    if gap > KRITA_IDLE_SECONDS:
        _scope['split'].append('%d s without work in the move (Krita lands it after %d s)' % (gap, KRITA_IDLE_SECONDS))
    undo = _undo(doc)
    if undo is not None and _scope.get('undo') is not None and undo < _scope['undo']:
        _scope['split'].append('the history moved back (an undo) between calls')


def call_ended(doc, now=None):
    """A writing call in the bridge's move finished: Krita's idle clock starts from here."""
    if _scope:
        _scope['worked'] = time.monotonic() if now is None else now
        _scope['undo'] = _undo(doc)


def release(reason):
    """Mark the bridge's move to be closed at the next idle tick (safe while a command runs: nothing ends mid-command)."""
    if _scope and not _scope.get('release'):
        _scope['release'] = reason


def touch(now=None):
    """A bridge command finished: the idle deadline starts again."""
    if _scope:
        _scope['last'] = time.monotonic() if now is None else now


def tick(now=None):
    """The bridge's timer, between commands: close a released move, or one idle past IDLE_SECONDS."""
    if not _scope:
        return False
    now = time.monotonic() if now is None else now
    reason = _scope.get('release') or ('no bridge command for %d s' % IDLE_SECONDS if now - _scope['last'] > IDLE_SECONDS else None)
    if reason:
        _close(reason)
        return True
    return False


def close(reason):
    """Close the bridge's move now (a session ending or beginning, outside any command)."""
    return _close(reason) if _scope else False


def forget():
    """Tests: drop the state without touching any document."""
    _scope.clear(); _closed.clear()
