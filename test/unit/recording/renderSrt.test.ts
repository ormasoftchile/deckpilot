import { expect } from 'chai';
import { buildSrt, parseSrt } from '../../../packages/render/src/srt';

describe('render SRT ingestion', () => {
  const cues = [
    { startMs: 0, endMs: 2000, text: 'Introduce the slides.' },
    { startMs: 2500, endMs: 5000, text: 'Highlight the demo result.' },
  ];

  it('preserves separate Windows CRLF subtitle cues', () => {
    expect(parseSrt(buildSrt(cues).replace(/\n/g, '\r\n'))).to.deep.equal(cues);
  });

  it('accepts a byte order mark and whitespace-only separator lines', () => {
    expect(parseSrt('\uFEFF' + buildSrt(cues).replace(/\n\n/g, '\r\n \t\r\n'))).to.deep.equal(cues);
  });

  it('ignores empty or malformed blocks without throwing', () => {
    expect(parseSrt('')).to.deep.equal([]);
    expect(parseSrt('invalid\n\n' + buildSrt(cues))).to.deep.equal(cues);
  });
});