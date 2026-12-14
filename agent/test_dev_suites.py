# SPDX-License-Identifier: GPL-3.0-or-later
from contextlib import redirect_stdout
from io import StringIO
from pathlib import Path
import tempfile
import unittest

import run_native_suites as suites


class Suites(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.runner = self.root / 'runner'
        self.tests = ['first', 'second', 'third', 'fourth', 'fifth']
        for name in self.tests:
            (self.root / name).touch(mode=0o755)

    def check(self, script):
        self.runner.write_text('#!/bin/bash\nset -eu\nshift 2\n' + script)
        self.runner.chmod(0o755)
        output = StringIO()
        with redirect_stdout(output):
            ok = suites.run(self.tests, self.runner, self.root, 2)
        return ok, output.getvalue()

    def test_every_program_once_and_separate_homes(self):
        ok, out = self.check('echo "$HOME"; for name in "$@"; do echo "Totals: $name"; done')
        self.assertTrue(ok)
        self.assertCountEqual([s[8:] for s in out.splitlines() if s.startswith('Totals: ')], self.tests)
        self.assertEqual(len({s for s in out.splitlines() if s.startswith('/')}), 2)

    def test_failure_or_missing_totals_blocks(self):
        self.assertTrue(self.check('for name in "$@"; do echo "SKIP   $name::method (known)"; echo "Totals: $name"; done')[0])
        self.assertFalse(self.check('exit 0')[0])
        self.assertFalse(self.check('for name in "$@"; do echo "Totals: $name"; done; exit 1')[0])
        (self.root / 'third').unlink()
        self.assertFalse(self.check('exit 0')[0])

    def test_manifest(self):
        src = self.root / 'tests'
        for text in ['# empty', 'a\na', 'abc xyz']:
            src.write_text(text)
            with self.assertRaises(ValueError):
                suites.manifest(src)
