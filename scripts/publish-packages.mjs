/**
 * Publish the @cristianormazabal/deckpilot-* packages to npm.
 *
 * Used for the FIRST (bootstrap) publish and for any manual re-publish. CI
 * does not use this - .github/workflows/release.yml has its own publish step
 * with an "already published" guard and OIDC trusted publishing.
 *
 * Run in dependency order so each package's deps exist before it is installed:
 *   core -> language, render -> cli
 *
 * Usage:
 *   npm login                       # once
 *   node scripts/publish-packages.mjs
 *   node scripts/publish-packages.mjs --set-version 0.13.60   # sanity check
 *
 * Safe to re-run: a version already on the registry is skipped, not errored.
 * Requires npm >= 7 for workspaces; provenance is OFF because npm rejects it
 * for private source repositories.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

const __dirname = dirname(fileURLToPath(import.meta.url));
const rootDir = join(__dirname, '..');

// On Windows `npm` is npm.cmd - execFile needs the exact file name or it fails
// with ENOENT, and Node 22+ refuses to spawn a .cmd without a shell (EINVAL).
const NPM = process.platform === 'win32' ? 'npm.cmd' : 'npm';
const SHELL = process.platform === 'win32';

// Dependency order. Publishing out of order leaves the registry with a package
// whose deps do not exist yet.
const ORDER = ['packages/core', 'packages/language', 'packages/render', 'packages/cli'];

const dryRun = process.argv.includes('--dry-run');

function readPkg(rel) {
  return JSON.parse(readFileSync(join(rootDir, rel, 'package.json'), 'utf8'));
}

function alreadyPublished(name, version) {
  try {
    execFileSync(NPM, ['view', `${name}@${version}`, 'version'], {
      stdio: 'ignore', windowsHide: true, shell: SHELL,
    });
    return true;
  } catch {
    return false;
  }
}

/**
 * npm stages first publishes for security review: the version exists but is not
 * publicly resolvable yet (`npm view` reports 0.0.0-stage / 404). Re-publishing
 * then fails with E409 "Cannot publish over previously staged version", so a
 * naive already-published check makes every re-run look like a failure.
 */
function isStaged(text) {
  return /E409|previously staged/i.test(String(text ?? ''));
}

let failed = 0;

for (const rel of ORDER) {
  const pkg = readPkg(rel);
  const { name, version } = pkg;

  if (pkg.private) {
    console.error(`SKIP  ${name} - still marked private in ${rel}/package.json`);
    failed++;
    continue;
  }
  if (!pkg.files || pkg.files.length === 0) {
    console.error(`WARN  ${name} has no "files" field - the tarball may ship sources`);
  }

  if (alreadyPublished(name, version)) {
    console.log(`SKIP  ${name}@${version} already on the registry`);
    continue;
  }

  const args = ['publish', '--access', 'public', '--provenance=false'];
  if (dryRun) args.push('--dry-run');

  console.log(`${dryRun ? 'DRY   ' : 'PUB   '}${name}@${version}  <- ${rel}`);
  try {
    // stdout stays live (npm's progress is useful); stderr is captured so
    // isStaged() can read npm's error text - `inherit` leaves err.stderr empty.
    execFileSync(NPM, args, {
      cwd: join(rootDir, rel),
      stdio: ['inherit', 'inherit', 'pipe'],
      encoding: 'utf8',
      windowsHide: true,
      shell: SHELL,
    });
  } catch (err) {
    const stderr = String(err.stderr ?? '').trim();
    if (stderr) process.stderr.write(stderr + '\n');
    if (isStaged(stderr)) {
      console.log(`SKIP  ${name}@${version} already published (npm security staging - not yet publicly visible)`);
      continue;
    }
    console.error(`FAIL  ${name}@${version}: ${err.message}`);
    failed++;
  }
}

console.log(failed === 0 ? '\nDone.' : `\nDone with ${failed} failure(s).`);
process.exit(failed === 0 ? 0 : 1);
