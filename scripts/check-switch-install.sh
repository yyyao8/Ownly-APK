#!/usr/bin/env bash
# Disposable CI emulator only. Never use -d, uninstall or clear between installs.
set -euo pipefail
sdk="$ANDROID_HOME"
export PATH="$sdk/platform-tools:$sdk/emulator:$sdk/cmdline-tools/latest/bin:$PATH"
export ANDROID_USER_HOME="$HOME/.android"
export ANDROID_EMULATOR_HOME="$ANDROID_USER_HOME"
export ANDROID_AVD_HOME="$ANDROID_USER_HOME/avd"
mkdir -p "$ANDROID_AVD_HOME"
test -c /dev/kvm
command -v setfacl >/dev/null || sudo apt-get install -y acl
sudo setfacl -m "u:$(id -un):rw" /dev/kvm
image='system-images;android-35;google_apis;x86_64'
sdkmanager 'platform-tools' 'emulator' "$image" >/dev/null
echo no | avdmanager create avd --force --name ownly --package "$image" --path "$ANDROID_AVD_HOME/ownly.avd" --device pixel_6
test -s "$ANDROID_AVD_HOME/ownly.avd/config.ini"
if [ ! -s "$ANDROID_AVD_HOME/ownly.ini" ]; then
  printf 'avd.ini.encoding=UTF-8\npath=%s\ntarget=android-35\n' "$ANDROID_AVD_HOME/ownly.avd" > "$ANDROID_AVD_HOME/ownly.ini"
fi
emulator -list-avds
adb start-server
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
install prior.apk 15 1.1.2-cloud.1-test
install normal.apk 24 1.1.9-test
for round in 1 2; do
  install Ownly-v1.1.0.10-test.apk 25 1.1.0.10-test
  install Ownly-local-v1.1.9-test.apk 25 1.1.9-test
done
install Ownly-v1.1.0.10-test.apk 25 1.1.0.10-test
echo "Repeated same-code installs passed on Android 15"

python3 scripts/sync/android-bills.py
