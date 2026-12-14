#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-3.0-or-later
"""One poll of the opt-in macOS Toska Dev updater. Never publish or install stable."""
import argparse
from datetime import datetime, timezone
import fcntl
import json
from pathlib import Path
import plistlib
import subprocess
import sys
import tempfile

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'agent'))
import check_dev_release as gate
import fetch_dev_candidate as fetch

STATE = Path.home() / 'Library/Application Support/ToskaDev/deployments'


def launch_agent():
    return plistlib.dumps(dict(
        Label='local.toskadev.deploy', StartInterval=900, RunAtLoad=True,
        WorkingDirectory=str(ROOT), ProcessType='Background',
        ProgramArguments=['/usr/bin/python3', '-IB', str(Path(__file__).resolve()), '--apply'],
        EnvironmentVariables={'PATH': '/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin',
                              'GH_PROMPT_DISABLED': '1'},
        StandardOutPath=str(Path.home() / 'Library/Logs/ToskaDev-deploy.log'),
        StandardErrorPath=str(Path.home() / 'Library/Logs/ToskaDev-deploy.log')))


def previous_result(base, key):
    active = base / 'active'
    record = base / (key + '.json')
    if active.exists():
        raise RuntimeError('Check interrupted Dev deployment before continuing: ' + active.read_text())
    if record.exists():
        return json.loads(record.read_text())['status']
    return None


def once(base, key, apply):
    previous = previous_result(base, key)
    if previous:
        return previous
    active = base / 'active'
    record = base / (key + '.json')
    with active.open('x') as out:
        out.write(key)
    result = dict(started=datetime.now(timezone.utc).isoformat(), build=key)

    def finish(status):
        result.update(status=status, finished=datetime.now(timezone.utc).isoformat())
        temp = record.with_suffix('.tmp')
        temp.write_text(json.dumps(result, indent=2))
        temp.replace(record)
        active.unlink()
        return status

    try:
        apply()
    except Exception as error:
        result['error'] = str(error)
        finish('failed')
        raise
    return finish('passed')


def verify_installed():
    app = gate.DEV
    gate.require(not app.is_symlink(), 'Dev cannot be a symlink')
    info = plistlib.loads((app / 'Contents/Info.plist').read_bytes())
    gate.require(info['CFBundleIdentifier'] == 'local.toskadev' and not info.get('SUFeedURL'),
                 'Expected isolated Toska Dev without an update feed')
    subprocess.run(['codesign', '--verify', '--strict', '--deep', app], check=True)


def install(candidate, sha, session):
    from dev_swap import swap, RecoveryRequired
    verify_installed()
    stopped = False

    def stop():
        nonlocal stopped
        session.stop()
        stopped = True

    def validate(app):
        gate.inspect_app(app, 'local.toskadev', sha)

    try:
        swap(candidate, gate.DEV, validate, stop, session.test)
    except RecoveryRequired:
        raise
    except Exception:
        if stopped:
            verify_installed()
            session.start()
        raise


def poll():
    import dev_session
    STATE.mkdir(parents=True, exist_ok=True, mode=0o700)
    with (STATE / 'lock').open('a') as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        try:
            sha, run = fetch.latest()
        except fetch.DeferredBuild:
            return 'deferred'
        key = sha + '-' + run
        previous = previous_result(STATE, key)
        if previous:
            return previous
        if dev_session.busy():
            return 'deferred'
        with tempfile.TemporaryDirectory(dir=STATE) as tmp:
            candidate = fetch.stage(base=Path(tmp).resolve())
            gate.require(candidate.parent.name == key, 'Run changed while staging')
            return once(STATE, key, lambda: install(candidate, sha, dev_session))


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument('--plist', action='store_true', help='Generate the local LaunchAgent configuration')
    mode.add_argument('--apply', action='store_true', help='Try the current main build once')
    args = parser.parse_args()
    if args.plist:
        sys.stdout.buffer.write(launch_agent())
    else:
        print(poll())
