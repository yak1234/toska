# SPDX-License-Identifier: GPL-3.0-or-later
"""Run locally with uv run --with pyqt6 --with numpy python agent/qa/run.py."""
from datetime import datetime, timezone
from html import escape
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
sys.path.insert(0, str(HERE.parent))
import check_dev_release as gate


def record(out, results):
    (out / 'results.json').write_text(json.dumps(results, indent=2))
    items = ''.join(f'<li>{escape(line)}</li>' for line in results['checks'])
    pictures = ''.join(f'<figure><img src="{name}"><figcaption>{caption}</figcaption></figure>'
                       for name, caption in [('question.png', 'Qt question card'), ('Toska QA.png', 'Baseline'),
                                             ('1.png', 'Blue mark'), ('2.png', 'Green mark')]
                       if (out / name).exists())
    refresh = '<meta http-equiv="refresh" content="4">' if results['status'] == 'running' else ''
    log = escape((out / 'run.log').read_text(errors='replace')[-4200:])
    report = f'''<!doctype html><meta charset="utf-8">{refresh}<title>Toska Dev QA</title>
<style>body{{font:16px system-ui;margin:3% auto;width:90%;background:#172025;color:#eef5fa}}
section{{display:flex;gap:12px;flex-wrap:wrap}}figure{{margin:0}}img{{height:210px}}pre{{white-space:pre-wrap;overflow-wrap:anywhere}}
li,figcaption{{color:#abdace;line-height:1.8}}</style>
<h1>Toska Dev · {results['status']}</h1><p>{results['started']} · {results['head'][:12]} · {results.get('build','')[:12]}</p>
<ul>{items}</ul><section>{pictures}</section><pre>{log}</pre>'''
    tmp = out / 'index.tmp'
    tmp.write_text(report)
    tmp.replace(out / 'index.html')


def run(candidate=None, native_dock=False):
    os.umask(0o077)
    parent = ROOT / '_package/qa'
    parent.mkdir(parents=True, exist_ok=True)
    out = Path(tempfile.mkdtemp(prefix='dev-', dir=parent))
    print('QA report', out / 'index.html', flush=True)
    head = subprocess.check_output(['git', 'rev-parse', 'HEAD'], cwd=ROOT, text=True).strip()
    results = dict(started=datetime.now(timezone.utc).isoformat(), head=head, status='running', checks=[])
    log = out / 'run.log'
    log.touch()

    def step(label, *args):
        print(label, flush=True)
        with subprocess.Popen(args, cwd=ROOT, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                              text=True, env={**os.environ, 'PYTHONDONTWRITEBYTECODE':'1'}) as process:
            with log.open('a') as stream:
                for line in process.stdout:
                    print(line, end='', flush=True)
                    stream.write(line)
                    stream.flush()
                    record(out, results)
            if process.wait():
                raise RuntimeError(label + ' failed')
        results['checks'].append(label)
        record(out, results)

    try:
        record(out, results)
        config = json.loads(gate.CONFIG.read_text())
        results['build'] = config['build_id']
        if candidate:
            gate.check(candidate, head)
        health = gate.live_health()
        if health.get('settings_folder') != 'ToskaDev' or health.get('bridge_port') != 5680:
            raise RuntimeError('Expected Toska Dev on 5680')
        step('Background Dev session', 'swift', HERE / 'visibility.swift', gate.dev_pid(), 'hide')
        node = config['node']
        step('Release gate regression tests', sys.executable, HERE.parent / 'test_check_dev_release.py')
        step('Sparkle feed regression tests', sys.executable, HERE.parent / 'test_sparkle_status.py')
        step('Conversation state tests', node, '--test', HERE / 'turn.test.mjs')
        step('Canvas regression tests', sys.executable, HERE / 'test_canvas.py')
        step('Qt 6 tabs and question controls (offscreen)', sys.executable, HERE / 'panel.py', out)
        if not native_dock:
            step('Live Creative Agent dock toggle and restore', 'swift', HERE / 'dock.swift', gate.dev_pid())
            step('Dev hidden after dock test', 'swift', HERE / 'visibility.swift', gate.dev_pid(), 'check')
        step('Synthetic baseline', sys.executable, HERE / 'canvas.py', out, '0')
        step('Live Dev conversation and saved canvas checks', 'swift', HERE / 'visibility.swift',
             gate.dev_pid(), 'watch', node, HERE / 'live.mjs', out, sys.executable, *(['--native-dock'] if native_dock else []))
        step('Dev hidden after painting', 'swift', HERE / 'visibility.swift', gate.dev_pid(), 'check')
        for n in (1, 2):
            step(f'Recheck saved move {n}', sys.executable, HERE / 'canvas.py', out, str(n))
        if candidate:
            gate.check(candidate, head)
        results['checks'].append('Candidate identity verified' if candidate else 'Local run only. No promotion approval.')
        results['status'] = 'passed'
    except BaseException as exc:
        results['status'] = 'failed'
        results['checks'].append('Stopped: ' + str(exc))
        raise
    finally:
        record(out, results)
        print(results['status'], out / 'index.html', flush=True)


if __name__ == '__main__':
    import argparse
    parser = argparse.ArgumentParser()
    parser.add_argument('--candidate', type=Path)
    parser.add_argument('--native-dock', action='store_true', help='Use the Dev Qt action instead of macOS Accessibility')
    args = parser.parse_args()
    run(args.candidate, args.native_dock)
