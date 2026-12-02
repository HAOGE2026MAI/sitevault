"""Render the extension icons (rounded gradient tile + padlock)."""

from PIL import Image, ImageDraw
import os

BG_TOP = (99, 102, 241)
BG_BOTTOM = (139, 92, 246)
OUT_DIR = os.path.join(os.path.dirname(__file__), "..", "assets", "icons")


def gradient(size: int) -> Image.Image:
    image = Image.new("RGBA", (size, size))
    pixels = image.load()
    for y in range(size):
        t = y / max(1, size - 1)
        color = tuple(round(a + (b - a) * t) for a, b in zip(BG_TOP, BG_BOTTOM))
        for x in range(size):
            pixels[x, y] = (*color, 255)
    return image


def make_icon(size: int) -> Image.Image:
    scale = 8
    s = size * scale
    bg = Image.new("RGBA", (s, s), (0, 0, 0, 0))
    mask = Image.new("L", (s, s), 0)
    ImageDraw.Draw(mask).rounded_rectangle([0, 0, s - 1, s - 1], radius=round(s * 0.235), fill=255)
    bg.paste(gradient(s), (0, 0), mask)

    lock = Image.new("RGBA", (s, s), (0, 0, 0, 0))
    draw = ImageDraw.Draw(lock)

    # Shackle (top half of a ring); the body overlay hides the legs.
    cx, cy = s * 0.5, s * 0.455
    radius = s * 0.155
    width = round(s * 0.072)
    draw.arc(
        [cx - radius - width / 2, cy - radius - width / 2, cx + radius + width / 2, cy + radius + width / 2],
        start=180,
        end=360,
        fill=(255, 255, 255, 255),
        width=width,
    )

    # Body.
    bx0, bx1 = s * 0.255, s * 0.745
    by0, by1 = s * 0.455, s * 0.795
    draw.rounded_rectangle([bx0, by0, bx1, by1], radius=s * 0.085, fill=(255, 255, 255, 255))

    # Keyhole punched out of the body.
    kx, ky = s * 0.5, s * 0.585
    kr = s * 0.044
    draw.ellipse([kx - kr, ky - kr, kx + kr, ky + kr], fill=(0, 0, 0, 0))
    draw.polygon(
        [
            (kx - kr * 0.72, ky + kr * 0.35),
            (kx + kr * 0.72, ky + kr * 0.35),
            (kx + kr * 0.42, ky + kr * 2.1),
            (kx - kr * 0.42, ky + kr * 2.1),
        ],
        fill=(0, 0, 0, 0),
    )

    composed = Image.alpha_composite(bg, lock)
    return composed.resize((size, size), Image.LANCZOS)


def main() -> None:
    os.makedirs(OUT_DIR, exist_ok=True)
    for size in (16, 32, 48, 128):
        icon = make_icon(size)
        path = os.path.join(OUT_DIR, f"icon-{size}.png")
        icon.save(path, "PNG")
        print(f"wrote {path}")


if __name__ == "__main__":
    main()
