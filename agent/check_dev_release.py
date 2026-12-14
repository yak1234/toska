# SPDX-License-Identifier: GPL-3.0-or-later
"""Read-only smoke check before publishing a Sparkle update from a Toska Dev Mac."""
import http.client
import json
from pathlib import Path
import plistlib
import re
import subprocess
import sys

DEV = Path.home() / 'Applications/Toska Dev.app'
CONFIG = Path.home() / 'Library/Application Support/ToskaDev/creative-agent-config.json'
URL = 'http://127.0.0.1:5680'


def require(condition, message):
    if not condition:
        raise ValueError(message)


def verify_source(head, packaged):
    """The public replay has different commit IDs but must preserve every tracked byte."""
    if head == packaged:
        return
    require(re.fullmatch('[0-9a-f]{40}', packaged), 'Invalid public commit')
    root = Path(__file__).resolve().parent.parent
    sys.path.insert(0, str(root / 'agent'))
    from package_notices import git, publish_map
    require(publish_map(root).get(head) == packaged, 'No published mapping for this source commit')
    tree = git(root, 'rev-parse', '--verify', head + '^{tree}')
    require(tree and tree == git(root, 'rev-parse', '--verify', packaged + '^{tree}'),
            'Published and local source trees differ')


def inspect_app(app, bundle_id, head):
    contents = app / 'Contents'
    subprocess.run(['codesign', '--verify', '--strict', '--deep', str(app)], check=True)
    info = plistlib.loads((contents / 'Info.plist').read_bytes())
    require(info['CFBundleIdentifier'] == bundle_id, 'unexpected app identity in %s' % app)
    if bundle_id == 'local.toskadev':
        require(not info.get('SUFeedURL'), 'Dev must have no Sparkle feed')
    require(info['KritaAgentPackagedHead'] == head, '%s was packaged from another commit' % app)
    stamp = info['KritaAgentBinariesBuiltFrom']
    require(re.fullmatch('[a-f0-9]{7,40}', stamp) and head.startswith(stamp),
            '%s has stale native binaries (%s)' % (app, stamp))
    res = contents / 'Resources'
    build = json.loads((res / 'creative-agent-bundle/release-manifest.json').read_text())['build_id']
    plugin = json.loads((res / 'krita/pykrita/kritamcp/build-info.json').read_text())
    require(build and plugin['build_id'] == build, 'plugin and companion differ in %s' % app)
    return build


def dev_pid():
    pid = subprocess.check_output(['lsof', '-nP', '-tiTCP:5680', '-sTCP:LISTEN'], text=True, timeout=5).strip()
    require(pid.isdecimal(), 'expected a single Dev listener')
    owner = subprocess.check_output(['ps', '-p', pid, '-o', 'comm='], text=True, timeout=5).strip()
    require(owner == str(DEV / 'Contents/MacOS/krita-app'), 'another app owns port 5680')
    return pid


def live_health():
    dev_pid()
    conn = http.client.HTTPConnection('127.0.0.1', 5680, timeout=8)
    try:
        conn.request('POST', '/', json.dumps(dict(action='health', params={}, timeout=5)),
                     {'Content-Type': 'application/json'})
        response = conn.getresponse()
        require(response.status == 200, 'Dev health request failed')
        return json.loads(response.read())
    finally:
        conn.close()


def check_dev(head):
    packaged = plistlib.loads((DEV / 'Contents/Info.plist').read_bytes())['KritaAgentPackagedHead']
    verify_source(head, packaged)
    dev = inspect_app(DEV, 'local.toskadev', packaged)
    config = json.loads(CONFIG.read_text())
    require(config['bridge_url'] == URL and config['build_id'] == dev, 'Dev companion config mismatch')
    health = live_health()
    require(health.get('status') == 'ok' and health.get('settings_folder') == 'ToskaDev'
            and health.get('bridge_port') == 5680, 'wrong or unhealthy Dev bridge')
    match = re.search(r'\(git ([a-f0-9]{7,40})\)', health.get('krita_version', ''))
    require(match and packaged.startswith(match[1]), 'running Dev native build differs from candidate')
    return dev


def check(candidate, head):
    dev = check_dev(head)
    require(dev == inspect_app(candidate, 'local.kritaagent', head), 'candidate differs from Dev companion')


if __name__ == '__main__':
    try:
        head = subprocess.check_output(['git', 'rev-parse', 'HEAD'], text=True).strip()
        if sys.argv[1:] == ['--preflight']:
            check_dev(head)
        elif len(sys.argv) == 2:
            check(Path(sys.argv[1]), head)
        else:
            sys.exit('Expected --preflight or a staged Toska.app')
    except (OSError, ValueError, KeyError, subprocess.CalledProcessError, http.client.HTTPException) as exc:
        sys.exit('Toska Dev check failed: %s. Sparkle feed unchanged.' % exc)
    print('Toska Dev build and live bridge checks passed.')
