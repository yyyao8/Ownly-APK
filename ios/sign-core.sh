#!/bin/bash
# A local, ad-hoc signature creates replaceable code slots and sealed resources.
# No identity, signing team, distribution certificate or provisioning profile.
set -euo pipefail
source_app=$1
stage=$(mktemp -d "$RUNNER_TEMP/ownly-sign.XXXXXX")
ipa="$PWD/Ownly-v1.1.2-core.ipa"
mkdir "$stage/Payload"
ditto --norsrc "$source_app" "$stage/Payload/App.app"

sign_bundle() {
  local app="$1" target
  for target in "$app/Frameworks/Capacitor.framework" "$app/Frameworks/Cordova.framework" "$app"; do
    codesign --force --sign - --timestamp=none "$target"
  done
}
verify_bundle() {
  local app="$1" target
  for target in "$app/Frameworks/Capacitor.framework" "$app/Frameworks/Cordova.framework" "$app"; do
    codesign --verify --strict --verbose=2 "$target"
    codesign --display --verbose=4 "$target" 2>&1 | grep -E '^(Identifier|CodeDirectory|Signature|TeamIdentifier|Sealed Resources|CDHash)='
  done
  codesign --verify --deep --strict --verbose=3 "$app"
}
sign_bundle "$stage/Payload/App.app"
verify_bundle "$stage/Payload/App.app"
ditto -c -k --keepParent --norsrc "$stage/Payload" "$ipa"
python3 ios/audit.py "$ipa"
# Exercise a second signing pass on the actual extracted zip, never the delivery file.
ditto -x -k "$ipa" "$stage/reopened"
app="$stage/reopened/Payload/App.app"
verify_bundle "$app"
sign_bundle "$app"
verify_bundle "$app"
echo "Extracted app and both frameworks passed repeat ad-hoc signing and strict verification"
shasum -a 256 "$ipa"
