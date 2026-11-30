#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-3.0-or-later
"""Summarize the failures in the group logs agent/ci.sh keeps under CI_LOG_DIR, grouped by their error, so that hundreds
of failures with a few causes read as a few lines (a CI runner's log is long, and the first error hides the rest).

    python3 agent/summarize-failures.py DIR [--examples N] [--details N]

--details N also prints the whole report of the first N `not ok` tests of each TAP log (their diffs and stacks).

unittest logs: each FAIL/ERROR block's last line (the exception), with the deepest frame in our own code; TAP logs (node
--test): each `not ok` with its error message and the first stack frame in our code. Prints counts, most common first."""
import re
import sys
from collections import defaultdict
from pathlib import Path

OURS = re.compile(r'creative-agent[\\/]|agent[\\/]')


def unittest_failures(text):
    for block in re.split(r'\n=+\n', text):
        head = re.match(r'(FAIL|ERROR): (\S+) \(([^)]+)\)', block.strip())
        if not head:
            continue
        body = block.split('\n-' * 1, 1)[-1]
        lines = [line for line in body.splitlines() if line.strip()]
        frames = [line.strip() for line in lines if line.strip().startswith('File "') and OURS.search(line)]
        error = next((line.strip() for line in reversed(lines) if re.match(r'\s*[\w.]+(Error|Exception|Exit|Interrupt)\b|^\s*AssertionError', line)), lines[-1].strip() if lines else '?')
        yield head.group(3), error[:300], frames[-1][:300] if frames else ''


def tap_failures(text):
    lines = text.splitlines()
    for at, line in enumerate(lines):
        match = re.match(r'\s*not ok \d+ - (.*)', line)
        if not match:
            continue
        detail = lines[at + 1: at + 60]
        error = next((d.strip() for d in detail if re.match(r"\s*(error|message):", d)), '')
        if error.endswith(('|-', '|', '>-')):
            following = [d.strip() for d in detail[detail.index(next(d for d in detail if d.strip() == error)) + 1:] if d.strip()]
            error += ' ' + ' '.join(following[:3])
        frame = next((d.strip() for d in detail if re.search(r'at .*(src|tests|scripts)[\\/]', d)), '')
        yield match.group(1)[:160], error[:400], frame[:300]


def tap_details(text, limit):
    """The YAML report under each of the first `limit` `not ok` lines, up to its closing `...`."""
    lines, shown = text.splitlines(), 0
    for at, line in enumerate(lines):
        if shown >= limit:
            return
        if re.match(r'\s*not ok \d+ - ', line):
            shown += 1
            block = [line]
            for follow in lines[at + 1: at + 80]:
                block.append(follow)
                if follow.strip() == '...':
                    break
            yield '\n'.join(block)


def main():
    folder = Path(sys.argv[1])
    examples = int(sys.argv[sys.argv.index('--examples') + 1]) if '--examples' in sys.argv else 3
    details = int(sys.argv[sys.argv.index('--details') + 1]) if '--details' in sys.argv else 0
    for log in sorted(folder.glob('*.log')):
        text = log.read_text(encoding='utf-8', errors='replace')
        found = list(unittest_failures(text)) + list(tap_failures(text))
        if not found:
            continue
        groups = defaultdict(list)
        for name, error, frame in found:
            key = re.sub(r"0x[0-9a-f]+|\d{3,}", '#', error) + ' @ ' + re.sub(r', line \d+', '', frame)
            groups[key].append(name)
        print('=' * 100)
        print('%s: %d failures in %d groups' % (log.stem, len(found), len(groups)))
        for key, names in sorted(groups.items(), key=lambda item: -len(item[1])):
            print('-- %d x %s' % (len(names), key))
            for name in names[:examples]:
                print('     %s' % name)
        if details:
            for block in tap_details(text, details):
                print('#' * 60)
                print(block)


if __name__ == '__main__':
    main()
