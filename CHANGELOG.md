# changelog

## 0.2.2

- **flip for discord is off by default now, and called "flip sideways".** discord mirrors only your own view of yourself, so with the flip on everybody else saw your writing backwards. if you had 0.2.1, look at the switch in the output tab: your old setting stays
- **the camera is installed safely.** its files go to program files, checked and written by the part that has admin rights. before, they lay in a folder any program could change. press **update driver** in the output tab once
- installing the camera works from folders and user names with spaces, quotes and letters like é
- no camera, a refused one or an unplugged one: pictures, text and scenes keep going, scrawl says what is wrong and carries on when the camera is back
- a damaged settings file no longer stops the app. it is kept as settings.broken.json
- a hand that opens for a moment on its way to another sign wipes nothing
- the eraser is as big as your palm and the pen a bit thicker, on a fresh install. your old sizes stay
- undo and clear in the middle of a line do what you expect
- half transparent and fading lines are smooth: no more beads where their pieces overlap. long neon lines and undo after a lot of drawing are quick
- the start button is no longer cut off in the smallest window, and the window no longer opens larger than the screen
- empty and broken files say so, huge pictures no longer eat the memory, videos you can't see are paused
- svg pictures open. before, every svg said "couldn't open"
- the spell checker is off: on windows it would have downloaded dictionaries. web requests are blocked altogether now
- a file dropped next to the preview can't replace the window any more
- the release comes with SHA256SUMS.txt
- electron 45

## 0.2.1

- **flip for discord** (output tab, on by default): discord mirrors your camera, so scrawl now flips the whole frame (camera, ink, text, pictures, videos, everything) on its way to scrawl camera. discord's flip turns it back, so writing and text read the right way round, same as scrawl's preview. the preview and snapshots aren't flipped. if the people watching see writing backwards, switch it off.

**download:** `scrawl-0.2.1-setup.exe` installs or updates, `scrawl-0.2.1-portable.exe` runs without installing. no camera driver update needed.

## 0.2.0

scrawl is now a full camera editor: your output is a stack of layers you arrange right in the preview.

- **layers**: pictures (png, jpg, webp, svg, and animated gif / webp / apng), videos (mp4, webm, mov), text, screen or window capture, a second camera, solid colour blocks, plus your webcam and your ink
- **drag and drop** pictures and videos onto the preview, or paste one with ctrl+v
- **edit in the preview**: click to select, drag to move (snaps to the centre and edges), corners to resize, the dot to rotate, shift for free stretch / 15° steps, arrow keys to nudge, delete, ctrl+d to duplicate, ctrl+[ / ] to reorder
- per layer: opacity, blend mode, rounded corners, flip, brightness, contrast, saturation, hue, blur
- **text**: fonts, weight, size, colour, outline, background box, shadow, alignment, live {time} and {date}
- **video**: loop, speed, play / pause, optional sound on your pc
- **background**: blur it or remove it behind you (on-device person segmentation). removed backgrounds show the layers below, so any picture or video becomes a virtual background in one click
- the webcam can be a resizable picture-in-picture box; ink can follow it or span the whole frame
- **pinch to grab**: while drawing, pinch over a sticker to move it with your hand
- **scenes**: build several setups (main, brb, ...) and switch with ctrl+alt+1 to 9, with an optional crossfade
- the preview now shows exactly what discord gets. "mirror camera" replaces the two mirror switches, and text and pictures are never flipped
- imported files are copied into scrawl's own folder, so scenes keep working if you move the originals

**download:** `scrawl-0.2.0-setup.exe` installs or updates, `scrawl-0.2.0-portable.exe` runs without installing. if you installed scrawl camera with 0.1.0, it keeps working; the output tab offers a one-click driver update.

## 0.1.0

first release.

- draw in the air with your index finger, tracked from your webcam (mediapipe hands, runs offline)
- hold a hand sign to start or stop drawing: rock (default), love you, peace, shaka, finger gun, ok, thumbs up or thumbs down
- open palm erases, optional clear sign, pinch mode, left/right hand filter, two-hand tracking
- brushes: pen, neon, marker, dots, rainbow. size, opacity, smoothing, speed thinning, dark outline, fade out
- camera: device, capture size and fps, mirror preview / output separately, background (camera, dimmed, black, whiteboard, green screen), looks, brightness, contrast, saturation, zoom and pan
- **Scrawl Camera**: a built-in windows virtual camera (64 and 32-bit) so discord, obs, zoom and browsers can use scrawl as a webcam. one-click install from the output tab
- global hotkeys (ctrl+alt+d / x / z by default), tray icon, keeps streaming while hidden
- undo / redo / clear, png snapshots to pictures\scrawl

**download:** `scrawl-0.1.0-setup.exe` installs it, `scrawl-0.1.0-portable.exe` runs without installing.
