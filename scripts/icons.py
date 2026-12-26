"""Generate the Alphonso launcher and progressive web app icons with Pillow."""

from pathlib import Path
from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parents[1]
RES = ROOT / "android/app/src/main/res"


def mark(size, background=True, corner=0.22, glyph=1.0):
    side = size * 3
    image = Image.new("RGBA", (side, side))
    draw = ImageDraw.Draw(image)
    if background:
        draw.rounded_rectangle((0, 0, side - 1, side - 1), side * corner, fill="#354eeb")
    for horizontal, height in ((-0.13, 0.24), (0, 0.44), (0.13, 0.30)):
        x = side * (0.5 + horizontal * glyph)
        y = side * 0.5
        half = side * height * glyph / 2
        shift = half * 0.4
        draw.line((x - shift, y + half, x + shift, y - half), fill="white",
                  width=round(side * 0.06 * glyph))
        radius = side * 0.029 * glyph
        for dx, dy in ((-shift, half), (shift, -half)):
            draw.ellipse((x + dx - radius, y + dy - radius, x + dx + radius, y + dy + radius), fill="white")
    return image.resize((size, size), Image.Resampling.LANCZOS)


for size in (192, 512):
    mark(size).save(ROOT / f"public/icon-{size}.png")
mark(512, corner=0, glyph=0.80).save(ROOT / "public/icon-maskable.png")

for density, size in zip(("mdpi", "hdpi", "xhdpi", "xxhdpi", "xxxhdpi"), (48, 72, 96, 144, 192)):
    target = RES / f"mipmap-{density}"
    mark(size).save(target / "ic_launcher.png")
    mark(size, corner=0.5, glyph=0.88).save(target / "ic_launcher_round.png")
    mark(round(size * 2.25), background=False, glyph=0.57).save(target / "ic_launcher_foreground.png")

for file in RES.glob("drawable*/splash.png"):
    with Image.open(file) as original:
        size = original.size
    image = Image.new("RGB", size, "#f8f9fd")
    mark_size = round(min(size) * 0.18)
    image.paste(mark(mark_size), ((size[0] - mark_size) // 2, (size[1] - mark_size) // 2), mark(mark_size))
    image.save(file, optimize=True)
