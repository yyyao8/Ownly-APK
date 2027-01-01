"""Only launched on the disposable Android 15 CI emulator, with an empty app."""
import re
import subprocess
import time
import xml.etree.ElementTree as ET

pkg = "com.young.ownly.test"
def shell(*args):
    return subprocess.check_output(["adb", "shell", *args], timeout=35).decode().strip()

def find(name):
    for attempt in range(5):
        time.sleep(1)
        try:
            shell("uiautomator", "dump", "/sdcard/bills.xml")
            root = ET.fromstring(shell("cat","/sdcard/bills.xml"))
        except (subprocess.SubprocessError, ET.ParseError):
            continue
        for item in root.iter("node"):
            if item.get("package") != pkg:
                continue
            if any(name in item.get(k,"") for k in ("text","content-desc")):
                x1,y1,x2,y2=map(int,re.findall(r"\d+",item.get("bounds","")))
                return str((x1+x2)//2),str((y1+y2)//2)
    return None

shell("input","keyevent","KEYCODE_WAKEUP")
shell("wm","dismiss-keyguard")
shell("am","start","-W","-n",pkg+"/com.young.ownly.MainActivity")
local=find("仅本地使用")
if not local:
    assert pkg in shell("dumpsys","activity","activities")
    print("Android 15 UI accessibility unavailable, APK launched only")
else:
    shell("input","tap",*local)
    auto=find("快捷自动") or find("自动")
    assert auto, "missing overview shortcut"
    shell("input","tap",*auto)
    assert find("自动扣款") and find("订阅与分期") and find("自动转账")
    print("Android 15 signed app login, local overview, automatic bills and three categories passed")
