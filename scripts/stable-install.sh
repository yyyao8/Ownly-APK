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
ini="$ANDROID_AVD_HOME/ownly.avd/config.ini"
sed -i -E '/^(hw.lcd.width|hw.lcd.height|hw.lcd.density|hw.keyboard) *=/d' "$ini"
printf '\nhw.lcd.width=720\nhw.lcd.height=1600\nhw.lcd.density=240\nhw.keyboard=yes\n' >> "$ini"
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
pkg=com.young.ownly
adb shell settings put global window_animation_scale 0
adb shell settings put global transition_animation_scale 0
adb shell settings put global animator_duration_scale 0
sleep 22
adb shell settings put secure show_ime_with_hard_keyboard 0
adb shell input keyevent 82
adb shell wm size
curl -fsSL --retry 3 https://github.com/yyyao8/Ownly-APK/releases/download/v1.1.0.10-test/Ownly-v1.1.0.10-test.apk -o beta.apk
echo 'ad25aa1a7e035d69fc99866b672651a9169c234c7dfcd80889920acdb5919658  beta.apk' | sha256sum -c -
adb install -r beta.apk
adb install -r old.apk
first=$(adb shell dumpsys package "$pkg" | grep -m1 'firstInstallTime=')
test -n "$first"
adb shell am start -W -n "$pkg/.MainActivity"
python3 scripts/stable-device.py seed
adb shell am force-stop "$pkg"
adb shell am start -W -n "$pkg/.MainActivity"
python3 scripts/stable-device.py baseline
adb shell am force-stop "$pkg"
adb install -r Ownly-v1.1.1.apk
adb shell dumpsys package "$pkg" > "$RUNNER_TEMP/check"
grep -F "$first" "$RUNNER_TEMP/check"
grep -F 'versionCode=11 ' "$RUNNER_TEMP/check"
adb shell am start -W -n "$pkg/.MainActivity"
python3 scripts/stable-device.py verify

adb shell pm list packages | tr -d '\r' > "$RUNNER_TEMP/packages"
grep -Fx 'package:com.young.ownly' "$RUNNER_TEMP/packages"
grep -Fx 'package:com.young.ownly.test' "$RUNNER_TEMP/packages"
echo 'Signed official and beta packages coexist on Android 15'
