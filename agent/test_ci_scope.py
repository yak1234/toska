# SPDX-License-Identifier: GPL-3.0-or-later
import unittest
from ci_scope import full_build

class Scope(unittest.TestCase):
    def test_fast(self):
        self.assertFalse(full_build(['creative-agent/krita-creative-agent/src/studio.mjs',
                                    'creative-agent/krita-mcp/krita-plugin/kritamcp/creative_tools.py',
                                    'creative-agent/openspec/changes/example/tasks.md']))

    def test_fail_closed(self):
        self.assertTrue(full_build([]))
        for path in ['agent/VERSION', 'agent/release.sh', 'libs/libkis/Document.h',
                     'creative-agent/krita-creative-agent/src/shapes/model.ts',
                     'creative-agent/krita-creative-agent/package-lock.json',
                     '.github/workflows/ci.yml', 'some-new-path']:
            self.assertTrue(full_build(['README.md', path]), path)

    def test_fast_push_requires_both_linux_checks_without_a_mac(self):
        from ci_scope import agent_jobs
        self.assertEqual(agent_jobs(False), [
            {'os':'ubuntu-latest', 'suite':'--plugin', 'optional':False},
            {'os':'ubuntu-latest', 'suite':'--companion', 'optional':False}])
        self.assertIn({'os':'macos-15', 'suite':'--no-cpp', 'optional':False}, agent_jobs(True))
