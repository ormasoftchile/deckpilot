import * as fs from 'fs';
import * as path from 'path';

export function installSkills(
  workspaceRoot: string,
  sourceRoot = path.join(__dirname, 'skills'),
): string[] {
  if (!fs.existsSync(sourceRoot)) {
    throw new Error('Skill bundle missing. Rebuild the CLI with npm run build --workspace @cristianormazabal/deckpilot-cli.');
  }
  const pending: Array<{ source: string; destination: string }> = [];
  const visit = (source: string, destination: string): void => {
    if (fs.existsSync(destination) && fs.lstatSync(destination).isSymbolicLink()) {
      throw new Error(`Refusing existing symbolic link: ${destination}`);
    }
    if (fs.statSync(source).isDirectory()) {
      if (fs.existsSync(destination) && !fs.statSync(destination).isDirectory()) {
        throw new Error(`Refusing to replace existing file: ${destination}`);
      }
      for (const entry of fs.readdirSync(source)) {
        visit(path.join(source, entry), path.join(destination, entry));
      }
    } else if (fs.existsSync(destination)) {
      if (!fs.statSync(destination).isFile() || !fs.readFileSync(source).equals(fs.readFileSync(destination))) {
        throw new Error(`Refusing to overwrite existing skill: ${destination}`);
      }
    } else {
      pending.push({ source, destination });
    }
  };
  const targetRoot = path.join(path.resolve(workspaceRoot), '.github', 'skills');
  for (const parent of [path.dirname(targetRoot), targetRoot]) {
    if (fs.existsSync(parent) && fs.lstatSync(parent).isSymbolicLink()) {
      throw new Error(`Refusing existing symbolic link: ${parent}`);
    }
  }
  visit(sourceRoot, targetRoot);
  for (const file of pending) {
    fs.mkdirSync(path.dirname(file.destination), { recursive: true });
    fs.copyFileSync(file.source, file.destination);
  }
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