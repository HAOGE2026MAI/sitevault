import { build, context } from 'esbuild';
import { cp, mkdir, readFile, rm } from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';

const root = process.cwd();
const dist = path.join(root, 'dist');
const watch = process.argv.includes('--watch');

const entryPoints = [
  { in: 'src/background.js', out: 'background' },
  { in: 'src/ui/popup.js', out: 'ui/popup' },
  { in: 'src/ui/manager.js', out: 'ui/manager' },
  { in: 'src/content/autofill.js', out: 'content/autofill' },
];

const buildOptions = {
  entryPoints,
  bundle: true,
  format: 'iife',
  platform: 'browser',
  target: ['chrome116'],
  outdir: dist,
  outExtension: { '.js': '.js' },
  alias: {
    crypto: path.join(root, 'src/shims/crypto.cjs'),
  },
  define: {
    'process.env.NODE_ENV': '"production"',
  },
  legalComments: 'none',
  logLevel: 'info',
  sourcemap: watch ? 'inline' : false,
  minify: false,
};

async function copyStatic() {
  await mkdir(path.join(dist, 'ui'), { recursive: true });
  await mkdir(path.join(dist, 'icons'), { recursive: true });
  await cp(path.join(root, 'src/ui/popup.html'), path.join(dist, 'ui/popup.html'));
  await cp(path.join(root, 'src/ui/manager.html'), path.join(dist, 'ui/manager.html'));
  await cp(path.join(root, 'src/ui/ui.css'), path.join(dist, 'ui/ui.css'));
  await cp(path.join(root, 'src/ui/popup.css'), path.join(dist, 'ui/popup.css'));
  await cp(path.join(root, 'src/ui/manager.css'), path.join(dist, 'ui/manager.css'));
  await cp(path.join(root, 'manifest.json'), path.join(dist, 'manifest.json'));
  await cp(path.join(root, 'assets/icons'), path.join(dist, 'icons'), { recursive: true });
  await cp(path.join(root, 'assets/logos'), path.join(dist, 'assets/logos'), { recursive: true });
  for (const file of ['LICENSE', 'THIRD_PARTY_NOTICES.md']) {
    try {
      await cp(path.join(root, file), path.join(dist, file));
    } catch {
      // Optional files; the extension still loads without them.
    }
  }
}

async function reportSize() {
  const manifest = JSON.parse(await readFile(path.join(dist, 'manifest.json'), 'utf8'));
  console.log(`\n  ${manifest.name} v${manifest.version} → dist/`);
}

async function run() {
  await rm(dist, { recursive: true, force: true });
  await copyStatic();
  if (watch) {
    const ctx = await context(buildOptions);
    await ctx.watch();
    console.log('watching for changes…');
    return;
  }
  await build(buildOptions);
  await reportSize();
}

run().catch((error) => {
  console.error(error);
  process.exit(1);
});
