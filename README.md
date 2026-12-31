# scrawl

draw in the air with your finger, on your own webcam. discord, zoom, obs and browsers see the result as a normal camera.

<img src="docs/hi.webp" width="100%" alt="a wooden hand makes the rock sign, writes the word hi in the air with one finger, dots the i with a heart, and wipes it away with an open palm.">

| sign | does |
|---|---|
| 🤘 held for half a second | pen on. again: pen off |
| ☝️ one finger | draws |
| ✊ anything else | lifts the pen |
| 🖐 open hand | wipes |

windows 10 and 11, 64-bit. your hand is found on your own pc, and scrawl blocks its own way to the internet. google's hand finder tries to send usage numbers home once a minute; that is blocked too.

the hand up there is a 3d model in front of a fake webcam. the rest is the real app: it finds the hand in the picture, draws and wipes.

## it's a small studio too

<img src="docs/window.jpg" width="100%" alt="the scrawl window: the camera picture with the word hi, a mug sticker and a name tag, and next to it the scenes and layers.">

put pictures, gifs, videos, text, a window or a second camera in front of you, or behind you once your background is gone. drag things around in the preview, or pinch one in the air and carry it. keep a few scenes and switch between them with a key.

every gesture, layer, key and setting is in the [manual](docs/manual.md).

## get it

1. download `scrawl-x.y.z-setup.exe`, or the portable one, from the [releases](../../releases).
2. open it. the exe isn't signed, so windows may say "windows protected your pc": **more info**, then **run anyway**. SHA256SUMS.txt has the checksums.
3. in the **output** tab, press **install camera**. windows asks for admin rights once, because a camera has to be registered with the system.
4. in discord: settings, voice & video, camera, **Scrawl Camera**. restart discord if it isn't in the list yet.

closing the window leaves scrawl in the tray, so the camera keeps running. to get rid of everything, press **remove** in the output tab first, then uninstall it like any other program.

**your writing looks backwards in discord?** only to you: discord and zoom mirror your own view of yourself, and everybody else sees it the right way round. if it really is backwards for the others, there is "flip sideways" in the output tab.

## build it

```sh
npm install
npm start       # everything but the camera, which needs the DLLs from native/
npm test
```

the [workflow](.github/workflows/build.yml) builds the camera for 64-bit and 32-bit apps, and then uses all of it: a clip of the wooden hand plays as the webcam, scrawl draws, and ffmpeg opens Scrawl Camera and looks for the ink.

## credits

[mediapipe](https://ai.google.dev/edge/mediapipe/solutions/vision/hand_landmarker) by google finds the hand. the camera is a changed [softcam](https://github.com/tshino/softcam) by tshino, on microsoft's directshow classes. [koffi](https://koffi.dev) connects the two, and the type is [geist](https://vercel.com/font). their licences are in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

MIT.
