#!/usr/bin/env node
import { execFileSync, spawnSync } from 'node:child_process';
import process from 'node:process';

function fail(message) {
  console.error(`\n✖ ${message}\n`);
  process.exit(1);
}

function git(args, options = {}) {
  return execFileSync('git', args, { encoding: 'utf8', ...options }).trim();
}

try {
  git(['rev-parse', '--is-inside-work-tree']);
} catch {
  fail('当前目录不是 git 仓库');
}

const branch = git(['rev-parse', '--abbrev-ref', 'HEAD']);
if (branch !== 'main') fail(`请在 main 分支备份（当前：${branch}）`);

if (!git(['remote']).split(/\s+/).includes('origin')) {
  fail('未配置 origin 远程仓库');
}

if (!git(['status', '--porcelain'])) {
  console.log('工作区没有需要备份的改动。');
  process.exit(0);
}

const stamp = new Date().toISOString().replace('T', ' ').slice(0, 16);

const add = spawnSync('git', ['add', '-A'], { stdio: 'inherit' });
if (add.status !== 0) fail('git add 失败');

const commit = spawnSync('git', ['commit', '-m', `chore: backup ${stamp}`], { stdio: 'inherit' });
if (commit.status !== 0) fail('git commit 失败');

const push = spawnSync('git', ['push', 'origin', 'main'], { stdio: 'inherit' });
if (push.status !== 0) fail('git push 失败，提交已保存在本地');

console.log('\n✔ 已备份并推送到 GitHub。');
