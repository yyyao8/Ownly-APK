#!/usr/bin/env bash
set -euo pipefail
bt="$ANDROID_HOME/build-tools/35.0.0"
verify() {
  local apk="$1" version="$2"
  "$bt/aapt" dump badging "$apk" > "$RUNNER_TEMP/ownly-badging"
  grep -F "package: name='com.young.ownly.test' versionCode='14' versionName='$version'" "$RUNNER_TEMP/ownly-badging"
  "$bt/apksigner" verify --print-certs "$apk" > "$RUNNER_TEMP/ownly-cert"
  grep -Fx 'Signer #1 certificate SHA-256 digest: 78b2b59d32b097b64ca7ef27d60ae2d7e405653f579f60d668ae40188888c360' "$RUNNER_TEMP/ownly-cert"
  sha256sum "$apk"
}
verify Ownly-v1.1.0-test.apk 1.1.0-test
verify Ownly-local-v1.0.10-test.apk 1.0.10-test
verify Ownly-cloud-v1.1.0-cloud.1-test.apk 1.1.0-cloud.1-test
for apk in Ownly-v1.1.0-test.apk Ownly-local-v1.0.10-test.apk; do
  unzip -p "$apk" 'assets/public/assets/*.js' > "$RUNNER_TEMP/ownly-ui"
  if grep -qE 'supabase\.co|sb_publishable_|ownly_probe_' "$RUNNER_TEMP/ownly-ui"; then exit 1; fi
  grep -qF 'switch-v1.1.0-prev1.0.10-r1-c14' "$RUNNER_TEMP/ownly-ui"
done
