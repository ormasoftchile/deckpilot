import { expect } from 'chai';
import { findLegacyDirectiveDiagnostics } from '../../../packages/language/src/legacyDirectiveLint';
import { documentFromText } from '../../../packages/cli/src/validate';

function lint(text: string) {
  return findLegacyDirectiveDiagnostics(documentFromText(text));
}

describe('Legacy :::directive lint', () => {
  it('flags dead :::layout directives with the comment-syntax replacement', () => {
    const result = lint('# Slide\n\n:::columns\n\n:::left\nText\n:::\n');
    const messages = result.map((d) => d.message);
    expect(result).to.have.lengthOf(2);
    expect(messages[0]).to.contain(':::columns');
    expect(messages[0]).to.contain('<!-- columns -->');
    expect(messages[1]).to.contain(':::left');
  });

  it('does NOT flag :::video (live syntax)', () => {
    const result = lint(':::video\nsrc: clip.mp4\n:::\n');
    expect(result).to.have.lengthOf(0);
  });

  it('does NOT flag closing ::: markers (ambiguous with video)', () => {
    const result = lint(':::columns\nText\n:::\n');
    expect(result).to.have.lengthOf(1); // only the opening line
  });

  it('skips directives inside fenced code blocks', () => {
    const result = lint('```md\n:::columns\n:::group\n```\n');
    expect(result).to.have.lengthOf(0);
  });

  it('flags unknown ::: names with the supported list', () => {
    const result = lint(':::sidebar\n');
    expect(result).to.have.lengthOf(1);
    expect(result[0].message).to.contain('not a directive');
    expect(result[0].message).to.contain(':::video');
  });

  it('reports 1-based-compatible line locations', () => {
    const result = lint('line one\n:::group\n');
    expect(result).to.have.lengthOf(1);
    expect(result[0].range.start.line).to.equal(1);
    expect(result[0].severity).to.equal(0); // Error
    expect(result[0].code).to.equal('legacy-layout-directive');
  });
});
