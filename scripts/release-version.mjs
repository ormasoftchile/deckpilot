/**
 * Release version-sync script (adapted from the triton repo's release flow).
 *
 * Single source of truth: the ROOT package.json `version` field. This script
 * computes a new lockstep version and writes the SAME version into every
 * published package so `@cristianormazabal/deckpilot-*` always ships as one coherent set:
 *   ./package.json
 *   ./packages/core/package.json
 *   ./packages/language/package.json
 *   ./packages/render/package.json
 *   ./packages/cli/package.json
 *
 * Usage:
 *   node scripts/release-version.mjs <patch|minor|major>
 *   node scripts/release-version.mjs --set <x.y.z>
 *
 * Prints `level=` and `version=` on stdout for CI to consume via
 * `>> "$GITHUB_OUTPUT"`. Formatting is preserved (key order, indent, trailing
 * newline) because only the `version` value is mutated in place.
 * Dependency-free.
 */

import { readFileSync, writeFileSync } from 'fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const rootDir = join(__dirname, '..');

const TARGETS = [
  join(rootDir, 'package.json'),
  join(rootDir, 'packages', 'core', 'package.json'),
  join(rootDir, 'packages', 'language', 'package.json'),
  join(rootDir, 'packages', 'render', 'package.json'),
  join(rootDir, 'packages', 'cli', 'package.json'),
];

function fail(msg) {
  console.error(`release-version: ${msg}`);
  process.exit(1);
}

function parseSemver(v) {
  const m = /^(\d+)\.(\d+)\.(\d+)$/.exec(String(v).trim());
  if (!m) fail(`invalid semver version: "${v}" (expected x.y.z, no prerelease)`);
  return { major: Number(m[1]), minor: Number(m[2]), patch: Number(m[3]) };
}

function bump({ major, minor, patch }, level) {
  switch (level) {
    case 'major':
      return `${major + 1}.0.0`;
    case 'minor':
      return `${major}.${minor + 1}.0`;
    case 'patch':
      return `${major}.${minor}.${patch + 1}`;
    default:
      fail(`unknown level: "${level}" (expected patch|minor|major)`);
  }
}

const rootRaw = readFileSync(TARGETS[0], 'utf8');
const current = JSON.parse(rootRaw).version;
if (!current) fail('root package.json has no "version" field');

const args = process.argv.slice(2);
let newVersion;
let level;

if (args[0] === '--set') {
  if (!args[1]) fail('--set requires a version argument (x.y.z)');
  parseSemver(args[1]);
  newVersion = args[1].trim();
  level = 'set';
} else if (args.length === 1 && ['patch', 'minor', 'major'].includes(args[0])) {
  level = args[0];
  newVersion = bump(parseSemver(current), level);
} else {
  fail('usage: node scripts/release-version.mjs <patch|minor|major> | --set <x.y.z>');
}

for (const file of TARGETS) {
  const raw = readFileSync(file, 'utf8');
  const replaced = raw.replace(/("version"\s*:\s*")[^"]*(")/, `$1${newVersion}$2`);
  if (replaced === raw && !raw.includes(`"version": "${newVersion}"`)) {
    fail(`could not find a "version" field to update in ${file}`);
  }
  writeFileSync(file, replaced);
  console.error(`  updated ${file} -> ${newVersion}`);
}

console.log(`level=${level}`);
console.log(`version=${newVersion}`);
