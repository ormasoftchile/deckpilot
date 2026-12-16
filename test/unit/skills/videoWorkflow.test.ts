import { expect } from 'chai';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { installSkills } from '../../../packages/cli/src/skills';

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
});