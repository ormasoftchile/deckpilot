/**
 * assemble-example.mjs — one-shot: pack the srt-dubber demo's real recordings
 * into the segment-package contract (segments/<id>/<id>.webm + <id>.srt +
 * report.json) so `deckpilot render video` can consume them. Demonstrates the
 * product path end to end on real materials.
 */
import { promises as fs } from 'node:fs';
import * as path from 'node:path';

const proof = 'P:/Projects/deckpilot/proof';
const DEMOS = ['seg-02-record', 'seg-04-prepare-resync', 'seg-06-assemble-error'];

for (const id of DEMOS) {
  const dir = path.join(proof, 'segments', id);
  await fs.mkdir(dir, { recursive: true });
  await fs.copyFile(path.join(proof, 'recordings', 'raw', `${id}.webm`), path.join(dir, `${id}.webm`));
  await fs.copyFile(path.join(proof, 'subtitles', `${id}.srt`), path.join(dir, `${id}.srt`));
  // The raw reports are named <id>.report.json in the experiment layout.
  const reportSrc = path.join(proof, 'recordings', 'raw', `${id}.report.json`);
  await fs.copyFile(reportSrc, path.join(dir, 'report.json'));
  console.log('packed', id);
}
