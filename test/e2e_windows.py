"""End-to-end check of the packaged app on Windows (CI).

Runs scrawl.exe against a fake webcam clip (a 3D hand: peace sign, then a
pointing finger sweeping across), with the self test running the real "install camera" flow.
Once the app reports a stroke, captures from the "Scrawl Camera" DirectShow
device with ffmpeg and checks the magenta ink is in the stream.

usage: python test/e2e_windows.py <scrawl.exe> <ffmpeg.exe> <clip.y4m> [--no-install] [--reopen-ms N] [--flip] [--remove]
"""
import json, os, subprocess, sys, threading, time, winreg

EXE, FFMPEG, CLIP = sys.argv[1], sys.argv[2], os.path.abspath(sys.argv[3])
INSTALL = "--no-install" not in sys.argv
REOPEN_MS = sys.argv[sys.argv.index("--reopen-ms") + 1] if "--reopen-ms" in sys.argv else ""
# --layers <settings.json> <media dir>: run with a layered scene and check each layer in the stream
LAYERS = sys.argv[sys.argv.index("--layers") + 1] if "--layers" in sys.argv else ""
MEDIA = os.path.abspath(sys.argv[sys.argv.index("--layers") + 2]) if LAYERS else ""
# --flip: "flip sideways" on, so the layers must turn up mirrored in the stream
FLIP = "--flip" in sys.argv
# --remove: take the camera off the PC again at the end, through the app
REMOVE = "--remove" in sys.argv
CAMLOG = os.path.abspath("test/out/scrawlcam.log")
if os.path.exists(CAMLOG):
    os.remove(CAMLOG)
os.environ["SCRAWLCAM_LOG"] = CAMLOG
print(f"== e2e install={INSTALL} reopen_ms={REOPEN_MS or '-'} layers={bool(LAYERS)} flip={FLIP} remove={REMOVE}\n   {EXE}", flush=True)
OUT = os.path.abspath("test/out")
os.makedirs(OUT, exist_ok=True)
REPORT = os.path.join(OUT, "report.json")
if os.path.exists(REPORT):
    os.remove(REPORT)

failures = []


def check(name, ok, detail=""):
    print(("PASS " if ok else "FAIL ") + name + (("  " + str(detail)) if detail != "" else ""), flush=True)
    if not ok:
        failures.append(name)


def read_report():
    try:
        with open(REPORT, encoding="utf-8") as f:
            return json.load(f)
    except Exception:
        return None


CLSID = r"SOFTWARE\Classes\CLSID\%s\InprocServer32"
CAM_CLSID = "{F89CBED7-AE4F-4E1D-BAB8-7E6403B4F0B6}"
CAM_HOME = os.path.join(os.environ["ProgramFiles"], "Scrawl Camera")


def registered(view):
    """Where the camera's DLL is registered for the whole PC, or None."""
    try:
        with winreg.OpenKey(winreg.HKEY_LOCAL_MACHINE, CLSID % CAM_CLSID, 0, winreg.KEY_READ | view) as k:
            return winreg.QueryValueEx(k, "")[0]
    except FileNotFoundError:
        return None


VIEWS = {"x64": winreg.KEY_WOW64_64KEY, "x86": winreg.KEY_WOW64_32KEY}

# scrawl says it never goes online: ask windows for its connections the whole time
online, looks = set(), 0


def watch_network():
    global looks
    ask = ("$ids=@(Get-Process scrawl -ErrorAction SilentlyContinue).Id;"
           "Get-NetTCPConnection -ErrorAction SilentlyContinue | Where-Object { $ids -contains $_.OwningProcess -and "
           "$_.RemoteAddress -notin '127.0.0.1','::1','0.0.0.0','::' } | ForEach-Object { $_.RemoteAddress + ':' + $_.RemotePort };"
           "'pids ' + $ids.Count")
    while app.poll() is None:
        got = subprocess.run(["powershell", "-NoProfile", "-Command", ask], capture_output=True, text=True).stdout.split("\n")
        got = [g.strip() for g in got if g.strip()]
        if any(g.startswith("pids ") and g != "pids 0" for g in got):
            looks += 1
        online.update(g for g in got if not g.startswith("pids "))
        time.sleep(2)


