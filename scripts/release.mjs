#!/usr/bin/env node
import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
process.chdir(root);

const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
const semver = /^\d+\.\d+\.\d+$/;

function fail(message) {
  console.error(`\n✖ ${message}\n`);
  process.exit(1);
}

function run(command, args, options = {}) {
  console.log(`\n$ ${command} ${args.join(' ')}`);
  const result = spawnSync(command, args, { stdio: 'inherit', ...options });
  if (result.error) fail(`${command} 启动失败：${result.error.message}`);
  if (result.status !== 0) fail(`${command} ${args.join(' ')} 失败（退出码 ${result.status}）`);
}

function runNpm(args) {
  if (process.env.npm_execpath) {
    run(process.execPath, [process.env.npm_execpath, ...args]);
    return;
  }
  run(npm, args, { shell: process.platform === 'win32' });
}

function git(args, options = {}) {
  return execFileSync('git', args, { encoding: 'utf8', ...options }).trim();
}

function readJson(file) {
  return JSON.parse(readFileSync(file, 'utf8'));
}

function writeJson(file, value) {
  writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);
}

function bumpVersion(current, input) {
  if (semver.test(input)) return input;
  const [major, minor, patch] = current.split('.').map(Number);
  if (input === 'patch') return `${major}.${minor}.${patch + 1}`;
  if (input === 'minor') return `${major}.${minor + 1}.0`;
  if (input === 'major') return `${major + 1}.0.0`;
  return null;
}

const input = (process.argv[2] || '').replace(/^v/, '');
if (!input) {
  console.error('用法: npm run release -- <patch|minor|major|x.y.z>');
  process.exit(1);
}

const pkg = readJson('package.json');
const manifest = readJson('manifest.json');
const lock = readJson('package-lock.json');
const current = pkg.version;

if (manifest.version !== current) {
  fail(`manifest.json (${manifest.version}) 与 package.json (${current}) 版本不一致`);
}
if (lock.version !== current || lock.packages?.['']?.version !== current) {
  fail('package-lock.json 版本不一致，请先运行 npm install');
}

const next = bumpVersion(current, input);
if (!next) fail(`无法识别的版本参数: ${input}`);
if (next === current) fail('新版本号与当前版本相同');

const status = git(['status', '--porcelain']);
if (status) fail(`工作区不干净，请先提交或 stash：\n${status}`);

const branch = git(['rev-parse', '--abbrev-ref', 'HEAD']);
if (branch !== 'main') fail(`请在 main 分支发布（当前：${branch}）`);

if (!git(['remote']).split(/\s+/).includes('origin')) {
  fail('未配置 origin 远程仓库');
}

let tagExists = false;
try {
  git(['rev-parse', '--verify', `refs/tags/v${next}`]);
  tagExists = true;
} catch {
  // tag 不存在，可以继续
}
if (tagExists) fail(`标签 v${next} 已存在`);

console.log(`\n发布 ${current} → ${next}\n`);
runNpm(['test']);
runNpm(['run', 'build']);

pkg.version = next;
manifest.version = next;
lock.version = next;
lock.packages[''].version = next;
writeJson('package.json', pkg);
writeJson('manifest.json', manifest);
writeJson('package-lock.json', lock);

run('git', ['add', 'package.json', 'package-lock.json', 'manifest.json']);
run('git', ['commit', '-m', `chore: release v${next}`]);
run('git', ['tag', '-a', `v${next}`, '-m', `v${next}`]);
run('git', ['push', 'origin', 'main']);
run('git', ['push', 'origin', `v${next}`]);

console.log(`\n✔ v${next} 已推送。GitHub Actions 会自动构建并创建 Release。`);
