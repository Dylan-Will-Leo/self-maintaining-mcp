#!/usr/bin/env bash
# Edits a raw recording of scripts/demo.tape into the README's GIF and one clip per command.
# Needs ffmpeg and uv. See plans/PIPELINE/DEMO.md "Editing the recording".
#
#   scripts/demo-edit/edit.sh <raw.mp4>
#
# The cut points below are for the 2026-12-13 take: re-measure them for a new take.
set -euo pipefail

RAW="${1:?usage: edit.sh <raw.mp4>}"
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

# Seconds in the raw recording: factory starts working, then prints its summary.
FACTORY_RUN=16.4
SUMMARY=123.2
END=128.1
TYPING_SPEED=1.3
FACTORY_SPEED=15
HOLD=1.2
# Frames in the edit where each command's clip starts: just before it is typed.
CLIP_STARTS=(0 83 187 309)
CLIP_NAMES=(1-launch 2-spec 3-adapt 4-factory)
GIF_WIDTH=1280
GIF_FPS=15
MAX_GIF_BYTES=$((2 * 1024 * 1024))

echo "retiming"
ffmpeg -v error -y -i "$RAW" -filter_complex "[0:v]split=3[a][b][c];\
[a]trim=0:${FACTORY_RUN},setpts=(PTS-STARTPTS)/${TYPING_SPEED}[A];\
[b]trim=${FACTORY_RUN}:${SUMMARY},setpts=(PTS-STARTPTS)/${FACTORY_SPEED}[B];\
[c]trim=${SUMMARY}:${END},setpts=PTS-STARTPTS,tpad=stop_mode=clone:stop_duration=${HOLD}[C];\
[A][B][C]concat=n=3:v=1,fps=30,format=rgb24[v]" -map "[v]" -c:v ffv1 "$WORK/retimed.mkv"

echo "steadying the cursor and fading in output"
uv run --quiet --with numpy python "$HERE/steady-cursor.py" "$WORK/retimed.mkv" "$WORK/edit.mkv"

echo "clips"
mkdir -p "$ROOT/docs/demo"
for i in "${!CLIP_NAMES[@]}"; do
  start=${CLIP_STARTS[$i]}
  end=${CLIP_STARTS[$((i + 1))]:-999999}
  ffmpeg -v error -y -i "$WORK/edit.mkv" \
    -vf "trim=start_frame=${start}:end_frame=${end},setpts=PTS-STARTPTS,format=yuv420p" \
    -c:v libx264 -preset slow -crf 18 -tune animation -movflags +faststart "$ROOT/docs/demo/${CLIP_NAMES[$i]}.mp4"
done

echo "gif"
DURATION=$(ffprobe -v error -show_entries format=duration -of csv=p=0 "$WORK/edit.mkv")
python3 "$HERE/palette.py" > "$WORK/palette.ppm"
ffmpeg -v error -y -i "$WORK/edit.mkv" -i "$WORK/palette.ppm" -filter_complex "\
[0:v]fade=in:st=0:d=0.4:color=0x1d1d2d,fade=out:st=$(echo "$DURATION - 0.9" | bc):d=0.9:color=0x1d1d2d,\
fps=${GIF_FPS},scale=${GIF_WIDTH}:-2:flags=lanczos[v];[v][1:v]paletteuse=dither=none:diff_mode=rectangle" \
  "$ROOT/docs/demo.gif"

SIZE=$(wc -c < "$ROOT/docs/demo.gif")
if (( SIZE > MAX_GIF_BYTES )); then
  echo "docs/demo.gif is $SIZE bytes, over 2 MB: lower GIF_FPS or GIF_WIDTH" >&2
  exit 1
fi
echo "wrote docs/demo.gif ($SIZE bytes) and docs/demo/*.mp4"