env = dict(os.environ)
env.update({
    "SCRAWL_SELFTEST": REPORT,
    "SCRAWL_FAKE_CAMERA": CLIP,
    "SCRAWL_SELFTEST_INSTALL": "1" if INSTALL else "0",
    "SCRAWL_SELFTEST_REMOVE": "1" if REMOVE else "0",
    "SCRAWL_SELFTEST_REOPEN_MS": REOPEN_MS,
    "SCRAWL_SELFTEST_HOLD_MS": "20000",
    "SCRAWL_SELFTEST_TIMEOUT": "240",
})
settings = {
    "toggleSign": "peace", "delegate": "CPU", "color": "#ff00ff",
    "onboarded": True, "showBadge": False, "showCursor": False, "size": 12,
    "flipOutput": FLIP,
}
if LAYERS:
    with open(LAYERS, encoding="utf-8") as f:
        settings.update(json.load(f))
    env["SCRAWL_SELFTEST_MEDIA"] = MEDIA
env["SCRAWL_SELFTEST_SETTINGS"] = json.dumps(settings)
log = open(os.path.join(OUT, "app.log"), "w", encoding="utf-8")
app = subprocess.Popen([EXE], env=env, stdout=log, stderr=subprocess.STDOUT)
watcher = threading.Thread(target=watch_network, daemon=True)
watcher.start()

# wait for the app to draw a stroke
deadline = time.time() + 200
r = None
while time.time() < deadline:
    r = read_report()
    # capture once the stroke exists and the in-app install has finished
    # (the install reopens the camera sender)
    if r and r.get("ready") and (r.get("install") or not INSTALL) and (r.get("reopened") or not REOPEN_MS):
        break
    if app.poll() is not None:
        break
    time.sleep(1)
print(json.dumps(r, indent=1)[:3000] if r else "no report", flush=True)
check("app drew a stroke", bool(r and r.get("ready")), r and {k: r.get(k) for k in ("strokes", "points", "toggles", "poses", "elapsed")})
print("install:", r and r.get("install"), flush=True)
time.sleep(1.5)
r2 = read_report()
print("vcam before capture:", r2 and r2.get("vcam"), flush=True)

if r and r.get("ready"):
    # capture what Discord would see
    png = os.path.join(OUT, "vcam.png")
    # a fixed frame count: on a cpu-only runner the app sends well under 30 fps,
    # so a duration-based capture can outlive the app and end on the placeholder
    cap = subprocess.run([FFMPEG, "-v", "error", "-y", "-f", "dshow", "-i", "video=Scrawl Camera", "-frames:v", "12",
                          "-update", "1", png], capture_output=True, text=True, timeout=60)
    if cap.returncode != 0:
        print(cap.stderr)
    check("captured from Scrawl Camera", os.path.exists(png))
    if os.path.exists(png):
        raw = subprocess.run([FFMPEG, "-v", "error", "-i", png, "-f", "rawvideo", "-pix_fmt", "rgb24", "-"],
                             capture_output=True).stdout
        magenta = sum(1 for i in range(0, len(raw) - 2, 3) if raw[i] > 200 and raw[i + 1] < 90 and raw[i + 2] > 200)
        check("ink is visible in the virtual camera", magenta > 1500, f"{magenta} magenta px")
        wall = sum(1 for i in range(0, len(raw) - 2, 3) if min(raw[i:i + 3]) > 80 and max(raw[i:i + 3]) - min(raw[i:i + 3]) < 60)
        if not LAYERS:
            check("camera picture is in the stream", wall > 300000, f"{wall} px of wall")
        if LAYERS:
            W, H = 1280, 720
            def px(x, y):
                i = (int(y) * W + int(x)) * 3
                return raw[i], raw[i + 1], raw[i + 2]
            def region(x0, y0, x1, y1, pred):
                n = hits = 0
                for y in range(int(y0), int(y1), 3):
                    for x in range(int(x0), int(x1), 3):
                        n += 1
                        hits += 1 if pred(*px(x, y)) else 0
                return hits / max(1, n)
            # where a layer placed at x in the preview lands in the stream
            sx = (lambda x: W - x) if FLIP else (lambda x: x)
            def around(cx, cy, hw, hh, pred):
                return region(sx(cx) - hw, cy - hh, sx(cx) + hw, cy + hh, pred)
            green = lambda r, g, b: r < 70 and g > 200 and b < 70
            frac = region(0, 0, W, H, green)
            check("background removed (green layer shows through)", frac > 0.3, f"{frac:.0%} green")
            blue = px(sx(0.88 * W), 0.16 * H)
            check("image layer at its spot", blue[2] > 200 and blue[0] < 60 and blue[1] < 60, blue)
            vid = around(0.12 * W, 0.16 * H, 100, 45, lambda r, g, b: not green(r, g, b))
            check("video layer is drawn", vid > 0.7, f"{vid:.0%}")
            gif = around(0.12 * W, 0.84 * H, 90, 60, lambda r, g, b: not green(r, g, b))
            check("gif layer is drawn", gif > 0.7, f"{gif:.0%}")
            mp4 = around(0.88 * W, 0.84 * H, 100, 45, lambda r, g, b: not green(r, g, b))
            check("mp4 video layer is drawn", mp4 > 0.7, f"{mp4:.0%}")
            cam2 = around(0.62 * W, 0.16 * H, 80, 50, lambda r, g, b: not green(r, g, b))
            check("second camera layer is drawn", cam2 > 0.7, f"{cam2:.0%}")
            scr = around(0.36 * W, 0.16 * H, 80, 50, lambda r, g, b: not green(r, g, b))
            check("screen capture layer is drawn", scr > 0.7, f"{scr:.0%}")
            orange = sum(1 for i in range(0, len(raw) - 2, 3) if raw[i] > 220 and 100 < raw[i + 1] < 175 and raw[i + 2] < 70)
            check("text layer is drawn", orange > 300, f"{orange} orange px")

