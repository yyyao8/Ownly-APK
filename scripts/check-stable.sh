#!/usr/bin/env bash
set -euo pipefail
bt="$ANDROID_HOME/build-tools/35.0.0"
curl -fsSL --retry 3 https://github.com/yyyao8/Ownly-APK/releases/download/v1.1.0/Ownly-v1.1.0.apk -o old.apk
echo 'c5b5fce5291abd32f2039317f670cf282ec028535550335fa70c4bcfd67c573e  old.apk' | sha256sum -c -
check() {
  "$bt/aapt" dump badging "$1" > badging
  grep -F "package: name='com.young.ownly' versionCode='$2' versionName='$3'" badging
  "$bt/apksigner" verify --print-certs "$1" > cert
  grep -Fx 'Signer #1 certificate SHA-256 digest: 78b2b59d32b097b64ca7ef27d60ae2d7e405653f579f60d668ae40188888c360' cert
  sha256sum "$1"
}
check old.apk 10 1.1.0
check Ownly-v1.1.1.apk 11 1.1.1
