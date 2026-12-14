#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-3.0-or-later
"""Run the same native manifest in two independent offscreen test processes."""
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import os
import re
import subprocess
import sys
import tempfile

ROOT = Path(__file__).resolve().parents[1]


def manifest(path):
    tests = [s.strip() for s in path.read_text().splitlines()
             if s.strip() and not s.lstrip().startswith('#')]
    if not tests or len(set(tests)) != len(tests) or not all(re.fullmatch(r'[\w.-]+', t) for t in tests):
        raise ValueError('Invalid or empty native test manifest')
    return tests


def run(tests, runner, binaries, jobs):
    # run-tests.sh also accepts "one program, several function names". Check all
    # files first so a missing second program cannot change the invocation mode.
    for test in tests:
        if not (binaries / test).is_file() or not os.access(binaries / test, os.X_OK):
            print('MISSING', test)
            return False

    def shard(batch):
        with tempfile.TemporaryDirectory(prefix='toska-tests-') as tmp:
            env = dict(os.environ, TMPDIR=tmp + '/', HOME=tmp, CFFIXED_USER_HOME=tmp)
            return subprocess.run([str(runner), '--timeout', '600', *batch], env=env,
                                  stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)

    passed = True
    with ThreadPoolExecutor(max_workers=jobs) as pool:
        batches = [tests[i::jobs] for i in range(min(jobs, len(tests)))]
        for batch, result in zip(batches, pool.map(shard, batches)):
            print(result.stdout, end='')
            observed = len(re.findall(r'^(Totals:|SKIP   [\w.-]+ \()', result.stdout, re.M))
            if result.returncode or observed != len(batch):
                print(f'FAIL!  {observed}/{len(batch)} programs reported, exit {result.returncode}:', *batch)
                passed = False
    return passed


if __name__ == '__main__':
    sys.exit(0 if run(manifest(ROOT / 'agent/ci-tests.txt'), ROOT / 'agent/run-tests.sh',
                      ROOT / '_build/bin', 2) else 1)
