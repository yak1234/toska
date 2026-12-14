#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-3.0-or-later
"""Stage a trusted main build in _package. Never launch or replace an installed app."""
import hashlib
import json
from pathlib import Path
import re
import subprocess
import sys
import tempfile

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / 'agent'))
from check_dev_release import inspect_app, require, verify_source

REPO = 'yak1234/toska'


class DeferredBuild(ValueError):
    '''A successful fast run intentionally omitted the Dev package.'''


def output(*args):
    return subprocess.check_output(args, cwd=ROOT, text=True).strip()


def api(path):
    return json.loads(output('gh', 'api', 'repos/' + REPO + '/' + path))


def select_run(runs, sha):
    for run in runs:
        if (run['head_sha'] == sha and run['head_branch'] == 'main'
                and run['event'] in ('push', 'workflow_dispatch')
                and run['head_repository'] and run['head_repository']['full_name'] == REPO):
            require(run['conclusion'] == 'success', 'Latest main build has not passed')
            return str(int(run['id']))
    raise ValueError('No trusted main build for this commit')


def verify_archive(folder):
    digest = (folder / 'ToskaDev.sha256').read_text().split()[0]
    sha = hashlib.sha256()
    with (folder / 'ToskaDev.zip').open('rb') as stream:
        for block in iter(lambda: stream.read(1024 * 1024), b''):
            sha.update(block)
    require(sha.hexdigest() == digest, 'Candidate archive checksum mismatch')


def latest() -> tuple[str, str]:
    sha = api('commits/main')['sha']
    require(re.fullmatch('[0-9a-f]{40}', sha), 'Invalid source revision')
    head = output('git', 'rev-parse', 'HEAD')
    verify_source(head, sha)
    require(not output('git', 'status', '--porcelain', '--untracked-files=no'), 'Tracked changes in checkout')
    runs = api('actions/workflows/ci.yml/runs?branch=main&head_sha=' + sha)['workflow_runs']
    run = select_run(runs, sha)
    jobs = api('actions/runs/' + run + '/jobs?per_page=100')['jobs']
    packages = [j['conclusion'] for j in jobs if j['name'] == 'Build and test Toska Dev (Apple Silicon)']
    if packages == ['skipped']:
        raise DeferredBuild('Waiting for the next batched Dev build')
    require(packages == ['success'], 'Missing or unsuccessful native Dev job')
    return sha, run


def stage(base=None) -> Path:
    """Always unpack a fresh trusted artifact. A local ad hoc signature cannot establish provenance."""
    sha, run = latest()
    if base is None:
        base = ROOT / '_package' / 'candidates'
    require(base.resolve() == base, 'Candidate path must not contain symlinks')
    base.mkdir(parents=True, exist_ok=True)
    dest = base / (sha + '-' + run)
    require(not dest.is_symlink(), 'Candidate directory must not be a symlink')
    with tempfile.TemporaryDirectory(dir=base) as tmp:
        folder = Path(tmp)
        subprocess.run(['gh', 'run', 'download', run, '-R', REPO, '-n',
                        'toska-dev-macos-arm64-' + sha, '-D', tmp], check=True)
        verify_archive(folder)
        unpacked = folder / 'stage'
        unpacked.mkdir()
        subprocess.run(['ditto', '-x', '-k', folder / 'ToskaDev.zip', unpacked], check=True)
        app = unpacked / 'Toska Dev.app'
        require(app.is_dir() and not app.is_symlink(), 'Invalid Dev bundle')
        inspect_app(app, 'local.toskadev', sha)
        require(latest() == (sha, run), 'Main or its latest build changed during download')
        require(dest.resolve() == dest, 'Candidate path changed during download')
        dest.mkdir(exist_ok=True)
        candidate = dest / app.name
        if candidate.exists() or candidate.is_symlink():
            candidate.rename(folder / 'previous')
        app.rename(candidate)
    return candidate


def main():
    print(stage())


if __name__ == '__main__':
    try:
        main()
    except (ValueError, subprocess.CalledProcessError, OSError, KeyError, IndexError) as error:
        sys.exit('Cannot stage Toska Dev: ' + str(error))
