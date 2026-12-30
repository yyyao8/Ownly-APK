#!/usr/bin/env bash
# Disposable CI emulator only. Never use -d, uninstall or clear between installs.
set -euo pipefail
sdk="$ANDROID_HOME"
export PATH="$sdk/platform-tools:$sdk/emulator:$sdk/cmdline-tools/latest/bin:$PATH"
test -c /dev/kvm
command -v setfacl >/dev/null || sudo apt-get install -y acl
sudo setfacl -m "u:$(id -un):rw" /dev/kvm
image='system-images;android-35;google_apis;x86_64'
sdkmanager 'platform-tools' 'emulator' "$image" >/dev/null
echo no | avdmanager create avd -n ownly -k "$image" >/dev/null
emulator -avd ownly -no-window -no-snapshot -no-audio -no-boot-anim -gpu swiftshader_indirect -accel on >"$RUNNER_TEMP/ownly-emulator.log" 2>&1 &
pid=$!
trap 'adb emu kill >/dev/null 2>&1 || true' EXIT
for i in $(seq 1 150); do
  if ! kill -0 "$pid"; then tail -40 "$RUNNER_TEMP/ownly-emulator.log"; exit 1; fi
  if [[ "$(adb shell getprop sys.boot_completed 2>/dev/null | tr -d '\r')" == 1 ]]; then break; fi
  sleep 2
done
test "$(adb shell getprop sys.boot_completed | tr -d '\r')" = 1
pkg=com.young.ownly.test
first=''
install() {
  local file="$1" code="$2" version="$3"
  echo "Installing $file"
  adb install -r "$file"
  adb shell dumpsys package "$pkg" > "$RUNNER_TEMP/ownly-package"
  grep -F "versionCode=$code " "$RUNNER_TEMP/ownly-package"
  grep -F "versionName=$version" "$RUNNER_TEMP/ownly-package"
  local installed
  installed=$(grep -m1 'firstInstallTime=' "$RUNNER_TEMP/ownly-package")
  if [[ -z "$first" ]]; then first="$installed"; fi
  test "$first" = "$installed"
  echo "$installed"
}
install old.apk 11 1.0.10-test
install Ownly-v1.1.0-test.apk 14 1.1.0-test
for round in 1 2; do
  install Ownly-cloud-v1.1.0-cloud.1-test.apk 14 1.1.0-cloud.1-test
  install Ownly-local-v1.0.10-test.apk 14 1.0.10-test
done
install Ownly-v1.1.0-test.apk 14 1.1.0-test
echo "Repeated same-code installs passed on Android 15"
