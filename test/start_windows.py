"""Starts the packaged app the way people do: with a damaged settings file, and
twice. The second copy has to go again and leave the first one running.

usage: python test/start_windows.py <scrawl.exe>
"""
import ctypes, os, subprocess, sys, tempfile, time

EXE = os.path.abspath(sys.argv[1])
profile = tempfile.mkdtemp(prefix="scrawl-start-")
with open(os.path.join(profile, "settings.json"), "w", encoding="utf-8") as f:
    f.write('{"color": "#ff00')
env = {**os.environ, "SCRAWL_PROFILE": profile}
failures = 0


def check(name, ok, detail=""):
    global failures
    failures += not ok
    print(("PASS " if ok else "FAIL ") + name, detail, flush=True)


def hanging_out():
    """how far the window reaches over the edges of the part of the screen that is free, in pixels"""
    ask = "(Get-Process scrawl | Where-Object { $_.MainWindowHandle -ne 0 })[0].MainWindowHandle"
    handle = int(subprocess.run(["powershell", "-NoProfile", "-Command", ask], capture_output=True, text=True).stdout)
    window, room = (ctypes.c_long * 4)(), (ctypes.c_long * 4)()
    ctypes.windll.user32.GetWindowRect(ctypes.c_void_p(handle), window)
    ctypes.windll.user32.SystemParametersInfoW(0x30, 0, room, 0)
    print("window", list(window), "room", list(room))
    return max(room[0] - window[0], room[1] - window[1], window[2] - room[2], window[3] - room[3])


def windows():
    ask = "@(Get-Process scrawl -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 }).Count"
    return int(subprocess.run(["powershell", "-NoProfile", "-Command", ask], capture_output=True, text=True).stdout.strip() or 0)


first = subprocess.Popen([EXE], env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
try:
    end = time.time() + 60
    while time.time() < end and windows() < 1 and first.poll() is None:
        time.sleep(1)
    check("the window opens", windows() == 1)
    check("all of it is on the screen", hanging_out() <= 8)
    check("the damaged settings file is kept aside", os.path.exists(os.path.join(profile, "settings.broken.json")))
    second = subprocess.Popen([EXE], env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    try:
        code = second.wait(30)
    except subprocess.TimeoutExpired:
        second.kill()
        code = "still running"
    check("a second copy goes again", code == 0, code)
    check("the first one stays, with one window", first.poll() is None and windows() == 1)
finally:
    subprocess.run(["taskkill", "/F", "/T", "/PID", str(first.pid)], capture_output=True)
sys.exit(1 if failures else 0)
