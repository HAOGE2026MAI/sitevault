#!/usr/bin/env python3
"""Fill the remaining preset logos from direct site assets and Simple Icons.

Raster images go straight to assets/logos/<id>.png. SVGs are saved to
assets/logos/svg/<id>.svg for scripts/svg-to-logo.mjs to rasterize.
"""

import io
import sys
from pathlib import Path

import requests
from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / 'assets' / 'logos'
SVG_OUT = OUT / 'svg'
UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/124 Safari/537.36'
HEADERS = {'User-Agent': UA, 'Accept': 'image/*,*/*;q=0.8'}

RASTER = {
    'google': ['https://cdn.simpleicons.org/google/4285F4'],
    'gmail': ['https://cdn.simpleicons.org/gmail/EA4335'],
    'microsoft': ['https://www.microsoft.com/favicon.ico'],
    'azure': ['https://azure.microsoft.com/favicon.ico'],
    'huaweicloud': ['https://www.huaweicloud.com/favicon.ico'],
    'stackoverflow': ['https://cdn.sstatic.net/Sites/stackoverflow/Img/favicon.ico'],
    'reddit': ['https://www.redditstatic.com/desktop2x/img/favicon/favicon-32x32.png'],
    'huawei': ['https://www.huawei.com/favicon.ico'],
    'pinduoduo': ['https://www.pinduoduo.com/favicon.png'],
    'baidupan': ['https://pan.baidu.com/static/images/favicon.ico'],
    'rail12306': ['https://www.12306.cn/index/images/favicon.ico'],
    'tencentdocs': ['https://docs.idqqimg.com/tim/docs/desktop/favicon.ico'],
    'npm': ['https://cdn.simpleicons.org/npm/CB3837'],
    'vultr': ['https://cdn.simpleicons.org/vultr/007BFC'],
    'namecheap': ['https://cdn.simpleicons.org/namecheap/DE3723'],
    'discord': ['https://cdn.simpleicons.org/discord/5865F2'],
    'telegram': ['https://cdn.simpleicons.org/telegram/26A5E4'],
    'facebook': ['https://cdn.simpleicons.org/facebook/1877F2'],
    'instagram': ['https://cdn.simpleicons.org/instagram/E4405F'],
    'x': ['https://cdn.simpleicons.org/x/000000'],
    'dropbox': ['https://cdn.simpleicons.org/dropbox/0061FF'],
    'proton': ['https://cdn.simpleicons.org/protonmail/6D4AFF'],
    'battlenet': ['https://cdn.simpleicons.org/battledotnet/148EFF'],
    'playstation': ['https://cdn.simpleicons.org/playstation/003791'],
}

SVG = {
    'outlook': 'https://static2.sharepointonline.com/files/fabric/assets/brand-icons/product/svg/outlook_48x1.svg',
    'onedrive': 'https://static2.sharepointonline.com/files/fabric/assets/brand-icons/product/svg/onedrive_48x1.svg',
}


def rasterize(data):
    img = Image.open(io.BytesIO(data))
    if getattr(img, 'n_frames', 1) > 1:
        img.seek(0)
    img.load()
    if img.mode not in ('RGBA', 'LA'):
        img = img.convert('RGBA')
    canvas = Image.new('RGBA', (64, 64), (0, 0, 0, 0))
    img.thumbnail((64, 64), Image.LANCZOS)
    canvas.alpha_composite(img, ((64 - img.width) // 2, (64 - img.height) // 2))
    return canvas


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    SVG_OUT.mkdir(parents=True, exist_ok=True)
    ok, failed = [], []
    for preset_id, urls in RASTER.items():
        saved = False
        for url in urls:
            try:
                response = requests.get(url, headers=HEADERS, timeout=(5, 15))
                if response.status_code >= 400 or len(response.content) < 70:
                    continue
                rasterize(response.content).save(OUT / f'{preset_id}.png', 'PNG', optimize=True)
                ok.append(preset_id)
                saved = True
                break
            except Exception:
                continue
        if not saved:
            failed.append(preset_id)

    for preset_id, url in SVG.items():
        try:
            response = requests.get(url, headers=HEADERS, timeout=(5, 15))
            if response.status_code >= 400:
                failed.append(preset_id)
                continue
            (SVG_OUT / f'{preset_id}.svg').write_bytes(response.content)
            ok.append(preset_id)
        except Exception:
            failed.append(preset_id)

    print('ok:', len(ok), 'failed:', failed)
    sys.exit(1 if failed else 0)


if __name__ == '__main__':
    main()
