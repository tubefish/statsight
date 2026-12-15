"""Generate StatSight extension icons (16/48/128 px). Run: python3 scripts/make_icons.py"""
from pathlib import Path
from PIL import Image, ImageDraw

OUT = Path(__file__).resolve().parent.parent / "extension" / "icons"
OUT.mkdir(parents=True, exist_ok=True)

def icon(size):
    s = 8  # supersample for smooth edges
    n = size * s
    img = Image.new("RGBA", (n, n), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    # dark rounded tile
    d.rounded_rectangle([0, 0, n - 1, n - 1], radius=int(n * 0.24), fill=(13, 17, 23, 255))
    # gradient ss ring (teal -> sky)
    cx, cy, r = n * 0.44, n * 0.44, n * 0.27
    w = max(int(n * 0.10), s * 2)
    steps = 60
    for i in range(steps):
        t = i / (steps - 1)
        col = (int(94 + (56 - 94) * t), int(234 + (189 - 234) * t), int(212 + (248 - 212) * t), 255)
        a0, a1 = 360 * i / steps, 360 * (i + 1) / steps + 1
        d.arc([cx - r, cy - r, cx + r, cy + r], a0, a1, fill=col, width=w)
    # handle of the ss
    hx, hy = cx + r * 0.72, cy + r * 0.72
    d.line([hx, hy, n * 0.80, n * 0.80], fill=(56, 189, 248, 255), width=int(w * 1.1))
    # candle bars inside the ss (data)
    bw = r * 0.22
    for k, (h, col) in enumerate([(0.55, (63, 185, 80, 255)), (0.95, (94, 234, 212, 255)), (0.70, (248, 81, 73, 255))]):
        x = cx - r * 0.45 + k * r * 0.36
        d.rectangle([x, cy + r * 0.40 - r * h * 0.8, x + bw, cy + r * 0.40], fill=col)
    return img.resize((size, size), Image.LANCZOS)

for sz in (16, 48, 128):
    icon(sz).save(OUT / f"icon{sz}.png")
    print("wrote", OUT / f"icon{sz}.png")
