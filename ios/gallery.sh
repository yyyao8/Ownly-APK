#!/bin/bash
set -eu
ruby ios/gallery.rb
udid=$(xcrun simctl list devices booted -j | python3 -c 'import sys,json; print(next(d["udid"] for ds in json.load(sys.stdin)["devices"].values() for d in ds if "iPhone" in d["name"]))')
xcodebuild -project ios/App/App.xcodeproj -scheme Gallery -configuration Release -destination "platform=iOS Simulator,id=$udid" -derivedDataPath "$RUNNER_TEMP/OwnlyBuild" -resultBundlePath "$RUNNER_TEMP/gallery.xcresult" -parallel-testing-enabled NO test -quiet || status=$?
xcrun xcresulttool export attachments --path "$RUNNER_TEMP/gallery.xcresult" --output-path gallery
exit "${status:-0}"
