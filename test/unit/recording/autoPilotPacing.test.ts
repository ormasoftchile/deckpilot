/**
 * Auto-pilot pacing + ordering tests — the recorded walkthrough timeline.
 *
 * Regression for the "the order is awful" report: a cue-less slide must get
 * reading-pace display time from its OWN text (not a flat 2.5s flash), and
 * the slide display must always precede any action demo.
 */

import { expect } from 'chai';
import {
  buildAutoPilotPlan,
  calculateDisplayTime,
  extractSlideText,
  extractFragmentTexts,
  extractFragmentDiagramSet,
} from '../../../packages/extension/src/recording/autoPilot';
import { parseDeck } from '../../../packages/core/src/parser/deckParser';
import { annotateInlineActionIds } from '../../../packages/core/src/parser/actionLinkParser';
import { createSlide } from '../../../packages/core/src/models/slide';
import type { InteractiveElement } from '../../../packages/core/src/models/slide';

function makeSlide(content: string, withAction = false): ReturnType<typeof createSlide> {
  const slide = createSlide(0, content, '<p>rendered</p>');
  slide.fragmentCount = 0;
  if (withAction) {
    slide.interactiveElements = [{
      id: 'el-0',
      label: 'Open the deck source',
      action: { id: 'act-0', type: 'file.open', params: { path: 'demo.deck.md' }, status: 'pending', slideIndex: 0 },
      position: { line: 5, column: 1 },
      rawLink: '[Open the deck source](action:file.open?path=demo.deck.md)',
    } as unknown as InteractiveElement];
  }
  return slide;
}

describe('auto-pilot pacing — cue-less slides', () => {
  it('uses the slide\'s own text for reading-pace display time', () => {
    const slide = makeSlide('## This is the source\n\nThe slide is Markdown.\n\n[Open the deck source](action:file.open?path=demo.deck.md)');
    const plan = buildAutoPilotPlan([slide]);
    const display = plan.find(s => s.label === 'Slide 1: display');
    expect(display, 'expected a slide display step').to.not.equal(undefined);

    const words = extractSlideText(slide.content).split(/\s+/).length;
    const expectedMs = (words / 150) * 60_000;
    expect(display!.durationMs).to.be.at.least(2500);
    expect(display!.durationMs).to.be.at.least(expectedMs - 1);
  });

  it('falls back to the flat minimum for blank slides', () => {
    const slide = makeSlide('');
    const plan = buildAutoPilotPlan([slide]);
    const display = plan.find(s => s.label === 'Slide 1: display');
    expect(display!.durationMs).to.equal(2500);
  });

  it('caps runaway reading-pace waits', () => {
    const slide = makeSlide(Array.from({ length: 800 }, (_, i) => `word${i}`).join(' '));
    const plan = buildAutoPilotPlan([slide]);
    const display = plan.find(s => s.label === 'Slide 1: display');
    expect(display!.durationMs).to.be.at.most(30_000);
  });

  it('narration cues still take precedence over slide text', () => {
    const slide = makeSlide('word '.repeat(100));
    slide.cues = ['Short cue.'];
    const plan = buildAutoPilotPlan([slide]);
    const display = plan.find(s => s.label.startsWith('Slide 1: "Short cue."'));
    expect(display).to.not.equal(undefined);
    expect(display!.durationMs).to.equal(calculateDisplayTime('Short cue.'));
  });
});

describe('auto-pilot ordering — slide before demo', () => {
  it('displays the slide before firing its action demo (regression)', () => {
    const slide = makeSlide('## This is the source\n\nThe slide is Markdown.\n\n[Open the deck source](action:file.open?path=demo.deck.md)', true);
    const plan = buildAutoPilotPlan([slide]);
    const labels = plan.map(s => s.label);

    const displayIdx = labels.findIndex(l => l === 'Slide 1: display');
    const triggerIdx = labels.findIndex(l => l.startsWith('Execute action:'));
    const refocusIdx = labels.findIndex(l => l.startsWith('View file'));
    expect(displayIdx, 'slide display step missing').to.be.at.least(0);
    expect(triggerIdx, 'action trigger step missing').to.be.at.least(0);
    expect(refocusIdx, 'file view step missing').to.be.at.least(0);
    expect(displayIdx, 'slide must display before the action fires').to.be.lessThan(triggerIdx);
    expect(triggerIdx).to.be.lessThan(refocusIdx);
    expect(plan[refocusIdx].durationMs).to.be.at.least(3000);
  });
});

