/**
 * SRT helpers: caption cue assembly shared by the render pipeline and the
 * recording harness (the harness writes segment SRTs; the pipeline writes the
 * unified final SRT).
 */

export interface CaptionCue {
  startMs: number;
  endMs: number;
  text: string;
}

/** Wrap caption text to ~42 chars per line (2-line subtitle convention). */
export function wrapCaption(text: string, width = 42): string {
  const words = text.split(/\s+/);
  const lines: string[] = [];
  let line = '';
  for (const w of words) {
    if (line && (line + ' ' + w).length > width) {
      lines.push(line);
      line = w;
    } else {
      line = line ? line + ' ' + w : w;
    }
  }
  if (line) lines.push(line);
  return lines.join('\n');
}

/** Format milliseconds as an SRT timestamp HH:MM:SS,mmm. */
export function srtTime(ms: number): string {
  const c = Math.max(0, Math.round(ms));
  const h = Math.floor(c / 3600000);
  const m = Math.floor((c % 3600000) / 60000);
  const s = Math.floor((c % 60000) / 1000);
  const millis = c % 1000;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')},${String(millis).padStart(3, '0')}`;
}

/** Build SRT file content from cues. */
export function buildSrt(cues: CaptionCue[]): string {
  return cues
    .map((c, i) => `${i + 1}\n${srtTime(c.startMs)} --> ${srtTime(c.endMs)}\n${wrapCaption(c.text)}\n`)
    .join('\n');
}

/** Parse SRT content into cues (tolerant of CRLF and blank-line variance). */
export function parseSrt(text: string): CaptionCue[] {
  return text
    .replace(/\r\n?/g, '\n')
    .trim()
    .split(/\n[\t ]*\n(?:[\t ]*\n)*/)
    .map((block) => {
      const lines = block.split('\n').map((l) => l.replace(/\r$/, ''));
      const m = lines[1]?.match(/(\d+):(\d+):(\d+),(\d+)\s*-->\s*(\d+):(\d+):(\d+),(\d+)/);
      if (!m) return null;
      const t = (h: string, mi: string, s: string, ms: string): number =>
        ((+h * 3600 + +mi * 60 + +s) * 1000 + +ms);
      return {
        startMs: t(m[1], m[2], m[3], m[4]),
        endMs: t(m[5], m[6], m[7], m[8]),
        text: lines.slice(2).join(' ').replace(/\s+/g, ' ').trim(),
      };
    })
    .filter((c): c is CaptionCue => c !== null);
}

/** Shift cues from segment-relative to final-timeline time. */
export function shiftCues(cues: CaptionCue[], offsetMs: number, segmentMs: number): CaptionCue[] {
  return cues
    .map((c) => ({
      startMs: Math.min(Math.max(0, c.startMs), Math.max(0, segmentMs - 200)),
      endMs: Math.min(Math.max(200, c.endMs), segmentMs),
      text: c.text,
    }))
    .map((c) => ({ startMs: c.startMs + offsetMs, endMs: Math.min(c.endMs, segmentMs) + offsetMs, text: c.text }));
}
