import { expect } from 'chai';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { createHash } from 'crypto';
import { spawnSync } from 'child_process';
import { installSkills } from '../../../packages/cli/src/skills';
import { run } from '../../../packages/cli/src/cli';

describe('video workflow distribution', () => {
  let directory: string;
  beforeEach(() => { directory = fs.mkdtempSync(path.join(os.tmpdir(), 'deckpilot-skills-')); });
  afterEach(() => { fs.rmSync(directory, { recursive: true, force: true }); });

  it('installs discoverable skills and templates without changing existing files', () => {
    const source = path.join(directory, 'bundle');
    const target = path.join(directory, 'project');
    fs.mkdirSync(path.join(source, 'proof-video', 'templates'), { recursive: true });
    fs.writeFileSync(path.join(source, 'proof-video', 'SKILL.md'), 'video workflow');
    fs.writeFileSync(path.join(source, 'proof-video', 'templates', 'harness.mjs'), 'export {};');
    expect(installSkills(target, source)).to.have.length(2);
    expect(installSkills(target, source)).to.deep.equal([]);
    const installed = path.join(target, '.github', 'skills', 'proof-video', 'SKILL.md');
    fs.writeFileSync(installed, 'user customization');
    expect(() => installSkills(target, source)).to.throw(/existing/i);
    expect(fs.readFileSync(installed, 'utf8')).to.equal('user customization');
  });

  it('advertises ordinary video requests and a voiceover-later workflow', () => {
    const skill = fs.readFileSync('.github/skills/proof-video/SKILL.md', 'utf8');
    const description = skill.match(/^description: (.+)$/m)?.[1] ?? '';
    expect(description).to.match(/demo video/i);
    expect(description).to.match(/subtitles/i);
    expect(description).to.match(/Playwright/i);
    expect(skill).to.match(/Copilot CLI/);
    expect(skill).to.match(/VS Code.*chat/i);
    expect(skill).to.match(/ask only/i);
    expect(skill).to.match(/common narrative/i);
    expect(skill).to.match(/no.*(?:narration|voice).*recording.*required/i);
    expect(skill).to.include('srt-dubber');
  });

  it('documents segment-relative slide captions and synchronized demo steps', () => {
    const schema = fs.readFileSync('.github/skills/proof-video/references/storyboard-schema.md', 'utf8');
    expect(schema).to.match(/slides:\s*\[2\][\s\S]{0,300}slide:\s*0/);
    const skill = fs.readFileSync('.github/skills/proof-video/SKILL.md', 'utf8');
    expect(skill).to.include('rec.step(');
    expect(skill).to.include('rec.startClock()');
  });

  it('uses a synchronous example predicate and prints only supported report fields', () => {
    const scenario = fs.readFileSync('proof/scenarios/06-deckpilot-web.mjs', 'utf8');
    expect(scenario).not.to.match(/\.find\(\s*async/);
    expect(scenario).not.to.match(/r\.(videoFile|subtitleFile)/);
    expect(scenario).to.include('r.captureSource');
    expect(scenario).to.include('r.videoDurationMs');
  });

  it('updates files from a previous install and refuses user edits without partial updates', () => {
    const source = path.join(directory, 'bundle');
    const target = path.join(directory, 'project');
    fs.mkdirSync(path.join(source, 'proof-video'), { recursive: true });
    fs.writeFileSync(path.join(source, 'proof-video', 'SKILL.md'), 'old release');
    installSkills(target, source);
    fs.writeFileSync(path.join(source, 'proof-video', 'SKILL.md'), 'new release');
    expect(installSkills(target, source)).to.have.length(1);
    const installed = path.join(target, '.github', 'skills', 'proof-video', 'SKILL.md');
    expect(fs.readFileSync(installed, 'utf8')).to.equal('new release');
    fs.writeFileSync(installed, 'user edit');
    fs.writeFileSync(path.join(source, 'proof-video', 'another.md'), 'new file');
    expect(() => installSkills(target, source)).to.throw(/user.edited|customiz/i);
    expect(fs.existsSync(path.join(path.dirname(installed), 'another.md'))).to.equal(false);
  });

  it('adopts an unchanged legacy install only when its hash matches shipped history', () => {
    const source = path.join(directory, 'bundle');
    const target = path.join(directory, 'project');
    const installed = path.join(target, '.github', 'skills', 'proof-video', 'SKILL.md');
    fs.mkdirSync(path.join(source, 'proof-video'), { recursive: true });
    fs.mkdirSync(path.dirname(installed), { recursive: true });
    fs.writeFileSync(installed, 'legacy release');
    fs.writeFileSync(path.join(source, 'proof-video', 'SKILL.md'), 'new release');
    fs.writeFileSync(path.join(directory, 'skill-history.json'), JSON.stringify({
      'proof-video/SKILL.md': [createHash('sha256').update('legacy release').digest('hex')],
    }));
    expect(installSkills(target, source)).to.have.length(1);
    expect(fs.readFileSync(installed, 'utf8')).to.equal('new release');
  });

  for (const ending of ['\n', '\r\n']) {
    it(`updates unchanged ${ending === '\n' ? 'LF' : 'CRLF'} installs using normalized ownership hashes`, () => {
      const source = path.join(directory, 'bundle');
      const target = path.join(directory, 'project');
      const content = 'old release\nsecond line\n';
      fs.mkdirSync(path.join(source, 'proof-video'), { recursive: true });
      fs.writeFileSync(path.join(source, 'proof-video', 'SKILL.md'), content.replace(/\n/g, ending));
      installSkills(target, source);
      const manifest = path.join(target, '.github', 'skills', '.deckpilot-installed.json');
      expect(JSON.parse(fs.readFileSync(manifest, 'utf8'))['proof-video/SKILL.md'])
        .to.equal(createHash('sha256').update(content).digest('hex'));
      fs.writeFileSync(path.join(source, 'proof-video', 'SKILL.md'), 'new release\n');
      expect(installSkills(target, source)).to.have.length(1);
      const installed = path.join(target, '.github', 'skills', 'proof-video', 'SKILL.md');
      expect(fs.readFileSync(installed, 'utf8')).to.equal('new release\n');
      fs.writeFileSync(installed, 'user edit\n');
      expect(() => installSkills(target, source)).to.throw(/user.edited|unrecognized/i);
    });

    it(`recognizes normalized legacy history for ${ending === '\n' ? 'LF' : 'CRLF'} files without a manifest`, () => {
      const source = path.join(directory, 'bundle');
      const target = path.join(directory, 'project');
      const installed = path.join(target, '.github', 'skills', 'proof-video', 'SKILL.md');
      const content = 'legacy release\nsecond line\n';
      fs.mkdirSync(path.join(source, 'proof-video'), { recursive: true });
      fs.mkdirSync(path.dirname(installed), { recursive: true });
      fs.writeFileSync(installed, content.replace(/\n/g, ending));
      fs.writeFileSync(path.join(source, 'proof-video', 'SKILL.md'), 'new release\n');
      fs.writeFileSync(path.join(directory, 'skill-history.json'), JSON.stringify({
        'proof-video/SKILL.md': [createHash('sha256').update(content).digest('hex')],
      }));
      expect(installSkills(target, source)).to.have.length(1);
      expect(fs.readFileSync(installed, 'utf8')).to.equal('new release\n');
    });
  }

  it('migrates raw-byte ownership manifests without accepting edited files', () => {
    const source = path.join(directory, 'bundle');
    const target = path.join(directory, 'project');
    const installed = path.join(target, '.github', 'skills', 'proof-video', 'SKILL.md');
    const manifest = path.join(target, '.github', 'skills', '.deckpilot-installed.json');
    const content = 'old release\r\nsecond line\r\n';
    fs.mkdirSync(path.join(source, 'proof-video'), { recursive: true });
    fs.mkdirSync(path.dirname(installed), { recursive: true });
    fs.writeFileSync(installed, content);
    fs.writeFileSync(manifest, JSON.stringify({ 'proof-video/SKILL.md': createHash('sha256').update(content).digest('hex') }));
    fs.writeFileSync(path.join(source, 'proof-video', 'SKILL.md'), 'new release\r\n');
    expect(installSkills(target, source)).to.have.length(1);
    expect(JSON.parse(fs.readFileSync(manifest, 'utf8'))['proof-video/SKILL.md'])
      .to.equal(createHash('sha256').update('new release\n').digest('hex'));
    fs.writeFileSync(installed, 'user edit\r\n');
    expect(() => installSkills(target, source)).to.throw(/user.edited|unrecognized/i);
  });

  it('prints the package version and usage at every CLI level', async () => {
    const original = process.stdout.write;
    let output = '';
    process.stdout.write = ((chunk: string) => { output += chunk; return true; }) as typeof process.stdout.write;
    try {
      expect(await run(['--version'])).to.equal(0);
      expect(output.trim()).to.equal(JSON.parse(fs.readFileSync('packages/cli/package.json', 'utf8')).version);
      for (const command of [[], ['render'], ['render', 'video'], ['skills'], ['skills', 'install'], ['schema', 'actions'], ['docs', 'actions'], ['validate']]) {
        output = '';
        expect(await run([...command, '--help'])).to.equal(0);
        expect(output).to.include('Usage:');
      }
    } finally { process.stdout.write = original; }
  });

  it('probes the executable CLI override rather than registry availability', function () {
    this.timeout(30000);
    const checker = path.join(directory, 'check-env.mjs');
    const executable = path.join(directory, 'working-cli.cjs');
    fs.copyFileSync('.github/skills/proof-video/templates/check-env.mjs', checker);
    fs.writeFileSync(executable, 'if (!process.argv.includes("--version")) process.exit(1); console.log("0.14.4");');
    const probe = (override: string): boolean => {
      const result = spawnSync(process.execPath, [checker, '--json'], {
        encoding: 'utf8', timeout: 10000,
        env: { ...process.env, PATH: directory, DECKPILOT_CLI: override },
      });
      expect(result.error).to.equal(undefined);
      return JSON.parse(result.stdout).results.find((item: { name: string }) => item.name === 'deckpilot CLI (compose)').ok;
    };
    expect(probe(`"${process.execPath}" "${executable}"`)).to.equal(true);
    expect(probe('missing-deckpilot')).to.equal(false);
    const shim = path.join(directory, process.platform === 'win32' ? 'deckpilot.cmd' : 'deckpilot');
    fs.writeFileSync(shim, process.platform === 'win32'
      ? `@"${process.execPath}" "${executable}" %*\r\n`
      : `#!/bin/sh\nexec "${process.execPath}" "${executable}" "$@"\n`);
    fs.chmodSync(shim, 0o755);
    expect(probe('missing-deckpilot'), 'PATH executable').to.equal(true);
    fs.unlinkSync(shim);
    const local = path.join(directory, 'node_modules', '@cristianormazabal', 'deckpilot-cli');
    fs.mkdirSync(path.join(local, 'dist'), { recursive: true });
    fs.mkdirSync(path.join(local, 'bin'));
    fs.writeFileSync(path.join(local, 'package.json'), JSON.stringify({ exports: { '.': './dist/index.js' } }));
    fs.writeFileSync(path.join(local, 'dist', 'index.js'), 'module.exports = {};');
    fs.copyFileSync(executable, path.join(local, 'bin', 'deckpilot.js'));
    expect(probe('missing-deckpilot'), 'local package executable').to.equal(true);
  });
});