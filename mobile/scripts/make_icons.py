"""Generate the Android launcher icons and splash screens (PIL only, no network).

Design: a signal-yellow eye inside viewfinder corners on black - the same
high-contrast palette as the app. Output goes to mobile/assets/android-res/,
which scripts/patch-android.mjs copies into android/app/src/main/res/, and the
web (PWA) icons go to frontend/icons/.

Usage:  python3 scripts/make_icons.py
"""

from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw

YELLOW = (255, 214, 10, 255)
BLACK = (0, 0, 0, 255)
OUT = Path(__file__).resolve().parent.parent / "assets" / "android-res"
SS = 4  # supersampling factor


def glyph(px: int) -> Image.Image:
    """Transparent square image of size px with the eye + viewfinder glyph."""
    n = px * SS
    im = Image.new("RGBA", (n, n), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    w = max(2, round(n * 0.07))  # stroke width
    m, L = round(n * 0.06), round(n * 0.26)  # margin, corner length
    for x0, y0, sx, sy in [(m, m, 1, 1), (n - m, m, -1, 1), (m, n - m, 1, -1), (n - m, n - m, -1, -1)]:
        d.line([(x0, y0 + sy * L), (x0, y0), (x0 + sx * L, y0)], fill=YELLOW, width=w, joint="curve")
    # eye: intersection of two large circles gives an almond shape
    eye = Image.new("L", (n, n), 0)
    r = round(n * 0.42)
    cx, cy, off = n // 2, n // 2, round(n * 0.26)
    a = Image.new("L", (n, n), 0)
    ImageDraw.Draw(a).ellipse([cx - r, cy - off - r, cx + r, cy - off + r], fill=255)
    b = Image.new("L", (n, n), 0)
    ImageDraw.Draw(b).ellipse([cx - r, cy + off - r, cx + r, cy + off + r], fill=255)
    eye.paste(255, mask=Image.fromarray(np.minimum(np.array(a), np.array(b))))
    im.paste(YELLOW, mask=eye)
    pr = round(n * 0.12)
    d.ellipse([cx - pr, cy - pr, cx + pr, cy + pr], fill=BLACK)
    hr = round(n * 0.04)
    d.ellipse([cx + pr * 0.25 - hr, cy - pr * 0.55 - hr, cx + pr * 0.25 + hr, cy - pr * 0.55 + hr], fill=YELLOW)
    return im.resize((px, px), Image.LANCZOS)


def on_background(px: int, shape: str, glyph_frac: float) -> Image.Image:
    n = px * SS
    bg = Image.new("RGBA", (n, n), (0, 0, 0, 0))
    d = ImageDraw.Draw(bg)
    if shape == "circle":
        d.ellipse([0, 0, n - 1, n - 1], fill=BLACK)
    else:
        d.rounded_rectangle([0, 0, n - 1, n - 1], radius=round(n * 0.18), fill=BLACK)
    bg = bg.resize((px, px), Image.LANCZOS)
    g = glyph(round(px * glyph_frac))
    bg.alpha_composite(g, ((px - g.width) // 2, (px - g.height) // 2))
    return bg


def main():
    densities = {"mdpi": 1, "hdpi": 1.5, "xhdpi": 2, "xxhdpi": 3, "xxxhdpi": 4}
    for name, k in densities.items():
        out = OUT / f"mipmap-{name}"
        out.mkdir(parents=True, exist_ok=True)
        legacy = round(48 * k)
        on_background(legacy, "square", 0.78).save(out / "ic_launcher.png")
        on_background(legacy, "circle", 0.66).save(out / "ic_launcher_round.png")
        fg = round(108 * k)  # adaptive icon: glyph must sit in the central 66 % safe zone
        canvas = Image.new("RGBA", (fg, fg), (0, 0, 0, 0))
        g = glyph(round(fg * 0.58))
        canvas.alpha_composite(g, ((fg - g.width) // 2, (fg - g.height) // 2))
        canvas.save(out / "ic_launcher_foreground.png")

    splash = {
        "drawable": (480, 320),
        "drawable-land-mdpi": (480, 320), "drawable-land-hdpi": (800, 480), "drawable-land-xhdpi": (1280, 720),
        "drawable-land-xxhdpi": (1600, 960), "drawable-land-xxxhdpi": (1920, 1280),
        "drawable-port-mdpi": (320, 480), "drawable-port-hdpi": (480, 800), "drawable-port-xhdpi": (720, 1280),
        "drawable-port-xxhdpi": (960, 1600), "drawable-port-xxxhdpi": (1280, 1920),
    }
    for folder, (w, h) in splash.items():
        out = OUT / folder
        out.mkdir(parents=True, exist_ok=True)
        im = Image.new("RGBA", (w, h), BLACK)
        g = glyph(round(min(w, h) * 0.38))
        im.alpha_composite(g, ((w - g.width) // 2, (h - g.height) // 2))
        im.convert("RGB").save(out / "splash.png")
    glyph(1024).save(OUT.parent / "icon-1024.png")

    # Web app / PWA icons
    web = Path(__file__).resolve().parents[2] / "frontend" / "icons"
    web.mkdir(parents=True, exist_ok=True)
    on_background(192, "square", 0.78).save(web / "icon-192.png")
    on_background(512, "square", 0.78).save(web / "icon-512.png")
    full = Image.new("RGBA", (512, 512), BLACK)  # maskable: full bleed, glyph in the 80 % safe circle
    g = glyph(330)
    full.alpha_composite(g, ((512 - g.width) // 2, (512 - g.height) // 2))
    full.save(web / "maskable-512.png")
    apple = Image.new("RGBA", (180, 180), BLACK)
    g = glyph(140)
    apple.alpha_composite(g, (20, 20))
    apple.convert("RGB").save(web / "apple-touch-icon.png")
    on_background(32, "square", 0.9).save(web / "favicon-32.png")
    print("icons written to", OUT)


if __name__ == "__main__":
    main()
