#!/usr/bin/env python3
"""Mask account-identifying fields in README screenshots.

Run after `npm run test:e2e`, or standalone:

    python scripts/mask-screenshots.py [output_dir]

Screenshots are produced by Playwright at fixed viewport sizes. Rectangles are
stored in pixels for those canonical sizes and scaled if the image size changes.
"""
from __future__ import annotations

import sys
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
SHOTS = ROOT / "docs" / "screenshots"

# (x1, y1, x2, y2) in pixels at the canonical screenshot size below.
RECTS: dict[str, list[tuple[int, int, int, int]]] = {
    "manager.png": [
        # account cards: titles, labels, emails/phone/recovery, TOTP codes
        (275, 158, 420, 190),  # card 01 title
        (650, 158, 840, 190),  # card 02 title
        (300, 300, 488, 325),  # card 03 title
        (380, 320, 490, 344),  # card 03 type label
        (275, 344, 565, 384),  # card 03 email / phone / recovery
        (685, 300, 825, 325),  # card 04 title
        (270, 210, 380, 242),  # card 01 code
        (640, 210, 790, 242),  # card 02 code
        (270, 394, 380, 422),  # card 03 code
        # editor fields
        (1030, 180, 1170, 204),  # name
        (1030, 330, 1195, 356),  # username
        (1030, 816, 1185, 842),  # linked email
        (1190, 816, 1365, 842),  # linked phone
    ],
    "popup.png": [
        (45, 162, 180, 190),  # card 01 title
        (26, 210, 128, 236),  # card 01 code
        (45, 258, 215, 286),  # card 02 title
        (45, 405, 325, 445),  # card 03 title + type label
        (25, 440, 365, 468),  # card 03 email / phone / recovery
    ],
    "table.png": [
        (290, 178, 450, 205),  # row 01 name + username
        (665, 178, 800, 205),  # row 01 type label
        (290, 219, 545, 246),  # row 02 name + username
        (290, 260, 415, 287),  # row 03 name
        (420, 260, 590, 287),  # row 03 username
        (650, 260, 785, 287),  # row 03 type label
        (880, 260, 1070, 287),  # row 03 linked email
        (1060, 260, 1215, 287),  # row 03 linked phone
        (1190, 260, 1280, 287),  # row 03 recovery count
        (290, 300, 525, 345),  # row 04 name + username
    ],
    "on-demand.png": [
        (295, 158, 475, 205),  # account card title + type label
        (275, 202, 565, 240),  # account card email / phone / recovery
        (1030, 180, 1365, 228),  # recovery codes textarea
        (1030, 362, 1365, 435),  # otpauth URI textarea
        (1080, 490, 1270, 516),  # current Base32 secret
        (10, 838, 240, 882),  # saved toast with account name
    ],
    "lock.png": [
        (640, 395, 750, 430),  # vault name
    ],
    "presets.png": [
        (405, 512, 482, 550),  # custom/test preset "QR Test"
        (645, 512, 740, 550),  # custom preset "我的 NAS"
    ],
    "preset-picker.png": [],
    "preset-manager.png": [
        (400, 504, 545, 540),  # custom preset row "我的 NAS"
    ],
    "preset-categories.png": [
        (400, 652, 800, 680),  # custom category "工作账号" and its id
    ],
}
# Canonical sizes used by scripts/e2e.mjs.
SIZES: dict[str, tuple[int, int]] = {
    "manager.png": (1440, 900),
    "popup.png": (392, 700),
    "table.png": (1440, 900),
    "on-demand.png": (1440, 900),
    "lock.png": (1440, 900),
    "presets.png": (1440, 900),
    "preset-picker.png": (1440, 900),
    "preset-manager.png": (1440, 900),
    "preset-categories.png": (1440, 900),
}

BLOCK = 14


def pixelate(image: Image.Image, rect: tuple[int, int, int, int], scale_x: float, scale_y: float) -> None:
    width, height = image.size
    x1, y1, x2, y2 = rect
    box = (
        max(0, round(x1 * scale_x)),
        max(0, round(y1 * scale_y)),
        min(width, round(x2 * scale_x)),
        min(height, round(y2 * scale_y)),
    )
    if box[2] <= box[0] or box[3] <= box[1]:
        return
    region = image.crop(box)
    small = region.resize(
        (max(1, region.width // BLOCK), max(1, region.height // BLOCK)),
        Image.Resampling.BILINEAR,
    )
    image.paste(small.resize(region.size, Image.Resampling.NEAREST), box[:2])


def main() -> int:
    output = Path(sys.argv[1]).resolve() if len(sys.argv) > 1 else SHOTS
    output.mkdir(parents=True, exist_ok=True)
    missing = []
    for name, rects in RECTS.items():
        source = SHOTS / name
        if not source.exists():
            missing.append(name)
            continue
        with Image.open(source) as original:
            image = original.convert("RGB")
        ref_w, ref_h = SIZES[name]
        scale_x, scale_y = image.width / ref_w, image.height / ref_h
        for rect in rects:
            pixelate(image, rect, scale_x, scale_y)
        image.save(output / name, optimize=True)
        print(f"masked {name}")
    if missing:
        print(f"missing screenshots: {', '.join(missing)}", file=sys.stderr)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
