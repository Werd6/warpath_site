#!/bin/bash
# Locates a local JDK for the Firebase emulators. Does not install anything.
if [ -n "${JAVA_HOME:-}" ] && [ -x "${JAVA_HOME}/bin/java" ]; then
  return 0 2>/dev/null || exit 0
fi

prefix=""
if command -v brew >/dev/null 2>&1; then
  prefix="$(brew --prefix openjdk@21 2>/dev/null || true)"
fi

candidates=(
  "${prefix}/libexec/openjdk.jdk/Contents/Home"
  "${prefix}"
  "/opt/homebrew/opt/openjdk@21/libexec/openjdk.jdk/Contents/Home"
  "/usr/local/opt/openjdk@21/libexec/openjdk.jdk/Contents/Home"
)

for home in "${candidates[@]}"; do
  if [ -n "$home" ] && [ -x "${home}/bin/java" ]; then
    export JAVA_HOME="$home"
    export PATH="${JAVA_HOME}/bin:${PATH}"
    return 0 2>/dev/null || exit 0
  fi
done

echo "JDK 21 is required for the Firestore emulator." >&2
echo "Install it with: brew install openjdk@21" >&2
exit 1
