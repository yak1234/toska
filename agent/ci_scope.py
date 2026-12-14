# SPDX-License-Identifier: GPL-3.0-or-later
"""Only known companion-only diffs can defer packaging. Unknowns get full CI."""
import json
import os
import subprocess
import sys


def full_build(paths):
    if not paths:
        return True
    for path in paths:
        if path.startswith(('creative-agent/openspec/', 'creative-agent/krita-creative-agent/tests/')):
            continue
        if path.startswith(('creative-agent/krita-creative-agent/src/shapes/',
                            'creative-agent/krita-creative-agent/src/upscale/')):
            return True
        if (path.startswith(('creative-agent/krita-creative-agent/src/',
                             'creative-agent/krita-creative-agent/skills/',
                             'creative-agent/krita-creative-agent/prompts/',
                             'creative-agent/krita-mcp/krita-plugin/kritamcp/'))
                and path.endswith(('.py', '.ts', '.mjs', '.md', '.txt'))):
            continue
        if path in ('README.md', 'AGENTS.md', 'creative-agent/krita-creative-agent/README.md'):
            continue
        return True
    return False


def agent_jobs(full):
    # Full runs retain macOS as the supported platform. Both quick jobs are required.
    if full:
        return [dict(os='macos-15', suite='--no-cpp', optional=False),
                dict(os='ubuntu-latest', suite='--no-cpp', optional=True)]
    return [dict(os='ubuntu-latest', suite=s, optional=False) for s in ('--plugin', '--companion')]


if __name__ == '__main__':
    base = sys.argv[1]
    full = True
    if os.environ.get('GITHUB_EVENT_NAME') in ('push', 'pull_request') and base and base != '0' * 40:
        try:
            subprocess.run(['git', 'fetch', '--no-tags', '--depth=1', '--filter=blob:none', 'origin', base], check=True)
            diff = subprocess.check_output(['git', 'diff', '--no-renames', '--name-only', '-z', base, 'HEAD'])
            full = full_build([os.fsdecode(p) for p in diff.split(b'\0') if p])
        except subprocess.CalledProcessError:
            print('Could not classify the base revision, running all checks.', file=sys.stderr)
    print('full=' + str(full).lower())
    print('agents=' + json.dumps({'include': agent_jobs(full)}, separators=(',', ':')))