describe('auto-pilot skip opt-out — autoRecord: {skip: true}', () => {
  it('never auto-fires a skipped action', () => {
    const slide = makeSlide('## Slide\n\n[Safe](action:file.open?path=a.ts)', true);
    slide.interactiveElements = [
      {
        ...(slide.interactiveElements[0] as object),
        id: 'el-0',
        action: { id: 'act-0', type: 'file.open', params: { path: 'a.ts', autoRecord: { skip: true } }, status: 'pending', slideIndex: 0 },
        label: 'Skipped button',
      } as never,
      {
        id: 'el-1',
        label: 'Fired button',
        action: { id: 'act-1', type: 'file.open', params: { path: 'b.ts' }, status: 'pending', slideIndex: 0 },
        position: { line: 6, column: 1 },
        rawLink: '[Fired](action:file.open?path=b.ts)',
      } as never,
    ];
    const plan = buildAutoPilotPlan([slide]);
    const triggers = plan.filter(s => s.type === 'trigger-action');
    expect(triggers).to.have.length(1);
    expect(triggers[0].actionId).to.equal('act-1');
    expect(plan.some(s => s.label.includes('Skipped button'))).to.equal(false);
  });

  it('skipped actions never reserve narration cues', () => {
    const slide = makeSlide('## Slide', true);
    slide.cues = ['A cue.'];
    slide.interactiveElements = [
      {
        id: 'el-0',
        label: 'Skipped',
        action: { id: 'act-0', type: 'file.open', params: { path: 'a.ts', autoRecord: { skip: true, cue: 99 } }, status: 'pending', slideIndex: 0 },
        position: { line: 3, column: 1 },
        rawLink: 'x',
      } as never,
    ];
    // An out-of-range cue reference on a skipped action is ignored entirely —
    // planning must not throw, and the cue stays available for slide timing.
    let plan: ReturnType<typeof buildAutoPilotPlan> = [];
    expect(() => { plan = buildAutoPilotPlan([slide]); }).to.not.throw();
    expect(plan.filter(s => s.type === 'trigger-action')).to.have.length(0);
  });
});

describe('auto-pilot pacing — fragments', () => {
  const FRAGMENTED_HTML =
    '<h2>This is the source</h2>' +
    '<p class="fragment" data-fragment="1" data-fragment-animation="fade">The slide is Markdown. It has several words to read before moving on.</p>' +
    '<p class="fragment" data-fragment="2" data-fragment-animation="fade"><a data-action-id="act-0" href="#">Open the deck source</a></p>';

  function makeFragmentedSlide(): ReturnType<typeof createSlide> {
    const slide = makeSlide('## This is the source\n\nThe slide is Markdown. It has several words to read before moving on.\n\n[Open the deck source](action:file.open?path=demo.deck.md)', true);
    slide.fragmentCount = 2;
    slide.html = FRAGMENTED_HTML;
    return slide;
  }

  it('extracts visible text per fragment', () => {
    const texts = extractFragmentTexts(FRAGMENTED_HTML);
    expect(texts.get(1)).to.include('The slide is Markdown.');
    expect(texts.get(2)).to.include('Open the deck source');
  });

  it('does not count diagram source or SVG internals as reading text', () => {
    const html =
      '<figure class="diagram-block diagram-block--loading fragment" data-fragment="2">' +
      '<pre class="diagram-block__source-fallback">tree "Platform" { node "API" { huge amounts of diagram source code that must not be paced as prose } }</pre>' +
      '</figure>';
    const texts = extractFragmentTexts(html);
    expect(texts.get(2) ?? '').to.not.include('diagram source');
    expect(extractFragmentDiagramSet(html).has(2)).to.equal(true);
  });

  it('gives cue-less fragments reading-pace time from their own text', () => {
    const plan = buildAutoPilotPlan([makeFragmentedSlide()]);
    const frag1 = plan.find(s => s.label === 'Fragment 1: display');
    expect(frag1, 'expected a fragment display step').to.not.equal(undefined);
    // 9 words @ 150wpm ≈ 3.6s — well past the 2.5s flat minimum
    expect(frag1!.durationMs).to.be.at.least(3500);
  });

  it('fires the action only after its fragment was revealed AND displayed (regression)', () => {
    const plan = buildAutoPilotPlan([makeFragmentedSlide()]);
    const labels = plan.map(s => s.label);
    const reveal2 = labels.indexOf('Reveal fragment 2 on slide 1');
    const display2 = labels.indexOf('Fragment 2: display');
    const trigger = labels.findIndex(l => l.startsWith('Execute action:'));
    const view = labels.findIndex(l => l.startsWith('View file'));
    expect(reveal2, 'fragment 2 reveal missing').to.be.at.least(0);
    expect(display2, 'fragment 2 display missing').to.be.at.least(0);
    expect(trigger, 'action trigger missing').to.be.at.least(0);
    expect(reveal2, 'reveal before display').to.be.lessThan(display2);
    expect(display2, 'the fragment must be displayed before its action auto-fires').to.be.lessThan(trigger);
    expect(trigger).to.be.lessThan(view);
    expect(plan[view].durationMs).to.be.at.least(3000);
  });
});

