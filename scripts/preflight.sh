#!/usr/bin/env bash
# Local mirror of the CI `check` job (.github/workflows/ci.yml), so a PR is
# verified against the same gates before it is pushed. Runs the gates in the
# same order and fails fast on the first one, exactly like CI. It omits
# `npm ci` (locally the dependencies are already installed, and a clean
# reinstall would be slow and destructive) and the browser tests of the `e2e`
# job, which need their own local setup (see README.md).
#
# Run it with `npm run preflight` from the repo root before opening a PR.
set -euo pipefail

cd "$(dirname "$0")/.."

step() { printf '\n\033[1;34m==> %s\033[0m\n' "$1"; }

# Gate: Astro routes every supported file under src/pages except
# underscore-prefixed ones, so a test file outside a __tests__/ dir becomes a
# public production route. Cheap and dependency-free, so it runs first.
step 'Routed-pages guard'
if find src/pages \( -name '*.test.*' -o -name '*.spec.*' \) ! -path '*/_*' | grep .; then
  echo 'These test files would be routed into the production Worker; put route tests in a colocated __tests__/ folder.'
  exit 1
fi

step 'Typecheck (astro check)'
npm run typecheck

step 'Typecheck (e2e)'
npm run typecheck:e2e

step 'Lint (biome)'
npm run lint

step 'Tests (vitest)'
npm test

step 'Build'
npm run build

# Gate: the built artifact must stay free of test-runner imports (a routed test
# file or a bundling regression would pull `cloudflare:test` into dist).
step 'Built-artifact guard'
if grep -rl 'cloudflare:test' dist/; then
  echo 'Built artifact contains test-runner imports.'
  exit 1
fi

# Gate: the client bundle must stay free of the jsonld/URDNA2015 canonicalization
# engine (cip108Canonical.ts is a server-only leaf, nothing it pulls in may reach
# dist/client).
if grep -rl 'URDNA2015' dist/client; then
  echo 'Client bundle contains the server-only URDNA2015 canonicalization engine.'
  exit 1
fi

# Gate: no static import cycles between chunks, server or browser.
step 'Chunk cycle guard'
npm run check:chunks

# Gate: production dependencies must be free of high and critical vulnerabilities.
# This is the gate that silently reds every open PR when a fresh advisory lands
# against a build-tree dependency, so mirror it here to catch it before pushing.
step 'Audit production deps (gate on high)'
npm audit --omit=dev --audit-level=high

printf '\n\033[1;32mPreflight passed: all gates of the CI check job green.\033[0m\n'
