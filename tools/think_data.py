# Kami's thinking animation: the orb GIF → ASCII glyph frames (same reading as ascii_ref.py: brightness, peak,
# structure-tensor line direction, bright speckles), on a grid with monospace cell proportions.
import sys, gzip, base64, json
import numpy as np
from PIL import Image, ImageSequence
SRC, OUT = sys.argv[1], sys.argv[2]
COLS, ROWS = 120, 66
RAMP = " .`':;-~+=*xo#%@"          # the eye's ramp (kami-eye.js)
GLYPHS = RAMP + "-\\|/"
gi = {c: i for i, c in enumerate(GLYPHS)}
REF = " .:+*#@"                    # ascii_ref.py's ramp
frames = [np.asarray(f.convert("L"), float) for f in ImageSequence.Iterator(Image.open(SRC))][:36]
H, W = frames[0].shape
ys = np.linspace(0, H, ROWS + 1).astype(int); xs = np.linspace(0, W, COLS + 1).astype(int)
def pool(a, fn):
    out = np.zeros((ROWS, COLS))
    for r in range(ROWS):
        for c in range(COLS):
            out[r, c] = fn(a[ys[r]:ys[r+1], xs[c]:xs[c+1]])
    return out
buf = bytearray()
for f in frames:
    gy, gx = np.gradient(f)
    br = pool(f, np.mean); pk = pool(f, np.max)
    jxx = pool(gx*gx, np.sum); jyy = pool(gy*gy, np.sum); jxy = pool(gx*gy, np.sum)
    ang = 0.5*np.arctan2(2*jxy, jxx-jyy)
    coh = np.sqrt((jxx-jyy)**2 + 4*jxy**2)/(jxx+jyy+1e-6)
    for r in range(ROWS):
        for c in range(COLS):
            v = br[r, c]/255
            if pk[r, c] < 90 or br[r, c] < 6: buf.append(0); continue
            if pk[r, c] > 235 and v > 0.25: g = gi["@" if v > 0.45 else "*"]
            elif coh[r, c] > 0.55 and v < 0.35:      # a thin line: one of - \ | / along it
                la = (np.degrees(ang[r, c]) % 180 + 90) % 180
                g = len(RAMP) + (0 if la < 22.5 or la >= 157.5 else 1 if la < 67.5 else 2 if la < 112.5 else 3)
            else: g = gi[REF[min(len(REF)-1, 1 + int(v*3.0*(len(REF)-1)))]]
            fill = min(255, 110 + pk[r, c]*0.6)/255
            lvl = int(round(max(0, min(1, (fill-0.43)/0.57))*7))
            buf.append((g << 3) | lvl)
gz = gzip.compress(bytes(buf), 9)
b64 = base64.b64encode(gz).decode()
js = ("// ARCHITECT — Kami's thinking orb (Dec 1): the orb GIF read into ASCII glyphs by tools/think_data.py\n"
      "// (ascii_ref.py's method). 36 frames = 3 pulses, 25 fps, gzip + base64. Each byte: glyph << 3 | level (0-7).\n"
      f"export const THINK = {json.dumps({'cols': COLS, 'rows': ROWS, 'frames': len(frames), 'fps': 25, 'glyphs': GLYPHS})};\n"
      f"export const THINK_B64 = '{b64}';\n")
open(OUT, "w").write(js)
print(len(buf), len(gz), len(js))
