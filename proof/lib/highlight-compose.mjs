/**
 * Compose-time highlight overlay.
 *
 * WHY THIS EXISTS INSTEAD OF A RUNTIME OVERLAY
 * ---------------------------------------------
 * A runtime overlay (a separate topmost window) is invisible to Windows
 * Graphics Capture, which captures only the target window. Getting such an
 * overlay into the footage forces `--capture-screen`, which is a BitBlt screen
 * scrape — you lose occlusion-proofing exactly when you use highlights.
 *
 * Drawing the highlight at COMPOSE time avoids the trade entirely:
 *   - the recording is WGC: clean, occlusion-proof, element-scoped
 *   - the rect comes from `winapp ui inspect`, so it is exact and deterministic
 *   - no extra window, no focus/occlusion interactions
 *   - highlights become data in the storyboard rather than timing-dependent
 *     runtime events
 *
 * The cost: highlights cannot react to live state. For a scripted demo you know
 * the beats in advance, so that is the right trade.
 */
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const FFMPEG = process.env.FFMPEG_EXE ?? 'ffmpeg';

/**
 * Build the ffmpeg filtergraph fragment for one highlight.
 *
 * @param {object} o
 * @param {number} o.x @param {number} o.y @param {number} o.width @param {number} o.height
 *        Target rectangle in pixels, matching the recorded geometry.
 * @param {number} o.start @param {number} o.end  Seconds on the output timeline.
 * @param {string} [o.label]  Chip drawn just above the box.
 * @param {string} [o.color]  RRGGBB (no leading #).
 * @param {number} [o.thickness] Core border width in px.
 * @param {number} [o.padding]  Grow the box around the target.
 * @param {string} [o.fontFile] TTF path for the label (default Segoe UI).
 * @returns {string} filter fragment
 */
export function highlightFilter({
  x, y, width, height, start, end, label,
  color = '38BDF8', thickness = 4, padding = 6, fontFile,
}) {
  const bx = Math.round(x - padding);
  const by = Math.round(y - padding);
  const bw = Math.round(width + padding * 2);
  const bh = Math.round(height + padding * 2);
  const enable = `enable='between(t,${start},${end})'`;
  const hex = `0x${color.replace(/^#/, '')}`;

  // Glow: stacked boxes with growing thickness and falling alpha. Cheaper and
  // more predictable than a blur pass, and it survives scaling.
  const parts = [
    `drawbox=x=${bx}:y=${by}:w=${bw}:h=${bh}:color=${hex}@0.18:t=${thickness * 6}:${enable}`,
    `drawbox=x=${bx}:y=${by}:w=${bw}:h=${bh}:color=${hex}@0.35:t=${thickness * 3}:${enable}`,
    `drawbox=x=${bx}:y=${by}:w=${bw}:h=${bh}:color=${hex}@1.0:t=${thickness}:${enable}`,
  ];

  if (label) {
    // Chip above the box; fall back to inside it when there is no room above.
    const labelY = by >= 34 ? by - 32 : by + bh + 4;
    const safe = label.replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/:/g, '\\:');
    // Explicit font: ffmpeg's drawtext falls back to fontconfig, which has no
    // config in a bare environment and aborts the whole encode.
    const font = (fontFile ?? 'C:/Windows/Fonts/segoeui.ttf').replace(/\\/g, '/').replace(/:/g, '\\:');
    parts.push(
      `drawtext=fontfile='${font}':text='${safe}':x=${bx}:y=${labelY}:fontsize=22:` +
        `fontcolor=0x06202E:box=1:boxcolor=${hex}@0.92:boxborderw=6:${enable}`,
    );
  }

  return parts.join(',');
}

/**
 * Render a copy of `input` with the given highlights burned in.
 *
 * Note this MODIFIES THE PICTURE. The proof pipeline's rule is that the caption
 * layer never touches the video stream — highlights are different: they are part
 * of the presentation layer, drawn deliberately at compose time. Keep captions
 * as the single embedded track as before.
 *
 * @param {string} input   source video
 * @param {string} output  destination video
 * @param {Array<object>} highlights  see {@link highlightFilter}
 * @param {object} [opts] { crf, preset }
 */
export async function renderHighlights(input, output, highlights, { crf = 18, preset = 'medium' } = {}) {
  const filter = highlights.map(highlightFilter).filter(Boolean).join(',');
  if (!filter) throw new Error('renderHighlights: no highlights given');
  await execFileAsync(FFMPEG, [
    '-hide_banner', '-loglevel', 'error', '-y',
    '-i', input,
    '-vf', filter,
    '-c:v', 'libx264', '-preset', preset, '-crf', String(crf), '-pix_fmt', 'yuv420p',
    output,
  ], { windowsHide: true, maxBuffer: 16 * 1024 * 1024 });
  return output;
}
