import { cp, mkdir, rm } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const resources = path.join(root, 'resources', 'skills');
const videoSkill = path.join(resources, 'proof-video');
await mkdir(resources, { recursive: true });
await rm(videoSkill, { recursive: true, force: true });
await cp(path.join(root, '.github', 'skills', 'proof-video'), videoSkill, { recursive: true });

if (process.argv.includes('--cli')) {
  const output = path.join(root, 'packages', 'cli', 'dist');
  const skills = path.join(output, 'skills');
  await rm(skills, { recursive: true, force: true });
  await cp(resources, skills, { recursive: true });
  await cp(path.join(root, 'packages', 'cli', 'skill-history.json'), path.join(output, 'skill-history.json'));
  execFileSync(process.execPath, [path.join(root, 'node_modules', 'vite', 'bin', 'vite.js'), 'build'], {
    cwd: path.join(root, 'apps', 'viewer'),
    stdio: 'inherit',
  });
  const viewer = path.join(output, 'viewer');
  await rm(viewer, { recursive: true, force: true });
  await cp(path.join(root, 'apps', 'viewer', 'dist'), viewer, { recursive: true });
}