describe('inline action links — fragment placement (regression)', () => {
  it('annotates bare action anchors with data-action-id', () => {
    const html = '<p data-fragment="3"><a href="action:file.open?path=a%20b.txt">Open</a></p>';
    const elements = [{
      id: 'el', label: 'Open', position: { line: 1, column: 1 }, rawLink: '[Open](action:file.open?path=a b.txt)',
      action: { id: 'act-9', type: 'file.open', params: { path: 'a b.txt' }, status: 'pending', slideIndex: 0 },
    } as never];
    const out = annotateInlineActionIds(html, elements as never);
    expect(out).to.include('data-action-id="act-9"');
  });

  it('matches hrefs containing & (markdown-it escapes them as &amp;) — the highlighted-source case', () => {
    const html = '<p data-fragment="2"><a href="action:editor.highlight?path=demo.deck.md&amp;lines=33-37">Highlight</a></p>';
    const elements = [{
      id: 'el', label: 'Highlight', position: { line: 1, column: 1 },
      rawLink: '[Highlight](action:editor.highlight?path=demo.deck.md&lines=33-37)',
      action: { id: 'act-7', type: 'editor.highlight', params: {}, status: 'pending', slideIndex: 0 },
    } as never];
    const out = annotateInlineActionIds(html, elements as never);
    expect(out).to.include('data-action-id="act-7"');
  });

  it('leaves injected block buttons untouched', () => {
    const html = '<a href="action:file.open?path=x" data-action-id="act-1">X</a>';
    expect(annotateInlineActionIds(html, [])).to.equal(html);
  });

  it('parseDeck: the demo fires only after its fragment is revealed (the reported order bug)', async () => {
    const result = await parseDeck(
      '## This is the source\n\nThe slide is Markdown.\n\n[Open the deck source](action:file.open?path=demo.deck.md)\n',
      '/tmp/inline-order.deck.md',
    );
    expect(result.deck!.slides[0].html).to.match(/href="action:file\.open[^"]*"[^>]*data-action-id=/);

    const plan = buildAutoPilotPlan(result.deck!.slides, { minDisplayMs: 500 });
    const labels = plan.map(s => s.label);
    const trigger = labels.findIndex(l => l.startsWith('Execute action:'));
    expect(trigger, 'action must be planned').to.be.at.least(0);
    // Every fragment reveal precedes the auto-fire — never at slide entry.
    const revealIdx = labels.indexOf('Reveal fragment 3 on slide 1');
    expect(revealIdx, 'the button fragment must be revealed first').to.be.at.least(0);
    expect(revealIdx).to.be.lessThan(trigger);
    // And the slide's own content reveals precede it too.
    expect(labels.indexOf('Reveal fragment 1 on slide 1')).to.be.lessThan(trigger);
  });
});

describe('auto-pilot cue-driven fragment scheduling', () => {
  it('plays each script cue AFTER the fragments it covers are revealed (audio never leads content)', async () => {
    const result = await parseDeck(
      '---\nslideBreak: marker\n---\n' +
      '## Title\n\nFirst prose block.\n\nSecond prose block.\n\n[Open](action:file.open?path=a.ts)\n',
      '/tmp/cue-slice.deck.md',
    );
    const slide = result.deck!.slides[0];
    // Script cues (sidecar-style): 2 plain-string cues over the slide's blocks.
    slide.cues = [
      'First sentence covering the title and first block.',
      'Second sentence covering the second block.',
    ] as never;

    const plan = buildAutoPilotPlan([slide], { minDisplayMs: 500 });
    const labels = plan.map(s => s.label);
    const firstCue = labels.findIndex(l => l.startsWith('Cue 1:'));
    const secondCue = labels.findIndex(l => l.startsWith('Cue 2:'));

    expect(firstCue, 'cue 1 must be planned').to.be.at.least(0);
    // Everything cue 1 narrates (title + first block) is revealed first...
    expect(labels.indexOf('Reveal fragment 1 on slide 1')).to.be.lessThan(firstCue);
    expect(labels.indexOf('Reveal fragment 2 on slide 1')).to.be.lessThan(firstCue);
    // ...and cue 1 finishes before the content only cue 2 narrates appears.
    expect(firstCue).to.be.lessThan(labels.indexOf('Reveal fragment 3 on slide 1'));
    expect(secondCue).to.be.greaterThan(labels.indexOf('Reveal fragment 3 on slide 1'));
    // The demo fires after its narration, not before.
    const trigger = labels.findIndex(l => l.startsWith('Execute action:'));
    expect(secondCue).to.be.lessThan(trigger);
  });
});

describe('extractSlideText', () => {
  it('strips markup and keeps visible words', () => {
    const text = extractSlideText(
      '## Title\n\nSome *bold* prose.\n\n[Open the source](action:file.open?path=x)\n\n```ts\ncode();\n```\n\n![img](x.png)',
    );
    expect(text).to.include('Title');
    expect(text).to.include('bold prose');
    expect(text).to.include('Open the source');
    expect(text).to.not.include('code();');
    expect(text).to.not.include('action:file.open');
  });
});
