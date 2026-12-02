#!/usr/bin/env python3
"""One-off: download favicons for the built-in preset catalog.

Images are data only (never executed). Output goes to assets/logos/<id>.png and
a JSON manifest is printed for wiring into src/lib/presets.js.
"""

import io
import json
import re
import sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from urllib.parse import urljoin, urlparse

import requests
from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / 'assets' / 'logos'
PRESETS = JSON_ROW = None
UA = (
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 '
    '(KHTML, like Gecko) Chrome/124.0 Safari/537.36'
)
HEADERS = {'User-Agent': UA, 'Accept': 'image/*,*/*;q=0.8'}


def candidates(domain, url):
    host = urlparse(url).hostname or domain
    roots = []
    for item in (host, domain):
        if item and item not in roots:
            roots.append(item)
    urls = []
    for root in roots:
        urls.extend(
            [
                f'https://{root}/favicon.ico',
                f'https://{root}/favicon.png',
                f'https://{root}/apple-touch-icon.png',
                f'https://{root}/apple-touch-icon-precomposed.png',
            ]
        )
    return urls


def biggest_image(data):
    img = Image.open(io.BytesIO(data))
    if getattr(img, 'n_frames', 1) > 1:
        img.seek(0)
    img.load()
    if img.mode not in ('RGBA', 'LA'):
        img = img.convert('RGBA')
    return img


def icon_from_html(domain):
    for page in (f'https://{domain}/',):
        try:
            response = requests.get(page, headers=HEADERS, timeout=(5, 12), allow_redirects=True)
            if response.status_code >= 400:
                continue
            html = response.text[:400000]
            links = re.findall(
                r'<link[^>]+rel=["\'][^"\']*icon[^"\']*["\'][^>]*href=["\']([^"\']+)["\']',
                html,
                flags=re.I,
            )
            links += re.findall(
                r'<link[^>]+href=["\']([^"\']+)["\'][^>]+rel=["\'][^"\']*icon[^"\']*["\']',
                html,
                flags=re.I,
            )
            for link in links:
                try:
                    target = urljoin(page, link)
                    data = requests.get(target, headers=HEADERS, timeout=(5, 10)).content
                    return biggest_image(data)
                except Exception:
                    continue
        except Exception:
            continue
    return None


def fetch_one(row):
    preset_id = row['id']
    target = OUT / f'{preset_id}.png'
    best = None
    for candidate in candidates(row['domain'], row['url']):
        try:
            response = requests.get(candidate, headers=HEADERS, timeout=(5, 10), allow_redirects=True)
            if response.status_code >= 400 or len(response.content) < 70:
                continue
            img = biggest_image(response.content)
            if best is None or img.width * img.height > best.width * best.height:
                best = img
        except Exception:
            continue
    if best is None:
        best = icon_from_html(row['domain'])
    if best is None:
        return preset_id, False

    canvas = Image.new('RGBA', (64, 64), (0, 0, 0, 0))
    best.thumbnail((64, 64), Image.LANCZOS)
    canvas.alpha_composite(best, ((64 - best.width) // 2, (64 - best.height) // 2))
    canvas.save(target, 'PNG', optimize=True)
    return preset_id, True


def main():
    rows = json.loads(Path(sys.argv[1]).read_text(encoding='utf-8'))
    OUT.mkdir(parents=True, exist_ok=True)
    ok, failed = [], []
    with ThreadPoolExecutor(max_workers=6) as pool:
        for preset_id, success in pool.map(fetch_one, rows):
            (ok if success else failed).append(preset_id)
    print(json.dumps({'ok': ok, 'failed': failed}, ensure_ascii=False, indent=2))


if __name__ == '__main__':
    main()
