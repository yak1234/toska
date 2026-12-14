# SPDX-FileCopyrightText: 2026 Yakub Rabiutheen <yakub.rabiutheen@gmail.com>
# SPDX-License-Identifier: GPL-3.0-or-later
"""Find it's typed locator as jobs (find_box_helper.py): a request takes seconds, so it runs on a thread of its own and
is asked for afterwards. The bridge answers both calls in its own thread, never through Krita's GUI thread:

  {"action": "locate_box", "start": {<the helper's request>}}  ->  {"job": "<id>"}
  {"action": "locate_box", "poll": "<id>"}                     ->  {"pending": true}  |  the helper's answer (once)

Any companion reaches it the way it reaches the canvas (the panel's and a test chat's alike). The request carries the
artist's own key: it is kept only in the job's thread, and an answer never holds it (find_box_helper.safe).
"""
import threading
import time
import uuid

KEPT_SECONDS = 300
_jobs, _lock = {}, threading.Lock()


def _answer(request):
    from .vendor import add_vendor_path
    add_vendor_path()
    from . import find_box_helper
    return find_box_helper.answer_request(request)


def start(request, answer=_answer):
    """Start a job for the request; its id."""
    job = uuid.uuid4().hex
    with _lock:
        now = time.monotonic()
        for old in [k for k, v in _jobs.items() if now - v['at'] > KEPT_SECONDS]:
            del _jobs[old]
        _jobs[job] = {'at': now, 'reply': None}

    def work():
        try:
            reply = answer(request)
        except BaseException as error:                    # the packages missing, or anything else: an answer all the same
            reply = {'error': type(error).__name__, 'message': str(error)[:300]}
        with _lock:
            if job in _jobs:
                _jobs[job]['reply'] = reply
    threading.Thread(target=work, name='toska-locate-box', daemon=True).start()
    return job


def poll(job):
    """The job's answer, given once; {"pending": True} while it runs; an error for an unknown job."""
    with _lock:
        entry = _jobs.get(job)
        if entry is None:
            return {'error': 'UnknownJob', 'message': 'no such locate_box job'}
        if entry['reply'] is None:
            return {'pending': True}
        return _jobs.pop(job)['reply']


def handle(command):
    """The bridge's locate_box action."""
    if isinstance(command.get('start'), dict):
        return {'job': start(command['start'])}
    if isinstance(command.get('poll'), str):
        return poll(command['poll'])
    return {'error': 'BadRequest', 'message': 'locate_box takes "start": {...} or "poll": "<job>"'}
