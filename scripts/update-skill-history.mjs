import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const catalog = path.join(root, 'packages/cli/skill-history.json');
const original = readFileSync(catalog, 'utf8');
const history = JSON.parse(original);
const sources = ['resources/skills/deckpilot-authoring', '.github/skills/proof-video'];
const remember = (key, content) => {
  const hash = createHash('sha256').update(content.toString('utf8').replace(/\r\n/g, '\n')).digest('hex');
  history[key] ??= [];
  if (!history[key].includes(hash)) history[key].push(hash);
};
const git = args => execFileSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
const seen = new Set();
const refs = process.argv.filter(arg => arg.startsWith('--ref=')).map(arg => arg.slice(6));
if (process.argv.includes('--released')) {
  refs.push(...git(['tag', '--list', 'v*', '--sort=version:refname']).trim().split(/\r?\n/).filter(ref => /^v\d+\.\d+\.\d+$/.test(ref)));
}
for (const ref of refs) {
  for (const entry of git(['ls-tree', '-r', ref, '--', ...sources]).trim().split(/\r?\n/).filter(Boolean)) {
    const [metadata, file] = entry.split('\t');
    const [mode, type, object] = metadata.split(' ');
    if (type !== 'blob' || mode === '120000') continue;
    const source = sources.find(prefix => file.startsWith(prefix + '/'));
    const key = `${path.posix.basename(source)}/${file.slice(source.length + 1)}`;
    const identity = `${key}:${object}`;
    if (seen.has(identity)) continue;
    seen.add(identity);
    remember(key, git(['cat-file', 'blob', object]));
  }
}
const walk = (directory, prefix) => {
  for (const entry of readdirSync(directory, { withFileTypes: true }).sort((left, right) => left.name.localeCompare(right.name))) {
    const file = path.join(directory, entry.name);
    const key = `${prefix}/${entry.name}`;
    if (entry.isDirectory()) walk(file, key);
    else if (entry.isFile()) remember(key, readFileSync(file));
  }
};
for (const source of sources) walk(path.join(root, source), path.posix.basename(source));
const updated = JSON.stringify(history, null, 2) + '\n';
if (process.argv.includes('--check')) {
  if (original.replace(/\r\n/g, '\n') !== updated) {
    console.error('Skill history is missing bundle hashes. Run npm run skills:history and commit the catalog.');
    process.exitCode = 1;
  } else console.log(`Skill history covers ${Object.keys(history).length} files; existing release hashes retained.`);
} else {
  writeFileSync(catalog, updated);
  console.log(`Updated skill history (${refs.length} historical refs; ${Object.keys(history).length} files).`);
}