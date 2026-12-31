"""CI check for scrawlcam.dll: captures from the registered "Scrawl Camera"
DirectShow device with ffmpeg and checks pixels.

usage: python test_capture.py <ffmpeg.exe> <camtest.exe>
"""
import subprocess, sys, time, os, winreg

FFMPEG, CAMTEST = sys.argv[1], sys.argv[2]
DEVICE = "video=Scrawl Camera"
failures = []


def check(name, ok, detail=""):
    print(("PASS " if ok else "FAIL ") + name + (("  " + detail) if detail else ""), flush=True)
    if not ok:
        failures.append(name)


def probe_size(path):
    out = subprocess.run([FFMPEG.replace("ffmpeg.exe", "ffprobe.exe"), "-v", "error", "-select_streams", "v",
                          "-show_entries", "stream=width,height", "-of", "csv=p=0", path],
                         capture_output=True, text=True).stdout.strip()
    w, h = out.split(",")
    return int(w), int(h)


def capture(seconds, name):
    """Capture `seconds` of video, keep the last frame as raw rgb24."""
    png = name + ".png"
    r = subprocess.run([FFMPEG, "-v", "error", "-y", "-f", "dshow", "-i", DEVICE, "-t", str(seconds),
                        "-update", "1", png], capture_output=True, text=True, timeout=seconds + 30)
    if r.returncode != 0 or not os.path.exists(png):
        print(r.stderr)
        return None
    w, h = probe_size(png)
    raw = subprocess.run([FFMPEG, "-v", "error", "-i", png, "-f", "rawvideo", "-pix_fmt", "rgb24", "-"],
                         capture_output=True).stdout
    return w, h, raw


def px(frame, x, y):
    w, h, raw = frame
    i = (int(y) * w + int(x)) * 3
    return tuple(raw[i:i + 3])


def near(c, want, tol=40):
    return all(abs(a - b) <= tol for a, b in zip(c, want))


def set_last_format(w, h):
    k = winreg.CreateKey(winreg.HKEY_CURRENT_USER, r"Software\Scrawl\Camera")
    winreg.SetValueEx(k, "Width", 0, winreg.REG_DWORD, w)
    winreg.SetValueEx(k, "Height", 0, winreg.REG_DWORD, h)
    winreg.SetValueEx(k, "FramerateMilli", 0, winreg.REG_DWORD, 30000)
    winreg.CloseKey(k)


# 1. device is listed
r = subprocess.run([FFMPEG, "-hide_banner", "-f", "dshow", "-list_devices", "true", "-i", "dummy"],
                   capture_output=True, text=True)
check("device listed", '"Scrawl Camera"' in r.stderr, "")
if failures:
    print(r.stderr)
    sys.exit(1)

# 2. no sender: placeholder at the remembered format
set_last_format(1280, 720)
f = capture(2, "placeholder")
check("placeholder captured", f is not None)
if f:
    check("placeholder is 1280x720", (f[0], f[1]) == (1280, 720), f"{f[0]}x{f[1]}")
    corner = px(f, 20, 20)
    check("placeholder background is dark", max(corner) < 40, str(corner))
    bright = sum(1 for i in range(0, len(f[2]), 3) if f[2][i] > 180)
    check("placeholder has text", bright > 500, f"{bright} bright px")

# 3. sender at the same size: exact colours and orientation
set_last_format(640, 480)
sender = subprocess.Popen([CAMTEST, "640", "480", "12"], stdout=subprocess.PIPE, text=True)
time.sleep(1.0)
f = capture(3, "pattern")
out, _ = sender.communicate(timeout=30)
print(out)
check("pattern captured", f is not None)
if f:
    check("pattern is 640x480", (f[0], f[1]) == (640, 480), f"{f[0]}x{f[1]}")
    check("top is green", near(px(f, 320, 40), (0, 255, 0)), str(px(f, 320, 40)))
    check("bottom-left is red", near(px(f, 160, 400), (255, 0, 0)), str(px(f, 160, 400)))
    check("bottom-right is blue", near(px(f, 480, 400), (0, 0, 255)), str(px(f, 480, 400)))
check("sender saw a connection", "connected=1" in out)

# 4. consumer opened first at 1280x720, sender starts later at 640x480:
#    letterboxed (960x720 centred), no restart needed
set_last_format(1280, 720)
cap = subprocess.Popen([FFMPEG, "-v", "error", "-y", "-f", "dshow", "-i", DEVICE, "-t", "7",
                        "-update", "1", "late.png"], stderr=subprocess.PIPE, text=True)
time.sleep(2.0)
# longer than any capture: one that starts slowly must not end on the placeholder
sender = subprocess.Popen([CAMTEST, "640", "480", "60"], stdout=subprocess.DEVNULL)
cap.wait(timeout=40)
sender.kill()
sender.wait()
if os.path.exists("late.png"):
    w, h = probe_size("late.png")
    raw = subprocess.run([FFMPEG, "-v", "error", "-i", "late.png", "-f", "rawvideo", "-pix_fmt", "rgb24", "-"],
                         capture_output=True).stdout
    f = (w, h, raw)
    check("late sender keeps 1280x720", (w, h) == (1280, 720), f"{w}x{h}")
    check("letterbox bar is black", max(px(f, 60, 360)) < 30, str(px(f, 60, 360)))
    check("scaled red", near(px(f, 400, 560), (255, 0, 0)), str(px(f, 400, 560)))
    check("scaled blue", near(px(f, 880, 560), (0, 0, 255)), str(px(f, 880, 560)))
    check("scaled green", near(px(f, 640, 60), (0, 255, 0)), str(px(f, 640, 60)))
else:
    print(cap.stderr.read() if cap.stderr else "")
    check("late capture", False)

# 5. sender deletes and re-creates its camera while a consumer is attached
#    (the app does this after install / output size change)
set_last_format(640, 480)
sender = subprocess.Popen([CAMTEST, "640", "480", "14", "3"], stdout=subprocess.PIPE, text=True)
time.sleep(1.0)
cap = subprocess.Popen([FFMPEG, "-v", "error", "-y", "-f", "dshow", "-i", DEVICE, "-t", "6",
                        "-update", "1", "recreate_attached.png"], stderr=subprocess.PIPE, text=True)
cap.wait(timeout=40)
out, _ = sender.communicate(timeout=30)
print(out)
check("re-create succeeded", "recreated=1" in out)
if os.path.exists("recreate_attached.png"):
    w, h = probe_size("recreate_attached.png")
    raw = subprocess.run([FFMPEG, "-v", "error", "-i", "recreate_attached.png", "-f", "rawvideo", "-pix_fmt", "rgb24", "-"],
                         capture_output=True).stdout
    f = (w, h, raw)
    check("attached consumer follows the re-created camera", near(px(f, 160, 400), (255, 0, 0)), str(px(f, 160, 400)))
else:
    check("recreate attached capture", False)

# 6. consumer opens only after the sender re-created its camera
sender = subprocess.Popen([CAMTEST, "640", "480", "14", "1.5"], stdout=subprocess.PIPE, text=True)
time.sleep(3.0)
f = capture(3, "recreate_after")
out, _ = sender.communicate(timeout=30)
print(out)
check("re-create succeeded (2)", "recreated=1" in out)
check("new consumer sees the re-created camera", f is not None and near(px(f, 160, 400), (255, 0, 0)), f and str(px(f, 160, 400)))

print("\n%d failure(s)" % len(failures))
sys.exit(1 if failures else 0)
