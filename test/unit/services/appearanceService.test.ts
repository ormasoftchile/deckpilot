import { expect } from 'chai';
import * as vscode from 'vscode';
import { AppearanceService } from '../../../packages/extension/src/services/appearanceService';
import { createDeck } from '../../../packages/core/src/models/deck';

describe('AppearanceService', () => {
  let oldConfiguration: typeof vscode.workspace.getConfiguration;
  let oldTheme: typeof vscode.window.activeColorTheme;
  beforeEach(() => {
    oldConfiguration = vscode.workspace.getConfiguration;
    oldTheme = vscode.window.activeColorTheme;
    (vscode.workspace as any).getConfiguration = () => ({ get: () => undefined });
    (vscode.window as any).activeColorTheme = { kind: 2 };
  });
  afterEach(() => {
    (vscode.workspace as any).getConfiguration = oldConfiguration;
    (vscode.window as any).activeColorTheme = oldTheme;
  });

  it('shares deck session choices and freezes recording appearance', () => {
    const service = new AppearanceService();
    const deck = createDeck('/workspace/demo.deck.md', [], { appearance: { mode: 'auto' } });
    const changes: string[] = [];
    service.onDidChange((_path, appearance) => changes.push(appearance.mode));
    expect(service.get(deck).mode).to.equal('dark');
    service.select(deck, { mode: 'light' });
    expect(service.get({ ...deck }).mode).to.equal('light');
    service.select(deck, { mode: 'auto' });
    const snapshot = service.freeze(deck);
    (vscode.window as any).activeColorTheme = { kind: 1 };
    // Host drift alone leaves the frozen look in place…
    expect(service.get(deck)).to.deep.equal(snapshot);
    expect(snapshot.mode).to.equal('dark');
    // …while an explicit choice is the demo and does apply.
    service.select(deck, { mode: 'light' });
    expect(service.get(deck).mode).to.equal('light');
    service.release(deck);
    expect(service.get(deck).mode).to.equal('light');
    expect(changes).to.deep.equal(['light', 'dark', 'light']);
    service.dispose();
  });

  it('applies a preference immediately, without the picker', () => {
    const service = new AppearanceService();
    const deck = createDeck('/workspace/demo.deck.md', [], { appearance: { mode: 'auto' } });
    service.configure(deck);

    expect(service.apply({ mode: 'light' })).to.equal(true);
    expect(service.get(deck).mode).to.equal('light');

    // An explicit change is part of the demo, so it applies even mid-recording
    // and the recording's frozen snapshot follows it.
    service.freeze(deck);
    expect(service.apply({ mode: 'dark' })).to.equal(true);
    expect(service.get(deck).mode).to.equal('dark');

    service.release(deck);
    expect(service.get(deck).mode).to.equal('dark');
    service.dispose();
  });

  it('reports when there is no deck to restyle', () => {
    const service = new AppearanceService();
    expect(service.apply({ mode: 'light' })).to.equal(false);
    service.dispose();
  });

  it('does not overwrite newer preview metadata when presentation reads an older deck', () => {
    const service = new AppearanceService();
    const original = createDeck('/workspace/demo.deck.md', [], { appearance: { mode: 'auto' } });
    service.configure(original);
    const edited = createDeck(original.filePath, [], { appearance: { mode: 'light' } });
    service.configure(edited);
    expect(service.get(original).mode).to.equal('light');
    expect(service.get(edited).revision).to.equal(service.get(original).revision);
    service.dispose();
  });
});