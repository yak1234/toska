#!/bin/bash
# SPDX-License-Identifier: GPL-3.0-or-later
set -eu
cd "$(dirname "$0")/.."
exec uv run --with pyqt6 --with numpy python -B agent/qa/run.py "$@"
