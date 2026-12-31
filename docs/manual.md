# scrawl, the long version

the short one is the [readme](../README.md).

## gestures

| sign | does |
| --- | --- |
| 🤘 hold rock (default) | start / stop drawing. Pick a different sign in **gestures** |
| ☝️ point with one finger | draw |
| ✊ any other pose | lift the pen and move without drawing |
| 🖐 open palm | erase |

You can also switch to **pinch to draw**, bind a **clear** sign (fist, thumbs down, ...), limit drawing to your left or right hand, or track two hands.

## scenes and layers

The **scene** tab is the editor. Everything you see in the preview is a layer, front to back:

| layer | what it is |
| --- | --- |
| picture | png, jpg, webp, svg, or an animated gif / webp / apng |
| video | mp4, webm, mov. loops; speed, pause and (local-only) sound in its settings |
| text | font, size, colour, outline, background box, shadow. `{time}` and `{date}` update live |
| screen | a whole screen or one window, picked from thumbnails |
| camera 2 | another webcam or capture card |
| color | a solid block, for bars, backgrounds or a "brb" card |
| camera | your webcam. starts locked so you don't drag it by accident; unlock it to make a picture-in-picture |
| ink | your drawing. move it in the list to put stickers above or below it |

- Add things with the tiles, **drag files onto the preview**, or **paste** with ctrl+v.
- In the preview: click to select, drag to move (it snaps to the centre and the edges), drag a corner to resize, drag the dot to rotate. Shift stretches freely / rotates in 15° steps. Arrow keys nudge, Delete removes (with undo), Ctrl+D duplicates, Ctrl+[ and Ctrl+] move a layer back or forward.
- Every layer has opacity and a blend mode, and all but ink and text can have rounded corners. Pictures, videos, screens, text and camera 2 also have brightness, contrast, saturation, hue and blur; the webcam has its own in the **camera** tab.
- **Background**: select the camera layer and choose **blur** or **remove**. A removed background shows whatever is under the camera layer, so **virtual background...** just puts a picture underneath and switches remove on.
- **Pinch to grab**: while drawing is on, pinch your thumb and index finger over a sticker to move it with your hand.
- **Scenes**: keep several setups (say "main" and "brb") and switch with the chips or **ctrl + alt + 1-9**, with an optional crossfade (app tab).

Pictures and videos you add are copied into scrawl's own folder, so scenes keep working if you move or delete the originals.

## hotkeys

These work even while Discord or a game has focus. Change them in the **app** tab.

| | default |
| --- | --- |
| start / stop drawing | ctrl + alt + d |
| clear | ctrl + alt + x |
| undo | ctrl + alt + z |
| switch scene | ctrl + alt + 1 ... 9 |

Inside the scrawl window, ctrl+z / ctrl+shift+z also undo and redo.

## settings

- **scene:** scenes, layers and their properties (above)
- **draw:** brush (pen, neon, marker, dots, rainbow), size, opacity, smoothing, speed thinning, dark outline, fade out (ink disappears after a few seconds), eraser size, whether ink follows the camera layer or spans the whole frame
- **gestures:** toggle sign + hold time, pen trigger, pinch to grab, lift trim, clear sign, drawing hand, one or two hands, detection confidence, gpu / cpu tracking
- **camera:** which webcam, capture size and fps, mirror, looks, brightness, contrast, saturation, zoom, pan
- **output:** virtual camera on/off, flip sideways, output size and fps, whether viewers see your cursor and the "drawing" badge, hand skeleton in the preview
- **app:** global hotkeys, scene hotkeys and crossfade, keep running in the tray, gesture guide

**Mirror camera is on by default** so writing in the air reads correctly; text and pictures are never flipped in the preview. What the preview shows is what other people get. Discord and Zoom mirror only your own view of yourself, so there your writing looks backwards to you and right to everybody else. **Flip sideways** in the output tab turns the whole frame around on its way to Scrawl Camera (camera, ink, text, pictures, everything). It is off by default; up to 0.2.1 it was called "flip for discord" and was on, and a setting you already have stays as it is.

## troubleshooting

- **Scrawl Camera doesn't show up in Discord:** install it from the output tab, then restart Discord.
- **"camera is off" card in Discord:** scrawl isn't running or "send to virtual camera" is off.
- **The picture stays small or soft after you changed the output size:** Discord keeps the size it opened the camera with. Switch the camera off and on in Discord.
- **"camera is busy" in scrawl:** another app has your webcam. Close it, or pick a different webcam in the camera tab. Don't pick Scrawl Camera as scrawl's own input.
- **Your hand isn't found, or the signs aren't recognised:** come closer. An open hand should be about a third of the picture high; further away, the fingers read as folded. Show your open hand first, then make the sign. Light from the front helps.
- **Random things get drawn:** raise detection confidence, or set the drawing hand.
- **Lines are shaky / laggy:** raise / lower smoothing.
- **Background removal looks rough:** raise edge softness on the camera layer, and light yourself from the front. It runs on the gpu; if it can't, it falls back to the cpu automatically.
- **A screen layer says "capture ended":** the window was closed. Select the layer and pick it again.
- **Uninstalling:** press **remove** in the output tab first, then uninstall scrawl from Windows settings. The uninstaller leaves the camera where it is. If you forgot, install scrawl again, press **remove**, and uninstall.

## how the camera and the tests work

The virtual camera is [`native/`](../native): a fork of [tshino/softcam](https://github.com/tshino/softcam) (MIT) built with CMake for x64 and Win32. The fork renames the device to Scrawl Camera with its own CLSID, keeps it openable while scrawl is closed (placeholder frame, remembered format), adds an RGBA send path so the app can hand over canvas pixels directly, and letterboxes when the sender's size changes under an open consumer.

CI (`.github/workflows/build.yml`, windows-latest) builds and registers both DLLs, captures from the device with ffmpeg to check colours, orientation and scaling, then runs the packaged app against a fake webcam clip (peace sign, then a pointing hand), runs the in-app camera install from a folder with spaces, quotes and umlauts in its name, and checks the drawn ink arrives in Scrawl Camera. It also takes the camera out again, looks for connections to the internet while scrawl runs, and starts the app with a damaged settings file and a second time. A layered run (`test/scene-fixture.mjs e2e`) puts a removed background over a green layer plus a picture, gif, webm, mp4, second camera, screen capture and text at known spots, and checks each one in the captured stream. Tags `v*` publish the setup and portable exes with their SHA-256 sums.
