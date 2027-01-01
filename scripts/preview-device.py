"""Only run on a new disposable CI emulator with no personal data."""
import re, subprocess, sys, time, xml.etree.ElementTree as ET

def adb(*args):
    return subprocess.check_output(["adb", "shell", *map(str, args)], text=True)

def find(label, tap=True, field_index=0):
    for i in range(19):
        time.sleep(1)
        try:
            if "dumped to" not in adb("uiautomator", "dump", "/sdcard/ui.xml"): continue
            nodes = list(ET.fromstring(adb("cat", "/sdcard/ui.xml")).iter("node"))
        except (ET.ParseError,subprocess.CalledProcessError):
            continue
        # System launcher can show an ANR during the emulator's first boot.
        if any("Pixel Launcher isn't responding" in n.get("text","") for n in nodes):
            wait = next(n for n in nodes if n.get("text") == "Close app")
            x,y,r,b=map(int,re.findall(r"\d+",wait.get("bounds")))
            adb("input","tap",(x+r)//2,(y+b)//2)
            print("Dismissed stalled emulator launcher",flush=True)
            continue
        visible = []
        index=0
        for n in nodes:
            value = n.get("text","")+" "+n.get("content-desc","")
            if value.strip(): visible.append(value.strip()[:36])
            if label=="EditText" and n.get("class")=="android.widget.EditText":
                index+=1
                if index!=field_index+1:continue
            if "显示资金账户余额" in value and label=="87.66":
                x,y,r,b=map(int,re.findall(r"-?\d+",n.get("bounds")))
                adb("input","tap",(x+r)//2,(y+b)//2)
                break
            if label in value.lower() or (label.startswith("打开") and label.endswith("栏目") and label[2:-2]==value.strip()) or (label=="EditText" and n.get("class")=="android.widget.EditText"):
                x,y,r,b=map(int,re.findall(r"-?\d+",n.get("bounds")))
                if x>=r or y>=b: continue
                if tap: adb("input","tap",(x+r)//2,(y+b)//2)
                print("Found", label, flush=True)
                return
        if i in (1,5,10): print(visible[:55],flush=True)
        if label=="预览更新弹窗" and i in (3,8) and "我的" in visible and "关于 Ownly，查看版本信息" in visible:
            find("关于 ownly")
        if i in (2,4,7) and label in ["关于 ownly","预览更新弹窗","加这个账户","新增账户","记上这一笔","自动转账"]:
            adb("input","swipe",350,1140,350,530,400)
    raise RuntimeError("Missing "+label)

def field(value,index=0):
    # Slow emulators may drop/reorder batched key events in a controlled WebView input.
    for attempt in range(4):
        find("EditText",field_index=index)
        time.sleep(1.5)
        if attempt:
            adb("input","keyevent","KEYCODE_MOVE_END")
            for _ in range(len(value)+3):
                adb("input","keyevent","KEYCODE_DEL")
                time.sleep(.35)
        for char in value:
            adb("input","text",char)
            time.sleep(.75)
        time.sleep(1)
        try:
            adb("uiautomator","dump","/sdcard/ui.xml")
            fields=[n.get("text","") for n in ET.fromstring(adb("cat","/sdcard/ui.xml")).iter("node") if n.get("class")=="android.widget.EditText"]
            print("Synthetic form readback",fields,flush=True)
            if len(fields)>index and fields[index].lower()==value: break
        except (ET.ParseError,subprocess.CalledProcessError):
            continue
    else: raise RuntimeError("Cannot verify synthetic input")
    if "mInputShown=true" in adb("dumpsys","input_method"):
        adb("input","keyevent",4)
        time.sleep(1)

find("记住登录",False)
find("仅本地使用")
mode=sys.argv[1]
find("打开账户栏目")
if mode=="seed":
    find("新增账户")
    time.sleep(2)
    field("seed")
    find("seed",False)
    field("100",1)
    find("加这个账户")
    time.sleep(3)
    find("seed",False)
    find("打开记账栏目")
    find("记一笔")
    time.sleep(2)
    field("12.34")
    find("记上这一笔")
    time.sleep(3)
else:
    find("seed",False)
    find("87.66",False)
    find("打开记账栏目")
find("12.34",False)
print("Android 15: synthetic account and expense checked",mode,flush=True)
if mode=="verify":
    find("打开我的栏目")
    time.sleep(2)
    adb("input","swipe",350,1210,350,350,600)
    time.sleep(2)
    find("关于 ownly")
    find("预览更新弹窗")
    find("发现新版本",False)
    find("稍后",False)
    time.sleep(1)
    with open("update-preview.png","wb") as f:
        subprocess.run(["adb","exec-out","screencap","-p"],stdout=f,check=True)
    find("稍后")
    find("预览更新弹窗")
    find("立即更新")
    find("预览更新弹窗",False)
    print("Both preview actions returned to About")
