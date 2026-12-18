// Counter Sample: a counter view (a webview) and a status bar item that always show the same count.
const crypto = require('node:crypto');
const vscode = require('vscode');

function activate(context) {
  let count = 0;
  let panel;
  const status = vscode.window.createStatusBarItem('counterSample.count', vscode.StatusBarAlignment.Left, 100);
  status.name = 'Counter Sample';
  const update = () => {
    status.text = `Count: ${count}`;
    status.show();
    panel?.webview.postMessage({ count });
  };
  context.subscriptions.push(status, vscode.commands.registerCommand('counterSample.open', () => {
    if (panel) {
      panel.reveal();
      return;
    }
    panel = vscode.window.createWebviewPanel('counterSample', 'Counter', vscode.ViewColumn.One, { enableScripts: true });
    panel.webview.html = html(panel.webview, count);
    panel.webview.onDidReceiveMessage((message) => {
      count = message === 'reset' ? 0 : count + 1;
      update();
    });
    panel.onDidDispose(() => { panel = undefined; });
    update();
  }));
}

function html(webview, count) {
  const nonce = crypto.randomBytes(16).toString('hex');
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${webview.cspSource} 'unsafe-inline'; script-src 'nonce-${nonce}';">
  <style>
    body { font-family: var(--vscode-font-family); padding: 24px 32px; }
    .value { margin: 0 0 24px; }
    #count { font-size: 96px; font-weight: 600; }
    button { font: inherit; font-size: 20px; padding: 8px 28px; margin-right: 12px; border: none; border-radius: 4px; cursor: pointer;
      color: var(--vscode-button-foreground); background: var(--vscode-button-background); }
    button.secondary { color: var(--vscode-button-secondaryForeground); background: var(--vscode-button-secondaryBackground); }
  </style>
</head>
<body>
  <h1>Counter</h1>
  <p class="value"><span id="count">${count}</span></p>
  <button id="increment">+1</button>
  <button id="reset" class="secondary">Reset</button>
  <script nonce="${nonce}">
    const vscode = acquireVsCodeApi();
    document.getElementById('increment').addEventListener('click', () => vscode.postMessage('increment'));
    document.getElementById('reset').addEventListener('click', () => vscode.postMessage('reset'));
    window.addEventListener('message', (event) => { document.getElementById('count').textContent = String(event.data.count); });
  </script>
</body>
</html>`;
}

module.exports = { activate, deactivate() {} };
