"""Check an unsigned iPhone deliverable, independent of the Xcode build tree."""
from pathlib import Path
from zipfile import ZipFile
import hashlib, plistlib, struct

for variant in ["core","widget"]:
    path=Path(f"Ownly-v1.1.1-{variant}.ipa")
    with ZipFile(path) as z:
        root="Payload/App.app/"
        assert z.testzip() is None
        for n in z.namelist():
            assert n.startswith("Payload/") and ".." not in n.split("/")
            assert not n.endswith(("Probe.js","embedded.mobileprovision"))
        app=plistlib.loads(z.read(root+"Info.plist"))
        assert app["CFBundleIdentifier"]=="com.young.ownly" and app["CFBundleShortVersionString"]=="1.1.1"
        assert app["CFBundleVersion"]=="1" and app["CFBundleSupportedPlatforms"]==["iPhoneOS"]
        assert app["MinimumOSVersion"]=="16.4"
        assert root+"_CodeSignature/CodeResources" not in z.namelist()
        assert b"mock-refresh-" not in z.read(root+"App")
        assert b"OWNLY_TEST" not in z.read(root+"App")
        assert root+"public/index.html" in z.namelist()
        binaries=["App","Frameworks/Capacitor.framework/Capacitor","Frameworks/Cordova.framework/Cordova"]
        ext="PlugIns/Balance.appex/"
        if variant=="widget":
            widget=plistlib.loads(z.read(root+ext+"Info.plist"))
            assert widget["CFBundleIdentifier"]==app["CFBundleIdentifier"]+".balance"
            assert widget["NSExtension"]["NSExtensionPointIdentifier"]=="com.apple.widgetkit-extension"
            assert widget["CFBundleVersion"]==app["CFBundleVersion"]
            binaries.append(ext+"Balance")
        else:
            assert not any(".appex/" in n for n in z.namelist())
        for binary in binaries:
            data=z.read(root+binary)
            assert struct.unpack("<II",data[:8])==(0xfeedfacf,0x100000c),binary
            assert (z.getinfo(root+binary).external_attr>>16)&0o111,binary
        print(path,"arm64 iPhoneOS",app["MinimumOSVersion"],hashlib.sha256(path.read_bytes()).hexdigest())
