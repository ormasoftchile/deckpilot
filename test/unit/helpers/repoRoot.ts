/**
 * Locate the repository root.
 *
 * Deliberately avoids `__dirname` and `import.meta`: depending on the Node
 * version, mocha loads a test file either as CommonJS (through ts-node) or as
 * native ESM, and neither of those module-local globals exists in both. A test
 * file that uses one of them fails to load on the other, which aborts the whole
 * run before a single assertion executes.
 */

import * as fs from 'fs';
import * as path from 'path';

export function repoRoot(): string {
  let dir = process.cwd();
  for (;;) {
    if (fs.existsSync(path.join(dir, 'schemas', 'action-registry.json'))) {
      return dir;
    }
    const parent = path.dirname(dir);
    if (parent === dir) {
      throw new Error(`repoRoot(): no schemas/action-registry.json found above ${process.cwd()}`);
    }
    dir = parent;
  }
}
