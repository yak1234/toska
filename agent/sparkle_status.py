# SPDX-License-Identifier: GPL-3.0-or-later
"""Inspect the live stable feed or verify a staged release without publishing."""
import argparse
import plistlib
from pathlib import Path
import re
import subprocess
import sys
import xml.etree.ElementTree as ET

sys.path.insert(0, str(Path(__file__).resolve().parent))
from package_app import UPDATE_FEED, UPDATE_PUBLIC_KEY, BUNDLE_ID

SP = '{http://www.andymatuschak.org/xml-namespaces/sparkle}'
APPS = Path.home() / 'Applications'
RELEASES = UPDATE_FEED.rsplit('/', 2)[0]


def require(condition, message):
    if not condition:
        raise ValueError(message)


def number(text):
    require(isinstance(text, str) and re.fullmatch('[0-9]{12}', text), 'Invalid Toska build number')
    return int(text)


def parse(data):
    root = ET.fromstring(data)
    items = root.findall('./channel/item')
    require(len(items) == 1, 'Expected one full release in the stable feed')
    item = items[0]
    require(item.find(SP + 'channel') is None, 'Non-default channel in stable feed')
    version = item.findtext(SP + 'shortVersionString')
    require(version and re.fullmatch(r'[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.]+)?', version),
            'Invalid release version')
    archives = item.findall('enclosure')
    require(len(archives) == 1, 'Expected one stable enclosure')
    enclosure = archives[0]
    require(enclosure.get('url') == f'{RELEASES}/v{version}/Toska-{version}.dmg', 'Wrong update URL')
    signature = enclosure.get(SP + 'edSignature')
    require(signature, 'Missing Sparkle signature')
    length = int(enclosure.attrib['length'])
    require(length > 0, 'Invalid update length')
    return version, number(item.findtext(SP + 'version')), length, signature


def info(app):
    return plistlib.loads((app / 'Contents/Info.plist').read_bytes())


def stable_build(meta):
    require(meta.get('CFBundleIdentifier') == BUNDLE_ID, 'Unexpected stable bundle ID')
    require(meta.get('SUFeedURL') == UPDATE_FEED, 'Unexpected stable feed')
    require(meta.get('SUPublicEDKey') == UPDATE_PUBLIC_KEY, 'Unexpected public key')
    return number(meta.get('CFBundleVersion'))


def verify(feed, archive, meta):
    version, build, length, signature = feed
    require(build == stable_build(meta) and version == meta['CFBundleShortVersionString'],
            'Appcast and package versions differ')
    require(archive.name == f'Toska-{version}.dmg' and archive.stat().st_size == length,
            'Unexpected archive name or size')
    subprocess.run(['swift', str(Path(__file__).with_name('verify_update.swift')),
                    UPDATE_PUBLIC_KEY, signature, str(archive)], check=True)


def verify_stage(stage, archive, floors):
    feed = parse((stage / 'feed/appcast.xml').read_bytes())
    require(feed[1] > max(floors), 'Candidate would not advance every known stable build')
    verify(feed, archive, info(stage / 'Toska.app'))
    print('Verified candidate', feed[0], feed[1])


def live_feed():
    return parse(subprocess.check_output(['curl', '--proto', '=https', '--proto-redir', '=https',
                                          '-fsSL', '--max-time', '30', UPDATE_FEED]))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument('--stage', type=Path, help='Check the exact DMG destined for upload')
    mode.add_argument('--archive', type=Path, help='Verify a local copy of the current public release')
    args = parser.parse_args()
    live = live_feed()
    print('Published', live[0], live[1])
    floors = [live[1]]
    stable = APPS / 'Toska.app'
    if stable.exists():
        installed = stable_build(info(stable))
        floors.append(installed)
        print('Installed', installed, 'ahead' if installed > live[1] else 'current' if installed == live[1] else 'update available')
    dev = APPS / 'Toska Dev.app'
    if dev.exists():
        meta = info(dev)
        require(meta.get('CFBundleIdentifier') == 'local.toskadev' and meta.get('SUFeedURL') != UPDATE_FEED,
                'Dev must be isolated from stable updates')
        print('Dev', meta.get('KritaAgentPackagedHead'), 'native', meta.get('KritaAgentBinariesBuiltFrom'),
              'feed', meta.get('SUFeedURL', 'disabled'))
    if args.archive:
        verify(live, args.archive, info(args.archive.parent / 'Toska.app'))
        print('Verified the local DMG against the published Ed25519 signature')
    if args.stage:
        verify_stage(args.stage.parent, args.stage, floors)


if __name__ == '__main__':
    try:
        main()
    except (ValueError, KeyError, OSError, ET.ParseError, subprocess.CalledProcessError) as error:
        sys.exit(f'Sparkle check failed: {error}')
