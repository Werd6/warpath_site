#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
# shellcheck disable=SC1091
source scripts/java-home.sh
export CI=1
export FIREBASE_CLI_DISABLE_ANALYTICS=1

DATA_DIR="${WARPATH_EMULATOR_DATA:-.emulator-data}"
mkdir -p "$DATA_DIR"

args=(
  emulators:start
  --only auth,firestore,functions,hosting
  --project demo-warpath
  --export-on-exit="$DATA_DIR"
)

# Rehydrate Auth + Firestore from the last graceful shutdown.
if [[ -d "$DATA_DIR/auth_export" || -d "$DATA_DIR/firestore_export" || -f "$DATA_DIR/firebase-export-metadata.json" ]]; then
  args+=(--import="$DATA_DIR")
  echo "Importing persistent emulator data from $DATA_DIR"
else
  echo "No saved emulator data yet — accounts/armies will persist after you stop emulators cleanly (Ctrl+C)."
fi

npx firebase "${args[@]}"
