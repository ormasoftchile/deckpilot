/**
 * Heading settings → body classes for the webviews.
 *
 * The base look (centered titles + separator rule) lives in the CSS; these
 * classes flip the defaults per workspace setting. Frontmatter `heading:`
 * data attributes (emitted at parse time) override the classes.
 */

import * as vscode from 'vscode';

export function headingSettingsClass(): string {
  const config = vscode.workspace.getConfiguration('deckPilot.heading');
  return [
    config.get<string>('align') === 'left' ? 'heading-align-left' : '',
    config.get<boolean>('rule') === false ? 'heading-rule-off' : '',
  ].filter(Boolean).join(' ');
}
