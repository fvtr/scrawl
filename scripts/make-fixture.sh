#!/bin/sh
# Turns the self test's clip into the raw video Chromium's fake webcam wants.
# The clip is a 3D hand made by scripts/hand/film.mjs, 6 seconds, looping:
#   0.0-0.5s open palm (the tracker finds a hand by its palm)
#   0.5-2.1s peace sign (the self test binds the toggle to it)
#   2.1-2.8s open palm, moving
#   2.8-5.4s pointing hand sweeping across (draws a line)
#   5.4-6.0s fist
# usage: sh scripts/make-fixture.sh out.y4m
set -e
cd "$(dirname "$0")/.."
OUT="${1:-test/out/hands.y4m}"
mkdir -p "$(dirname "$OUT")"
ffmpeg -v error -y -i test/fixtures/hands.mp4 -pix_fmt yuv420p "$OUT"
echo "wrote $OUT"
