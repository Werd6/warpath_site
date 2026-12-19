#!/bin/bash
# Keep functions/fixtures in sync with repo fixtures/ for Cloud Functions packaging.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
DEST="$ROOT/functions/fixtures"
mkdir -p "$DEST/catalog"
cp -f "$ROOT/fixtures/themes.json" \
  "$ROOT/fixtures/scenarios.json" \
  "$ROOT/fixtures/xp-costs.json" \
  "$ROOT/fixtures/skill-actions.json" \
  "$ROOT/fixtures/pathbuilder-sample.json" \
  "$ROOT/fixtures/m1-markers.json" \
  "$DEST/"
cp -Rf "$ROOT/fixtures/catalog/." "$DEST/catalog/"
echo "Synced fixtures → functions/fixtures"
