"""Steady cursor + crossfade on output, for a retimed terminal recording.

Pass 1 finds the cursor block in each frame and a cursor-free signature of the screen.
Pass 2 draws the cursor in frames where it blinked off (taking its place from the nearest
frame with the same screen), and crossfades big changes (output) while typing stays instant.
"""
import subprocess
import sys

import numpy as np

SRC, DST = sys.argv[1], sys.argv[2]
W, H = 2560, 1520
CELL = 16
CURSOR = np.array([0xF4, 0xDE, 0xDA], dtype=np.int16)
BG = np.array([0x1D, 0x1D, 0x2D], dtype=np.uint8)
TOL = 16
MIN_CURSOR_PX = 200
FADE_FRAMES = 7
BIG_CHANGE_CELLS = 24
SEARCH = 30
SAME_SCREEN = 0.6


def frames():
    p = subprocess.Popen(
        ["ffmpeg", "-v", "error", "-i", SRC, "-f", "rawvideo", "-pix_fmt", "rgb24", "-"],
        stdout=subprocess.PIPE,
    )
    size = W * H * 3
    while True:
        buf = p.stdout.read(size)
        if len(buf) < size:
            break
        yield np.frombuffer(buf, dtype=np.uint8).reshape(H, W, 3)
    p.wait()


def cursor_box(f):
    m = (np.abs(f.astype(np.int16) - CURSOR) < TOL).all(axis=2)
    if m.sum() < MIN_CURSOR_PX:
        return None
    ys, xs = np.nonzero(m)
    return (ys.min(), ys.max() + 1, xs.min(), xs.max() + 1)


def signature(f, box):
    g = f.mean(axis=2)
    if box:
        y0, y1, x0, x1 = box
        g = g.copy()
        g[max(0, y0 - 6):y1 + 6, max(0, x0 - 6):x1 + 6] = BG.mean()
    return g.reshape(H // CELL, CELL, W // CELL, CELL).mean(axis=(1, 3))


print("pass 1", file=sys.stderr)
boxes, sigs = [], []
for f in frames():
    b = cursor_box(f)
    boxes.append(b)
    sigs.append(signature(f, b))
n = len(boxes)


def fill_box(i):
    if boxes[i]:
        return None
    for d in range(1, SEARCH + 1):
        for j in (i - d, i + d):
            if 0 <= j < n and boxes[j] and np.abs(sigs[j] - sigs[i]).mean() < SAME_SCREEN:
                return boxes[j]
    return None


fills = [fill_box(i) for i in range(n)]
big = [False] + [
    (np.abs(sigs[i] - sigs[i - 1]) > 6).sum() > BIG_CHANGE_CELLS for i in range(1, n)
]
print(f"{n} frames, {sum(1 for x in fills if x)} cursor fills, {sum(big)} fades", file=sys.stderr)

print("pass 2", file=sys.stderr)
enc = subprocess.Popen(
    ["ffmpeg", "-v", "error", "-y", "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", f"{W}x{H}",
     "-r", "30", "-i", "-", "-c:v", "ffv1", DST],
    stdin=subprocess.PIPE,
)
prev_out, fade_from, fade_i = None, None, FADE_FRAMES
for i, f in enumerate(frames()):
    cur = f
    if fills[i]:
        cur = f.copy()
        y0, y1, x0, x1 = fills[i]
        cur[y0:y1, x0:x1] = CURSOR.astype(np.uint8)
    if big[i] and prev_out is not None:
        fade_from, fade_i = prev_out, 0
    if fade_i < FADE_FRAMES:
        fade_i += 1
        t = fade_i / FADE_FRAMES
        a = t * t * (3 - 2 * t)
        out = (fade_from.astype(np.float32) * (1 - a) + cur.astype(np.float32) * a).astype(np.uint8)
    else:
        out = cur
    enc.stdin.write(out.tobytes())
    prev_out = out
enc.stdin.close()
enc.wait()
print("done", file=sys.stderr)
