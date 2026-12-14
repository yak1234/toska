#!/bin/bash
# SPDX-License-Identifier: GPL-3.0-or-later
# Only for the disposable checkout in the public main workflow.
set -euo pipefail
cd "$(dirname "$0")/.."
[[ ${GITHUB_ACTIONS:-} == true && ${BUILD_HOST:-} == github-hosted &&
   $GITHUB_REPOSITORY == yak1234/toska && $GITHUB_REF == refs/heads/main &&
   $(uname -m) == arm64 && $(git rev-parse HEAD) == "$GITHUB_SHA" &&
   ! -e _build && ! -e _install && ! -e .git/publish-map ]] || exit 2

fetch_tools() {
    git init -q "$1"
    git -C "$1" fetch --depth=1 "https://invent.kde.org/packaging/$2.git" "$3"
    git -C "$1" checkout -q --detach "$3"
}
fetch_tools krita-deps-management krita-deps-management 35f3aa44c5de2b17456d2d39c801abba696a202f
fetch_tools krita-deps-management/ci-utilities krita-ci-utilities 1f92316c6763380ac040db633674ed8a2467875a
uv venv venv --python 3.13
uv pip install --python venv/bin/python -r krita-deps-management/requirements.txt
venv/bin/python krita-deps-management/tools/download-macos-tools.py

export CCACHE_DIR="$RUNNER_TEMP/ccache" CCACHE_MAXSIZE=1G
export CMAKE_C_COMPILER_LAUNCHER=ccache CMAKE_CXX_COMPILER_LAUNCHER=ccache
export TMPDIR="${TMPDIR:-/tmp}"
zsh agent/build-macos.sh --ci-tests --dev
# Only object files are reusable. Packaging, signing, tests and artifact checks still run on this SHA.
echo 'compiled=true' >> "$GITHUB_OUTPUT"
bash agent/ci.sh --only-cpp

# package_notices expects a local-to-public mapping. This checkout is already
# public. Check main again after the build before recording that identity.
test "$(git ls-remote https://github.com/yak1234/toska.git refs/heads/main | cut -f1)" = "$GITHUB_SHA"
git update-ref refs/remotes/public/main "$GITHUB_SHA"
printf '%s %s\n' "$GITHUB_SHA" "$GITHUB_SHA" > .git/publish-map
mkdir -p "$HOME/.local/bin"
ln -sf "$(command -v uv)" "$HOME/.local/bin/uv"
# package-app.sh strips setup-node from PATH. Build the companion here so
# esbuild and the Pyodide wheel fetch use the workflow's pinned Node.
release="$RUNNER_TEMP/toska-companion/release"
venv/bin/python creative-agent/krita-creative-agent/scripts/build-release.py \
    --node "$(command -v node)" --output "$release"
zsh agent/package-app.sh "$PWD/_install" --source "$PWD" --release "$release" --out "$PWD/_package/dev-ci" --no-feed
cd _package/dev-ci
codesign --verify --strict --deep 'Toska Dev.app'
ditto -c -k --keepParent 'Toska Dev.app' ToskaDev.zip
shasum -a 256 ToskaDev.zip > ToskaDev.sha256
