#!/bin/bash
set -eu
ruby ios/gallery.rb
udid=$(xcrun simctl list devices booted -j | python3 -c 'import sys,json; print(next(d["udid"] for ds in json.load(sys.stdin)["devices"].values() for d in ds if "iPhone" in d["name"]))')
xcodebuild -project ios/App/App.xcodeproj -scheme Gallery -configuration Release -destination "platform=iOS Simulator,id=$udid" -derivedDataPath "$RUNNER_TEMP/OwnlyBuild" -resultBundlePath "$RUNNER_TEMP/gallery.xcresult" -parallel-testing-enabled NO test || status=$?
app=$(xcrun simctl get_app_container "$udid" com.young.ownly app)
for bundle in "$app" "$app/PlugIns/Balance.appex";do
  codesign -d --entitlements :- "$bundle" 2>&1 || true
done
data=$(xcrun simctl get_app_container "$udid" com.young.ownly data)
cat "$data/Documents/probe.txt" || true
echo
xcrun simctl spawn "$udid" log show --last 8m --style compact --info --predicate 'eventMessage CONTAINS "com.young.ownly.balance" OR process == "Balance"' | tail -45 || true
xcrun xcresulttool export attachments --path "$RUNNER_TEMP/gallery.xcresult" --output-path gallery
exit "${status:-0}"
