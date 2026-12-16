import * as fs from 'fs';
import * as path from 'path';
import { createHash } from 'crypto';

export function installSkills(
  workspaceRoot: string,
  sourceRoot = path.join(__dirname, 'skills'),
): string[] {
  if (!fs.existsSync(sourceRoot)) {
    throw new Error('Skill bundle missing. Rebuild the CLI with npm run build --workspace @cristianormazabal/deckpilot-cli.');
  }
  const targetRoot = path.join(path.resolve(workspaceRoot), '.github', 'skills');
  const manifestPath = path.join(targetRoot, '.deckpilot-installed.json');
  for (const parent of [path.dirname(targetRoot), targetRoot, manifestPath]) {
    if (fs.lstatSync(parent, { throwIfNoEntry: false })?.isSymbolicLink()) {
      throw new Error(`Refusing existing symbolic link: ${parent}`);
    }
  }
  const installed: Record<string, string> = fs.existsSync(manifestPath) ? JSON.parse(fs.readFileSync(manifestPath, 'utf8')) : {};
  const historyPath = path.join(path.dirname(sourceRoot), 'skill-history.json');
  const history: Record<string, string[]> = fs.existsSync(historyPath) ? JSON.parse(fs.readFileSync(historyPath, 'utf8')) : {};
  const hash = (file: string): string => createHash('sha256')
    .update(fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n')).digest('hex');
  const pending: Array<{ source: string; destination: string }> = [];
  const visit = (source: string, destination: string): void => {
    if (fs.lstatSync(destination, { throwIfNoEntry: false })?.isSymbolicLink()) {
      throw new Error(`Refusing existing symbolic link: ${destination}`);
    }
    if (fs.statSync(source).isDirectory()) {
      if (fs.existsSync(destination) && !fs.statSync(destination).isDirectory()) {
        throw new Error(`Refusing to replace existing file: ${destination}`);
      }
      for (const entry of fs.readdirSync(source)) {
        visit(path.join(source, entry), path.join(destination, entry));
      }
    } else {
      const key = path.relative(sourceRoot, source).split(path.sep).join('/');
      const nextHash = hash(source);
      if (fs.existsSync(destination)) {
        if (!fs.statSync(destination).isFile()) throw new Error(`Refusing existing non-file skill: ${destination}`);
        const currentHash = hash(destination);
        if (currentHash !== nextHash) {
          if (installed[key] !== currentHash && !history[key]?.includes(currentHash)
            && installed[key] !== createHash('sha256').update(fs.readFileSync(destination)).digest('hex')) {
            throw new Error(`Refusing to overwrite existing user-edited or unrecognized skill: ${destination}`);
          }
          pending.push({ source, destination });
        }
      } else {
        pending.push({ source, destination });
      }
      installed[key] = nextHash;
    }
  };
  visit(sourceRoot, targetRoot);
  for (const file of pending) {
    fs.mkdirSync(path.dirname(file.destination), { recursive: true });
    fs.copyFileSync(file.source, file.destination);
  }
  fs.mkdirSync(targetRoot, { recursive: true });
  fs.writeFileSync(manifestPath, JSON.stringify(installed, null, 2) + '\n');
  return pending.map(file => file.destination);
}

export function runSkillsInstall(args: string[]): number {
  if (args.length > 1 || args.some(argument => argument.startsWith('-'))) {
    throw new Error('Usage: deckpilot skills install [workspace-directory]');
  }
  const written = installSkills(args[0] ?? process.cwd());
  process.stdout.write(`Installed ${written.length} skill file(s) for Copilot CLI and VS Code agent chat.\n`);
  return 0;
}