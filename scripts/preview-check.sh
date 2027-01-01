#!/usr/bin/env bash
set -euo pipefail
bt="$ANDROID_HOME/build-tools/35.0.0"
curl -fsSL --retry 3 https://github.com/yyyao8/Ownly-APK/releases/download/v1.1.1/Ownly-v1.1.1.apk -o old.apk
echo 'b51e3fec88977a41743bc082e8ceb2ab1fef32e928c4632351d903c08d286a41  old.apk' | sha256sum -c -
check() {
  "$bt/aapt" dump badging "$1" > badging
  grep -F "package: name='com.young.ownly' versionCode='$2' versionName='$3'" badging
  "$bt/apksigner" verify --print-certs "$1" > cert
  grep -Fx 'Signer #1 certificate SHA-256 digest: 78b2b59d32b097b64ca7ef27d60ae2d7e405653f579f60d668ae40188888c360' cert
  sha256sum "$1"
}
check old.apk 11 1.1.1
check Ownly-v1.1.1-preview.apk 11 1.1.1
