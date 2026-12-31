"""Only run on a new disposable CI emulator with no personal data."""
import re, subprocess, sys, time, xml.etree.ElementTree as ET

def adb(*args):
    return subprocess.check_output(["adb", "shell", *map(str, args)], text=True)

def find(label, tap=True):
    for i in range(12):
        time.sleep(1)
        try:
            if "dumped to" not in adb("uiautomator", "dump", "/sdcard/ui.xml"): continue
            nodes = list(ET.fromstring(adb("cat", "/sdcard/ui.xml")).iter("node"))
        except (ET.ParseError,subprocess.CalledProcessError):
            continue
        # System launcher can show an ANR during the emulator's first boot.
        if any("Pixel Launcher isn't responding" in n.get("text","") for n in nodes):
            wait = next(n for n in nodes if n.get("text") == "Wait")
            x,y,r,b=map(int,re.findall(r"\d+",wait.get("bounds")))
            adb("input","tap",(x+r)//2,(y+b)//2)
            print("Waited for Pixel Launcher",flush=True)
            continue
        visible = []
        for n in nodes:
            value = n.get("text","")+" "+n.get("content-desc","")
            if value.strip(): visible.append(value.strip()[:36])
            if label=="EditText" and n.get("class")=="android.widget.EditText": print("Seed field",n.attrib,flush=True)
            if label in value.lower() or (label=="打开账户栏目" and value.strip()=="账户") or (label=="EditText" and n.get("class")=="android.widget.EditText"):
                x,y,r,b=map(int,re.findall(r"-?\d+",n.get("bounds")))
                if x>=r or y>=b: continue
                if tap: adb("input","tap",(x+r)//2,(y+b)//2)
                print("Found", label, flush=True)
                return
        if i in (1,5,10): print(visible[:55],flush=True)
        if i in (2,4) and label in ["加这个账户","ownlyseed","新增账户"]:
            adb("input","swipe",520,1720,520,660,400)
    raise RuntimeError("Missing "+label)

if sys.argv[1]=="seed":
    find("打开账户栏目")
    find("新增账户")
    find("EditText")
    time.sleep(2)
    adb("input","text","ownlyseed")
    find("ownlyseed",False)
    time.sleep(.6)
    if "mInputShown=true" in adb("dumpsys","input_method"):
        adb("input","keyevent",4)
        time.sleep(2)
    find("加这个账户")
    time.sleep(3)
    find("ownlyseed",False)
elif sys.argv[1]=="baseline":
    find("打开账户栏目")
    find("ownlyseed",False)
    print("v1.0.8 reopened synthetic account before upgrade")
else:
    find("记住登录",False)
    find("仅本地使用")
    find("打开账户栏目")
    find("ownlyseed",False)
    print("Android 15: real v1.0.8 synthetic account survived stable upgrade")
