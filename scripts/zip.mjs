import AdmZip from 'adm-zip';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
process.chdir(root);

const pkg = JSON.parse(fs.readFileSync('package.json', 'utf8'));
if (!fs.existsSync('dist/manifest.json')) {
  console.error('dist/ is missing — run `npm run build` first.');
  process.exit(1);
}

const zip = new AdmZip();
zip.addLocalFolder('dist');
for (const file of ['README.md', 'LICENSE', 'THIRD_PARTY_NOTICES.md']) {
  if (fs.existsSync(file)) {
    zip.addLocalFile(file);
  }
}

fs.mkdirSync('release', { recursive: true });
const output = path.join('release', `sitevault-${pkg.version}.zip`);
zip.writeZip(output);
const size = (fs.statSync(output).size / 1024).toFixed(0);
console.log(`\n  ${output}  ·  ${size} KB  ·  ${zip.getEntries().length} files\n`);
