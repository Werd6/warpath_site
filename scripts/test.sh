#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
# shellcheck disable=SC1091
source scripts/java-home.sh
export CI=1
export FIREBASE_CLI_DISABLE_ANALYTICS=1
# Emulator importWarleader stubs pathbuilder2e.com (Cloudflare blocks curl from CI).
export WARPATH_STUB_PATHBUILDER=1
node --test test/domain.test.js test/geometry.test.js test/armies.domain.test.js test/phases.domain.test.js test/m5.domain.test.js test/units.domain.test.js
npx firebase emulators:exec --only auth,firestore,functions --project demo-warpath -- "node --test --test-timeout 90000 test/m1.test.js test/m2.test.js test/m3.test.js test/m3.paste.test.js test/m4.test.js test/m5.test.js"
