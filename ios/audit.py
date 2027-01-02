"""Inspect the core IPA. Apple codesign separately verifies the actual seals on macOS."""
from pathlib import Path, PurePosixPath
from zipfile import ZipFile
import hashlib, plistlib, stat, struct, sys

assert __debug__, "Run without optimization"
ipa = Path(sys.argv[1] if len(sys.argv) > 1 else "Ownly-v1.1.2-core.ipa")
root = "Payload/App.app/"
bundles = {
    "": ("App", "com.young.ownly"),
    "Frameworks/Capacitor.framework/": ("Capacitor", "com.capacitorjs.ios.Capacitor"),
    "Frameworks/Cordova.framework/": ("Cordova", "com.getcapacitor.ios.CapacitorCordova"),
}
binaries = {root + folder + binary for folder, (binary, _) in bundles.items()}

def check_image(path, data, main):
    magic, cpu, _, kind, count, size = struct.unpack_from("<6I", data)
    assert (magic, cpu, kind) == (0xfeedfacf, 0x100000c, 2 if main else 6)
    pos = 32
    sig = None
    ios = False
    for _ in range(count):
        cmd, length = struct.unpack_from("<II", data, pos)
        assert 8 <= length <= len(data) - pos
        if cmd == 0x32:  # LC_BUILD_VERSION
            platform, version = struct.unpack_from("<II", data, pos+8)
            assert platform == 2 and version <= 0x100400
            if main:
                assert version == 0x100400
            ios = True
        elif cmd == 0x2c:
            assert struct.unpack_from("<I", data, pos+16)[0] == 0  # cryptid
        elif cmd == 0x1d:
            assert sig is None
            sig = struct.unpack_from("<II", data, pos+8)
        elif cmd in (0xc, 0x80000018, 0x8000001f):
            offset = struct.unpack_from("<I", data, pos+8)[0]
            dep = data[pos+offset:pos+length].split(b"\0")[0].decode()
            if dep.startswith("@rpath/") and not dep.startswith("@rpath/libswift"):
                assert root + "Frameworks/" + dep[7:] in binaries, dep
        pos += length
    assert ios and pos == 32+size and sig
    off, length = sig
    assert pos <= off and off + length <= len(data)
    magic, used, entries = struct.unpack_from(">III", data, off)
    assert magic == 0xfade0cc0 and used <= length
    slots = dict(struct.unpack_from(">II", data, off+12+8*i) for i in range(entries))
    assert len(slots) == entries and 0 in slots
    assert not {5, 7}.intersection(slots), "Unexpected XML or DER entitlements"
    cd = off + slots[0]
    assert struct.unpack_from(">I", data, cd)[0] == 0xfade0c02
    assert struct.unpack_from(">I", data, cd+12)[0] & 2, "Expected ad hoc code directory"
    if 0x10000 in slots:
        assert struct.unpack_from(">I", data, off+slots[0x10000]+4)[0] == 8, "Unexpected CMS identity"
    print(path, "arm64 iPhoneOS / ad hoc / no entitlement slots")

with ZipFile(ipa) as z:
    assert z.testzip() is None and len(set(z.namelist())) == len(z.infolist())
    for item in z.infolist():
        name = item.filename
        assert name == "Payload/" or name.startswith(root), name
        assert ".." not in PurePosixPath(name).parts and not stat.S_ISLNK(item.external_attr>>16)
        assert not any(s in name for s in (".appex", "PlugIns/", ".mobileprovision", ".entitlements", "Probe.js", ".p12"))
        if item.is_dir():
            continue
        data = z.read(name)
        if name in binaries:
            assert (item.external_attr >> 16) & 0o111
            check_image(name, data, name == root+"App")
        else:
            assert data[:4] not in (b"\xcf\xfa\xed\xfe", b"\xca\xfe\xba\xbe", b"\xce\xfa\xed\xfe"), name
        assert b"group.com.young.ownly" not in data and b"mock-refresh-" not in data and b"OWNLY_TEST" not in data
    for folder, (exe, identifier) in bundles.items():
        prefix = root+folder
        assert prefix + exe in binaries and prefix+exe in z.namelist()
        pl = plistlib.loads(z.read(prefix+"Info.plist"))
        assert pl["CFBundleIdentifier"] == identifier and pl["CFBundleExecutable"] == exe
        assert pl["CFBundleSupportedPlatforms"] == ["iPhoneOS"]
        assert pl["CFBundlePackageType"] == ("FMWK" if folder else "APPL")
        assert plistlib.loads(z.read(prefix+"_CodeSignature/CodeResources"))
        if not folder:
            assert pl["CFBundleShortVersionString"] == "1.1.2" and pl["CFBundleVersion"] == "2"
            assert pl["MinimumOSVersion"] == "16.4"
            assert pl["UIRequiredDeviceCapabilities"] == ["arm64"]
            assert root+"public/index.html" in z.namelist()
print("No embedded profile, App Group, extensions or simulator probe")
print(ipa.name, hashlib.sha256(ipa.read_bytes()).hexdigest())
