# SPDX-License-Identifier: GPL-3.0-or-later
"""Replace an already verified Toska Dev installation, keeping the old bundle through QA."""
import shutil
import subprocess
from pathlib import Path


class RecoveryRequired(RuntimeError):
    """Inspect the transaction directory before attempting another swap or launch."""


def _present(path):
    # Ignore only absence. An I/O error must never trigger cleanup of a backup.
    try:
        path.lstat()
    except FileNotFoundError:
        return False
    return True


def _cleanup(work):
    try:
        shutil.rmtree(work)
    except OSError as exc:
        raise RecoveryRequired('Dev swap cleanup failed at %s' % work) from exc


def swap(candidate: Path, installed: Path, validate, stop, test):
    """Callbacks raise on failure. The caller handles relaunch after a successful rollback."""
    work = installed.with_name('.toska-dev-swap')
    if _present(work):
        raise RecoveryRequired('Active or interrupted Dev swap at %s' % work)
    for app in (candidate, installed):
        if app.name != 'Toska Dev.app' or app.is_symlink() or not app.is_dir():
            raise ValueError('Expected a Toska Dev.app directory at %s' % app)
        if any(parent.suffix.lower() == '.app' for parent in app.resolve().parents):
            raise ValueError('Refusing a nested app at %s' % app)
    if candidate.samefile(installed):
        raise ValueError('Candidate is already installed')

    # Atomic mkdir excludes other swaps. Never reuse a crashed transaction's backup.
    staged = work / installed.name
    previous = work / 'previous'
    try:
        work.mkdir(mode=0o700)
    except FileExistsError as exc:
        raise RecoveryRequired('Active or interrupted Dev swap at %s' % work) from exc

    try:
        subprocess.run(['/usr/bin/ditto', candidate, staged], check=True)
        validate(staged)
        stop()
        installed.rename(previous)
        staged.rename(installed)
        test()
    except BaseException:
        # Check the filesystem even on interrupts between the two renames.
        try:
            if _present(previous):
                if _present(installed):
                    stop()
                    installed.rename(staged)
                previous.rename(installed)
        except BaseException as exc:
            raise RecoveryRequired('Dev rollback failed. Previous bundle kept at %s' % previous) from exc
        _cleanup(work)
        raise
    _cleanup(work)
