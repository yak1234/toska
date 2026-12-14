# SPDX-License-Identifier: GPL-3.0-or-later
"""Refresh an opted-in QA checkout from the exact public commit just pushed locally."""
import fcntl
from pathlib import Path
import subprocess
import sys


def update(source, target, sha):
    def git(folder, *args):
        return subprocess.check_output(['git', '-C', str(folder), *args], text=True).strip()

    if (target.resolve() != target or not (target / '.git').is_dir()
            or git(target, 'config', '--local', '--default=false', '--bool', 'toska.managedDev') != 'true'):
        raise ValueError('Expected a dedicated Toska Dev QA clone')
    if git(target, 'status', '--porcelain'):
        raise ValueError('Local edits in the QA clone')
    if git(source, 'rev-parse', 'refs/publish/main') != sha:
        raise ValueError('Publication changed during sync')
    git(target, 'fetch', '--quiet', '--no-tags', '--depth=1', str(source), 'refs/publish/main')
    if git(target, 'rev-parse', 'FETCH_HEAD') != sha:
        raise ValueError('Unexpected QA source')
    git(target, 'checkout', '--quiet', '--detach', sha)


if __name__ == '__main__':
    directory = Path.home() / '.local/share/toska-dev/qa-source'
    if directory.exists():
        state = Path.home() / 'Library/Application Support/ToskaDev/deployments'
        state.mkdir(mode=0o700, parents=True, exist_ok=True)
        with (state / 'lock').open('a') as lock:
            fcntl.flock(lock, fcntl.LOCK_EX)
            update(Path(__file__).resolve().parents[1], directory, sys.argv[1])
