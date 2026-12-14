# A 16x16 GIF palette: the Catppuccin Mocha colours the shell uses, each blended with the background.
import sys
BG = (0x1d, 0x1d, 0x2d)
BASE = ["cdd6f4", "bac2de", "a6adc8", "9399b2", "7f849c", "6c7086", "585b70", "94e2d5",
        "f38ba8", "f9e2af", "89b4fa", "a6e3a1", "f5e0dc", "fab387", "cba6f7", "89dceb", "ffffff"]
LEVELS = [0.2, 0.4, 0.6, 0.8, 1.0]
cols = [BG]
for h in BASE:
    c = tuple(int(h[i:i + 2], 16) for i in (0, 2, 4))
    for a in LEVELS:
        cols.append(tuple(round(BG[k] * (1 - a) + c[k] * a) for k in range(3)))
cols = cols[:256] + [BG] * (256 - len(cols))
sys.stdout.buffer.write(b"P6 16 16 255\n" + bytes(v for c in cols for v in c))
