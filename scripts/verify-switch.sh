#!/usr/bin/env bash
set -euo pipefail
bt="$ANDROID_HOME/build-tools/35.0.0"
verify(){
  local apk="$1" version="$2"
  "$bt/aapt" dump badging "$apk" > "$RUNNER_TEMP/badging"
  grep -F "package: name='com.young.ownly.test' versionCode='26' versionName='$version'" "$RUNNER_TEMP/badging"
  "$bt/apksigner" verify --print-certs "$apk" | grep -Fx 'Signer #1 certificate SHA-256 digest: 78b2b59d32b097b64ca7ef27d60ae2d7e405653f579f60d668ae40188888c360'
  unzip -p "$apk" 'assets/public/assets/*.js' > "$RUNNER_TEMP/bundle"
  grep -Fq 'rollback-v1.1.0.11-prev1.1.0.10-r1-c26' "$RUNNER_TEMP/bundle"
  if grep -Eq 'sb_secret_|/functions/v1/ownly-ab|OWNLY_SYNC_B_KEY' "$RUNNER_TEMP/bundle";then exit 1;fi
  grep -Fq '/functions/v1/ownly-sync' "$RUNNER_TEMP/bundle"
  sha256sum "$apk"
}
verify Ownly-v1.1.0.11-test.apk 1.1.0.11-test
verify Ownly-local-v1.1.0.10-test.apk 1.1.0.10-test
