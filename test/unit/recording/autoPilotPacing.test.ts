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
} from '../../../packages/extension/src/recording/autoPilot';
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
