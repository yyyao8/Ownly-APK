#!/bin/bash
set -euo pipefail
mode=$1
derived="$RUNNER_TEMP/OwnlyBuild"
if [[ "$mode" == prepare ]]; then
  xcodebuild -version
  assets=ios/App/App/Assets.xcassets
  sips -z 1024 1024 assets/icon.png --out "$assets/AppIcon.appiconset/AppIcon-512@2x.png"
  for pair in 96:-2 192:-1 288:; do
    side=${pair%:*}
    sips -z "$side" "$side" assets/icon.png --out "$assets/Splash.imageset/splash-2732x2732${pair#*:}.png"
  done
  exit 0
fi
platform=iOS
flags=(CODE_SIGNING_ALLOWED=NO)
if [[ "$mode" == simulator ]]; then
  platform='iOS Simulator'
  flags=(CODE_SIGN_IDENTITY=- ONLY_ACTIVE_ARCH=YES ARCHS="$(uname -m)")
fi
xcodebuild -project ios/App/App.xcodeproj -scheme App -configuration Release -derivedDataPath "$derived" -destination "generic/platform=$platform" "${flags[@]}" build -quiet
if [[ "$mode" != simulator ]];then
  app="$derived/Build/Products/Release-iphoneos/App.app"
  if [[ "$mode" == widget ]]; then
    test -s "$app/PlugIns/Balance.appex/Balance"
    plutil -p "$app/PlugIns/Balance.appex/Info.plist"
  else
    test ! -d "$app/PlugIns/Balance.appex"
  fi
  plutil -p "$app/Info.plist" | grep -E 'CFBundle(Identifier|ShortVersionString|Version)'
  test ! -f "$app/Probe.js"
  test -s "$app/public/index.html"
  test ! -d "$app/_CodeSignature"
  mkdir -p "$RUNNER_TEMP/$mode/Payload"
  ditto "$app" "$RUNNER_TEMP/$mode/Payload/App.app"
  ditto -c -k --keepParent --norsrc "$RUNNER_TEMP/$mode/Payload" "Ownly-v1.1.1-$mode.ipa"
  unzip -tq "Ownly-v1.1.1-$mode.ipa"
  sha256sum *.ipa
  exit 0
fi
app="$derived/Build/Products/Release-iphonesimulator/App.app"
cp ios/Probe.js "$app/Probe.js"
codesign --force --preserve-metadata=entitlements --sign - "$app"
udid=$(xcrun simctl list devices available -j | python3 -c 'import sys,json; print(next(d["udid"] for os,ds in sorted(json.load(sys.stdin)["devices"].items(),key=lambda item:"iOS-18" not in item[0]) if "iOS" in os for d in ds if "iPhone" in d["name"]))')
if ! xcrun simctl list devices booted | grep -q "$udid"; then xcrun simctl boot "$udid"; fi
python3 - "$udid" <<'PYBOOT'
import subprocess,sys
subprocess.run(["xcrun","simctl","bootstatus",sys.argv[1],"-b"],check=True,timeout=330)
PYBOOT
xcrun simctl install "$udid" "$app"
id=com.young.ownly
data=$(xcrun simctl get_app_container "$udid" "$id" data)
for site in A B local;do
  SIMCTL_CHILD_OWNLY_TEST=$site xcrun simctl launch --terminate-running-process "$udid" "$id"
  for _ in {1..70};do
    sleep 1
    result=$(cat "$data/Documents/probe.txt" 2>/dev/null || true)
    if [[ "$result" == "$site passed"* || "$result" == "$site failed"* ]];then break;fi
  done
  echo "$result"
  xcrun simctl io "$udid" screenshot "sim-$site.png"
  if [[ "$result" != "$site passed"* ]];then
    xcrun simctl spawn "$udid" log show --last 90s --predicate 'process == "App" AND messageType == error' | tail -25
    exit 1
  fi
done
