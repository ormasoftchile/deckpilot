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
