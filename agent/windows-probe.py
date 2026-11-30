#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-3.0-or-later
"""Diagnostics for porting the plugin to Windows: runs some plugin test modules and prints, for every creative operation
that did not come back 'ok', its error code and message (the tests only assert the status, so a CI log shows
"'partial' != 'ok'" and not why). Grouped and counted.

    uv run --with pyqt5 --with pillow --with numpy --with httpx --with opencv-python-headless \
        python agent/windows-probe.py [test_module ...]
"""
import collections
import os
import sys
import unittest

TESTS = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'creative-agent', 'krita-creative-agent', 'tests')
sys.path.insert(0, os.path.abspath(TESTS))
os.chdir(TESTS)

import test_native as native  # noqa: E402  (loads the plugin package the tests share)

seen = collections.Counter()
original = native.module.CreativeTools.cmd_creative


def traced(self, request):
    result = original(self, request)
    if isinstance(result, dict) and result.get('status') not in (None, 'ok'):
        seen[(request.get('operation'), result.get('status'), result.get('error_code'), str(result.get('error'))[:240])] += 1
    return result


native.module.CreativeTools.cmd_creative = traced
modules = sys.argv[1:] or ['test_region_craft', 'test_material_stamp', 'test_feature_guard', 'test_transform', 'test_tool_craft']
suite = unittest.defaultTestLoader.loadTestsFromNames(modules)
outcome = unittest.TextTestRunner(stream=open(os.devnull, 'w', encoding='utf-8'), verbosity=0).run(suite)
print('ran %d tests: %d failures, %d errors' % (outcome.testsRun, len(outcome.failures), len(outcome.errors)))
for (operation, status, code, error), count in seen.most_common(40):
    print('%4d x %-16s %-8s %-22s %s' % (count, operation, status, code, error))
for test, trace in (outcome.errors + outcome.failures)[:6]:
    print('=' * 80, '\n', test, '\n', trace[-1500:])
