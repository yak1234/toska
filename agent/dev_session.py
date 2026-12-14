# SPDX-License-Identifier: GPL-3.0-or-later
"""Hidden macOS Dev session for candidate QA and recovery."""
import http.client
import os
from pathlib import Path
import plistlib
import re
import signal
import subprocess
import sys
import time

import check_dev_release as gate

ROOT = Path(__file__).resolve().parent.parent

# Recheck the target in AppKit. Normal quit lets Krita veto shutdown for
# unsaved documents (including inactive tabs that health cannot inspect).
QUIT = """
import AppKit
guard let pid = Int32(CommandLine.arguments.last!),
      let app = NSRunningApplication(processIdentifier: pid),
      app.bundleIdentifier == "local.toskadev",
      app.executableURL?.path == NSHomeDirectory() + "/Applications/Toska Dev.app/Contents/MacOS/krita-app",
      app.terminate() else { exit(1) }
for _ in 0..<150 {
    if app.isTerminated { exit(0) }
    RunLoop.current.run(until: Date().addingTimeInterval(0.1))
}
print("Dev did not quit. Check for unsaved work.")
exit(1)
"""


def _processes():
    rows = subprocess.run(['ps', '-axww', '-o', 'pid=,comm='], check=True,
                          text=True, capture_output=True, timeout=5).stdout
    directory = str(gate.DEV / 'Contents/MacOS') + '/'
    matches = []
    for line in rows.splitlines():
        pid, path = line.split(None, 1)
        if path.casefold().startswith(directory.casefold()):
            gate.require(path == directory + 'krita-app', 'Unexpected process in the Dev bundle')
            matches.append(pid)
    gate.require(len(matches) <= 1, 'Multiple Toska Dev processes')
    return matches[0] if matches else None


def _idle(health):
    gate.require(health.get('status') == 'ok' and health.get('settings_folder') == 'ToskaDev'
                 and health.get('bridge_port') == 5680, 'Unexpected Dev bridge')
    gate.require(health.get('has_canvas') is False, 'Close Dev documents before continuing')


def busy():
    """Leave open documents alone, including any left over from interactive work."""
    return bool(_processes()) and gate.live_health().get('has_canvas') is not False


def stop():
    pid = _processes()
    if not pid:
        return
    try:
        health = gate.live_health()
    except subprocess.CalledProcessError as exc:
        # Failed startup may leave an AppKit process without a bridge.
        if exc.cmd[0] != 'lsof' or exc.returncode != 1:
            raise
    else:
        _idle(health)
        gate.require(gate.dev_pid() == pid, 'Dev process changed')
    subprocess.run(['swift', '-e', QUIT, pid], check=True, timeout=45)
    if _processes():
        raise RuntimeError('Dev still running. Check for unsaved work.')


def start():
    gate.require(not _processes(), 'Toska Dev is already running')
    app = gate.DEV
    binary = app / 'Contents/MacOS/krita-app'
    gate.require(binary.resolve(strict=True) == binary, 'Unexpected Dev path')
    info = plistlib.loads((app / 'Contents/Info.plist').read_bytes())
    gate.require(info['CFBundleIdentifier'] == 'local.toskadev' and not info.get('SUFeedURL'),
                 'Unexpected Dev bundle')
    subprocess.run(['open', '-gj', str(app), '--args', '--nosplash'], check=True, timeout=15)
    deadline = time.monotonic() + 90
    while True:
        try:
            health = gate.live_health()
            break
        except (OSError, http.client.HTTPException, subprocess.CalledProcessError) as exc:
            if time.monotonic() >= deadline:
                raise TimeoutError('Toska Dev bridge did not start') from exc
            time.sleep(1)
    _idle(health)
    match = re.search(r'\(git ([a-f0-9]{7,40})\)', health.get('krita_version', ''))
    # Recovery may restore a local snapshot with a non-commit package label.
    revision = info['KritaAgentPackagedHead']
    if not re.fullmatch('[a-f0-9]{40}', revision):
        revision = info['KritaAgentBinariesBuiltFrom']
    gate.require(match and re.fullmatch('[a-f0-9]{7,40}', revision)
                 and (revision.startswith(match[1]) or match[1].startswith(revision)), 'Wrong running Dev build')
    subprocess.run(['swift', 'agent/qa/visibility.swift', gate.dev_pid(), 'hide'],
                   cwd=ROOT, check=True, timeout=45)


def test():
    start()
    subprocess.run([sys.executable, '-IB', 'agent/check_dev_release.py', '--preflight'],
                   cwd=ROOT, check=True, timeout=90)
    # QA spawns Swift, Python and Node children. Don't leave them painting
    # during recovery if the runner exceeds its time budget.
    runner = subprocess.Popen(['bash', 'agent/qa-dev.sh', '--native-dock'], cwd=ROOT, start_new_session=True)
    try:
        result = runner.wait(timeout=1200)
    except BaseException:
        try:
            os.killpg(runner.pid, signal.SIGTERM)
        except ProcessLookupError:
            pass
        runner.wait(timeout=10)
        raise
    if result:
        raise subprocess.CalledProcessError(result, runner.args)
