/**
 * Generates slides/04-summary.deck.md from ACTUAL scenario results.
 *
 * The verification summary slide is produced after the scenarios run, so it
 * always reflects what really happened — including failed assertions, which
 * are listed verbatim. Nothing here infers success it did not observe.
 */

function countAssertions(report) {
  const total = report.assertions.length;
  const passed = report.assertions.filter((a) => a.passed).length;
  return { total, passed, failed: total - passed };
}

/**
 * @param {object[]} reports Scenario reports (harness output).
 * @param {object} meta { commit, videoDurationSec }
 * @returns {string} Deckpilot deck markdown (slideBreak: marker, 2 slides).
 */
export function buildSummaryDeck(reports, meta) {
  const all = reports.flatMap((r) => r.assertions);
  const totals = { total: all.length, passed: all.filter((a) => a.passed).length };
  totals.failed = totals.total - totals.passed;
  const verdict = totals.failed === 0
    ? `**${totals.passed} / ${totals.total} assertions passed.**`
    : `**${totals.passed} / ${totals.total} assertions passed — ${totals.failed} FAILED.**`;

  const perScenario = reports.map((r) => {
    const c = countAssertions(r);
    const mark = c.failed === 0 ? 'PASS' : `FAIL (${c.failed} failed)`;
    return `- \`${r.id}\` — ${mark}: ${c.passed}/${c.total} assertions`;
  });

  const failures = all.filter((a) => !a.passed).map((a) => {
    return `- **${a.name}** — expected \`${JSON.stringify(a.expected)}\`, got \`${JSON.stringify(a.actual)}\`${a.detail ? ` (${a.detail})` : ''}`;
  });

  const consoleNotes = reports
    .filter((r) => r.consoleErrors.length > 0)
    .map((r) => `- \`${r.id}\`: ${r.consoleErrors.length} console message(s) — details in \`evidence.json\``);

  const slide1 = [
    '---',
    'title: Verification summary',
    'author: Deckpilot Proof',
    'theme: dark',
    'slideBreak: marker',
    '---',
    '',
    '# Verification results',
    '',
    verdict,
    '',
    ...perScenario,
    '',
    ...(failures.length > 0
      ? ['## Failures (verbatim)', '', ...failures]
      : ['No assertion failed. Every acceptance criterion checked in this run held.']),
  ].join('\n');

  const slide2 = [
    '<!-- slide -->',
    '',
    '# Evidence & artifacts',
    '',
    '- `evidence.json` — commit, assertions, failures, limitations',
    '- `recordings/raw/` — unedited Playwright captures (`.webm`)',
    '- `subtitles/` + `proof.srt` — recording-relative and final captions',
    '',
    'This summary deck is generated from the run that produced the video.',
    ...(consoleNotes.length > 0 ? ['', 'Console observations:', ...consoleNotes] : []),
  ].join('\n');

  return `${slide1}\n\n${slide2}\n`;
}
