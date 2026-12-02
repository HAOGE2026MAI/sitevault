import { chromium } from 'playwright';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';

const dir = path.resolve('assets/logos/svg');
const out = path.resolve('assets/logos');
const files = (await readdir(dir)).filter((name) => name.endsWith('.svg'));
if (!files.length) {
  console.log('no svg files');
  process.exit(0);
}

const browser = await chromium.launch({ channel: 'msedge', headless: true });
const page = await browser.newPage({ viewport: { width: 64, height: 64 } });

for (const file of files) {
  const svg = await readFile(path.join(dir, file), 'utf8');
  await page.setContent(
    `<style>html,body{margin:0;width:64px;height:64px;overflow:hidden;background:transparent}svg{display:block;width:64px;height:64px}</style>${svg}`
  );
  const target = path.join(out, file.replace(/\.svg$/, '.png'));
  await page.screenshot({ path: target, omitBackground: true });
  console.log('rendered', path.basename(target));
}

await browser.close();
