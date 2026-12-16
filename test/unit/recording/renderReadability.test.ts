import { expect } from 'chai';
import { splitSlides } from '../../../packages/render/src/readability';

describe('render readability slide boundaries', () => {
  it('uses the viewer heading-based slide boundaries', () => {
    const slides = splitSlides('---\ntitle: Demo\n---\n\n# First\n\nOpening text.\n\n# Second\n\nClosing text.');
    expect(slides).to.have.length(2);
    expect(slides[0]).to.include('Opening text.').and.not.include('Closing text.');
    expect(slides[1]).to.include('Closing text.');
  });

  it('respects explicit marker mode and headings inside one slide', () => {
    const slides = splitSlides('---\nslideBreak: marker\n---\n# First\n\n## Detail\n\n<!-- slide -->\n\n# Second');
    expect(slides).to.have.length(2);
    expect(slides[0]).to.include('## Detail');
  });
});