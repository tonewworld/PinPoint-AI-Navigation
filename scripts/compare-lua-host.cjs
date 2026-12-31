// Runs only inside an isolated VS Code extension test window on macOS.
'use strict';
const vscode = require('vscode');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { setTimeout: delay } = require('node:timers/promises');
const { commands, window, workspace } = vscode;

// Sum only the tested extension host and its language process. Never include
// the renderer, main process or processes belonging to other VS Code windows.
function sample(kind, analyzer, phase) {
  const pids = [String(process.pid)];
  if (kind === 'emmy') {
    const pid = execFileSync('/usr/bin/pgrep', ['-P', pids[0], '-x', 'emmylua_ls'], {
      encoding: 'utf8',
    }).trim();
    assert.match(pid, /^\d+$/, 'Expected one running EmmyLua server');
    pids.push(pid);
  } else if (kind === 'pinpoint') {
    assert.equal(analyzer.running, phase === 'warm');
    if (analyzer.running) pids.push(String(analyzer.pid));
  }
  const meter = path.join(process.env.PINPOINT_BENCH_DIR, '..', 'footprint');
  const bytes = execFileSync(meter, pids, { encoding: 'utf8' }).trim().split(/\s+/).map(Number);
  assert.ok(bytes.length === pids.length && bytes.every((n) => Number.isSafeInteger(n) && n > 0));
  const [hostBytes, workerBytes = 0] = bytes;
  return { hostBytes, workerBytes };
}

async function run() {
  const dir = process.env.PINPOINT_BENCH_DIR;
  const kind = process.env.PINPOINT_BENCH_KIND;
  assert.ok(dir && ['baseline', 'pinpoint', 'emmy'].includes(kind));
  let focused = window.state.focused;
  const listener = window.onDidChangeWindowState((s) => {
    focused ||= s.focused;
  });
  const target = path.join(dir, 'result.json');
  try {
    assert.ok(!focused && workspace.isTrusted);
    const root = workspace.workspaceFolders[0].uri.fsPath;
    assert.equal(root, path.join(dir, '..', 'fixture'));
    const data = { kind, vscode: vscode.version, samples: {}, jumps: [] };
    const ext = (id) => vscode.extensions.getExtension(id);
    const pin = ext('tonewworld.pinpoint-ai-navigation');
    const emmy = ext('tangzx.emmylua');
    assert.equal(Boolean(pin), kind === 'pinpoint');
    assert.equal(Boolean(emmy), kind === 'emmy');
    const source = await workspace.openTextDocument(path.join(root, 'Main.lua'));
    const position = source.positionAt(source.getText().indexOf('blendSwatch') + 1);
    const selection = new vscode.Range(position, position);
    const show = () => window.showTextDocument(source, { selection, preview: false });
    await show();
    assert.equal(source.languageId, 'lua');
    const api = await (pin ?? emmy)?.activate();
    if (pin)
      api.privacy.approve = async () => {
        throw new Error('Benchmark must stay local.');
      };
    const snapshot = async (name, start, offset) => {
      const samples = (data.samples[name] = []);
      for (let i = 0; i < 5; i++) {
        await delay(Math.max(0, start + offset + i * 250 - performance.now()));
        samples.push(sample(kind, api?.analyzer, name));
      }
    };
    await snapshot('before', performance.now(), 19000);
    const destination = path.join(root, 'Palette.lua');
    const atTarget = () => {
      const editor = window.activeTextEditor;
      return editor?.document.fileName === destination && editor.selection.active.line === 1;
    };
    for (let i = 0; i < 11; i++) {
      await show();
      await delay(120);
      assert.equal(window.activeTextEditor.document, source);
      assert.ok(window.activeTextEditor.selection.active.isEqual(position));
      if (kind === 'baseline') {
        const doc = await workspace.openTextDocument(destination);
        await window.showTextDocument(doc, { preview: true, selection: doc.lineAt(1).range });
        continue;
      }
      // Use the same end point for both commands. The command Promise can
      // finish before or after VS Code notifies the host of the new editor.
      let elapsed;
      const reached = () => {
        if (elapsed === undefined && atTarget()) elapsed = performance.now() - start;
      };
      const events = [
        window.onDidChangeActiveTextEditor(reached),
        window.onDidChangeTextEditorSelection(reached),
      ];
      const start = performance.now();
      try {
        const result = await commands.executeCommand(
          pin ? 'pinpoint.definition' : 'editor.action.revealDefinition',
        );
        if (pin) {
          assert.equal(result.decision, 'local');
          assert.equal(result.stats.sent, 0);
          assert.equal(result.stats.partial, false);
          if (i === 0) data.analyzedFiles = result.stats.scanned;
          assert.equal(result.cache, i === 0 ? 'miss' : 'memory');
        }
        while (!atTarget() && performance.now() - start < 8000) await delay(5);
        assert.ok(atTarget(), 'Expected Palette.lua at line 2');
        assert.ok(elapsed !== undefined, 'Missing editor transition');
        data.jumps.push(Math.round(elapsed * 100) / 100);
      } finally {
        events.forEach((e) => e.dispose());
      }
    }
    const last = performance.now();
    const parser = api?.analyzer?.pid;
    await snapshot('warm', last, 500);
    await snapshot('idle', last, 19000);
    if (pin) assert.throws(() => process.kill(parser, 0), { code: 'ESRCH' });
    assert.equal(focused, false, 'Test stole focus');
    fs.writeFileSync(target, JSON.stringify(data));
  } catch (error) {
    fs.writeFileSync(path.join(dir, 'failure.txt'), String(error.stack));
    throw error;
  } finally {
    listener.dispose();
  }
}
module.exports = { run };