try:
    app.wait(timeout=150)
except subprocess.TimeoutExpired:
    app.kill()
log.close()
r = read_report()
check("app exited cleanly", app.returncode == 0, app.returncode)
if r:
    check("self test final report ok", r.get("final") and r.get("ok"), {k: r.get(k) for k in ("ok", "final", "errors")})
    inst = r.get("install") or {}
    if INSTALL:
        check("in-app camera install worked", inst.get("ok"), inst)
        if not REMOVE:
            for arch, view in VIEWS.items():
                at = registered(view) or ""
                check(f"{arch} camera is registered from Program Files", at.lower().startswith(CAM_HOME.lower() + "\\") and os.path.exists(at), at)
    if REMOVE:
        check("in-app camera removal worked", (r.get("remove") or {}).get("ok"), r.get("remove"))
        for arch, view in VIEWS.items():
            check(f"{arch} camera is no longer registered", registered(view) is None, registered(view) or "")
        check("the camera's folder is gone", not os.path.exists(CAM_HOME))
    vc = r.get("vcam") or {}
    check("frames were sent", (vc.get("sent") or 0) > 30, vc.get("sent"))
    if LAYERS:
        check("segmenter loaded", (r.get("segmenter") or {}).get("ready"), r.get("segmenter"))
        check("all media loaded", all(l.get("loaded") is not False for l in r.get("layers") or []), r.get("layers"))
        lives = [l for l in r.get("layers") or [] if l.get("live")]
        check("live sources running", lives and all(l["live"]["frame"] for l in lives), lives)
    print("speed on this runner:", r.get("fps"), "fps, median ms per frame", r.get("cost"), flush=True)
    check("app saw the consumer connect", vc.get("connected") or (r.get("vcamConnectedEver")), "still connected" if vc.get("connected") else "and go again")
    check("toggled on by gesture", any(t.get("on") for t in r.get("toggles", [])), r.get("toggles"))

watcher.join(15)
check("no connection to the internet", looks > 0 and not online, f"{looks} looks, {sorted(online)}")

print("\n--- scrawlcam log (deduped) ---")
if os.path.exists(CAMLOG):
    last = None
    with open(CAMLOG, encoding="utf-8", errors="replace") as f:
        for line in f:
            body = line.split("] ", 1)[-1].strip()
            key = (line.split("]")[0].split()[0], body)
            if key != last:
                print(line.rstrip())
            last = key

print("\n--- app log (tail) ---")
with open(os.path.join(OUT, "app.log"), encoding="utf-8", errors="replace") as f:
    lines = [l for l in f.read().splitlines() if "W1018" not in l and "I1018" not in l]
    print("\n".join(lines[-40:]))
print("\n%d failure(s)" % len(failures))
sys.exit(1 if failures else 0)
