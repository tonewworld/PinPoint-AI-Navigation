'use strict';
const vscode = require('vscode');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs/promises');
const { once } = require('node:events');
const { setTimeout: wait } = require('node:timers/promises');
const http = require('node:http');
const cmd = (id, ...args) => vscode.commands.executeCommand(id, ...args);
const runCmd = (name) => cmd('pinpoint.' + name);
const config = (key, value) =>
  vscode.workspace.getConfiguration('pinpoint').update(key, value, vscode.ConfigurationTarget.Global);
async function until(check, msg) {
  for (let i = 0; i < 100; i++) {
    if (check()) return;
    await wait(30);
  }
  throw new Error(msg);
}
async function list(editor, origin, result) {
  const showing = () =>
    vscode.window.visibleTextEditors.some(
      (view) =>
        view.viewColumn == null &&
        result.targets.some((t) => t.file === view.document.fileName && t.row === view.selection.start.line),
    );
  await until(showing, 'missing native reference preview');
  assert.ok(editor.selection.active.isEqual(origin), 'list moved the original cursor');
  if (editor.document.languageId === 'lua') {
    assert.deepEqual(
      await cmd('vscode.executeReferenceProvider', editor.document.uri, origin),
      [],
      'one-shot reference provider leaked',
    );
  }
  await cmd('editor.action.findReferences', editor.document.uri, origin);
  await until(() => !showing(), 'reference preview stayed open');
}
async function hover(doc, pos) {
  const hits = await cmd('vscode.executeHoverProvider', doc.uri, pos);
  return hits
    .flatMap((h) => h.contents)
    .map((c) => c.value ?? c)
    .join(' ')
    .replaceAll('&nbsp;', ' ');
}
async function run() {
  const stage = process.env.PINPOINT_STAGE;
  const first = stage === 'first';
  let focused = vscode.window.state.focused;
  const listener = vscode.window.onDidChangeWindowState((state) => {
    focused ||= state.focused;
  });
  const root = vscode.workspace.workspaceFolders[0].uri.fsPath;
  const extension = vscode.extensions.getExtension('tonewworld.pinpoint-ai-navigation');
  assert.ok(extension);
  assert.equal(vscode.workspace.isTrusted, true, 'temporary fixture workspace not trusted');
  const api = await extension.activate();
  assert.ok(api, 'missing test harness');
  const queries = [];
  let approvals = 0;
  const server = http.createServer(async (req, res) => {
    let data = '';
    for await (const chunk of req) data += chunk;
    const body = JSON.parse(data);
    const payload = JSON.parse(body.messages[1].content);
    queries.push(payload);
    const ids = payload.candidates
      .filter(([, file, line]) =>
        payload.mode === 'definition' ? file.endsWith('Canvas.cs') : line.includes('canvas.'),
      )
      .map(([id]) => id);
    const content = JSON.stringify({ ids, confidence: 99 });
    res.end(JSON.stringify({ choices: [{ message: { content } }] }));
  });
  async function at(name, symbol, index = 0) {
    const doc = await vscode.workspace.openTextDocument(path.join(root, name));
    const editor = await vscode.window.showTextDocument(doc, {
      preview: false,
      viewColumn: vscode.ViewColumn.One,
    });
    let offset = -1;
    for (let i = 0; i <= index; i++) offset = doc.getText().indexOf(symbol, offset + 1);
    assert.ok(offset >= 0);
    const pos = doc.positionAt(offset + 1);
    editor.selection = new vscode.Selection(pos, pos);
    return { editor, doc, pos };
  }
  try {
    assert.equal(api.analyzer.running, false);
    const shortcut = extension.packageJSON.contributes.keybindings.find((k) => k.mac === 'cmd+enter');
    assert.equal(shortcut.command, 'pinpoint.navigate');
    if (first) {
      const { migrationPlan, applyMigration } = require(
        path.join(extension.extensionPath, 'out/host/migration.js'),
      );
      const draft = migrationPlan();
      assert.ok(draft.some((c) => c.key === 'languagePaths'));
      assert.ok(draft.some((c) => c.key === 'projectSemantics'));
      assert.ok(draft.some((c) => c.key === 'crossFolderLanguages'));
      assert.deepEqual(draft, migrationPlan());
      await applyMigration(draft);
      assert.deepEqual(migrationPlan(), [], 'repeat import should not change existing settings');
      const imported = vscode.workspace.getConfiguration('pinpoint');
      assert.deepEqual(imported.get('crossFolderLanguages'), ['lua']);
      assert.deepEqual(imported.get('f12Languages'), ['lua']);
      assert.equal(imported.get('magpieModel'), 'test-model');
      assert.deepEqual(imported.get('projectSemantics')[0].languages, ['lua']);
      assert.equal(imported.get('projectSemantics')[0].profile, 'dataModel');
      const outside = await at('Import.lua', 'checksum');
      const jump = await cmd('luaPinpoint.navigate');
      assert.equal(jump.mode, 'definition');
      assert.equal(jump.stats.total, 1);
      assert.equal(jump.stats.sent, 0);
      assert.equal(
        jump.targets[0].file,
        path.join(vscode.workspace.workspaceFolders[1].uri.fsPath, 'src', 'Library.lua'),
      );
      assert.match(await hover(outside.doc, outside.pos), /Verify payload/);
      const goBack = await at('Import.lua', 'checksum');
      assert.equal((await runCmd('navigate')).cache, 'memory');
      assert.match(await hover(goBack.doc, goBack.pos), /Verify payload/);
      await at('Import.lua', 'checksum');
      await vscode.workspace
        .getConfiguration('pinpoint')
        .update('crossFolderLanguages', [], vscode.ConfigurationTarget.Workspace);
      assert.equal((await runCmd('navigate')).targets.length, 0);
      assert.equal(await hover(outside.doc, outside.pos), '');
      await vscode.workspace
        .getConfiguration('pinpoint')
        .update('crossFolderLanguages', ['lua'], vscode.ConfigurationTarget.Workspace);
      await config('provider', 'compatible');
      for (const ext of ['py', 'js', 'jsx', 'ts', 'tsx', 'c', 'cpp']) {
        const { editor, doc } = await at('Demo.' + ext, 'total', 1);
        const def = await runCmd('navigate');
        assert.equal(def.decision, 'local', doc.languageId);
        assert.equal(def.mode, 'definition');
        assert.equal(editor.selection.start.line, 0);
        assert.equal(doc.getText(editor.selection), 'total');
      }
      const unicode = await at('Names.ts', '$名称', 1);
      const measured = await runCmd('navigate');
      assert.equal(measured.mode, 'definition');
      assert.equal(unicode.doc.getText(unicode.editor.selection), '$名称');
      assert.equal(unicode.editor.selection.start.character, unicode.doc.lineAt(1).text.indexOf('$名称'));
      const local = await at('Bindings.lua', 'count');
      const r = await runCmd('navigate');
      assert.equal(r.targets.length, 3);
      assert.equal(r.stats.sent, 0);
      await list(local.editor, local.pos, r);
      assert.match(await hover(local.doc, local.pos), /Total items/);
      const inner = await at('Bindings.lua', 'count', 3);
      const one = await runCmd('navigate');
      assert.equal(one.targets.length, 1);
      await list(inner.editor, inner.pos, one);
      assert.doesNotMatch(await hover(inner.doc, inner.pos), /Total items/);
      const use = await at('Call.lua', 'close');
      assert.equal(await hover(use.doc, use.pos), '');
      const passive = await cmd('vscode.executeDefinitionProvider', use.doc.uri, use.pos);
      assert.ok(Array.isArray(passive));
      assert.equal(queries.length, 0);
      assert.equal(await hover(use.doc, use.pos), '');
      const location = await api.mouse(use.pos, new vscode.CancellationTokenSource().token);
      assert.ok(location instanceof vscode.Location);
      assert.equal(path.basename(location.uri.fsPath), 'View.lua');
      assert.match(await hover(use.doc, use.pos), /View:close/);
      const change = new vscode.WorkspaceEdit();
      change.insert(location.uri, new vscode.Position(0, 0), '-- previous location is now stale\n');
      assert.ok(await vscode.workspace.applyEdit(change));
      assert.equal(await hover(use.doc, use.pos), '', 'a changed definition must hide stale hover text');
      const edited = await runCmd('navigate');
      assert.equal(edited.targets[0].row, 3, 'unsaved target should override disk contents');
      assert.ok(await vscode.window.activeTextEditor.document.save());
      server.listen(0, '127.0.0.1');
      await once(server, 'listening');
      await config('magpieBaseUrl', 'http://127.0.0.1:' + server.address().port + '/v1');
      await config('provider', 'magpie');
      await vscode.workspace
        .getConfiguration('pinpoint')
        .update(
          'projectSemantics',
          [
            ...imported.get('projectSemantics'),
            { languages: ['csharp'], symbols: ['Paint'], prompt: 'Sample preference for {symbol}' },
          ],
          vscode.ConfigurationTarget.Workspace,
        );
      await config('mouseLanguages', ['lua', 'csharp']);
    }
    const caller = await at('Window.cs', 'Paint');
    if (first) {
      assert.equal(await hover(caller.doc, caller.pos), '');
      await runCmd('preview');
      const preview = vscode.window.activeTextEditor.document;
      assert.equal(preview.uri.scheme, 'pinpoint-request');
      const data = JSON.parse(preview.getText());
      assert.equal(data.requests[0].candidates.length, 2, 'a second workspace folder leaked into search');
      assert.equal(data.requests[0].projectConventions, 'Sample preference for Paint');
      assert.equal(queries.length, 0);
      await cmd('workbench.action.closeActiveEditor');
      await at('Window.cs', 'Paint');
      api.privacy.approve = async () => false;
      assert.equal(await runCmd('navigate'), undefined);
      assert.equal(queries.length, 0);
    } else {
      assert.match(await hover(caller.doc, caller.pos), /Draw the selected layer/);
      assert.equal(api.analyzer.running, false, 'cached hover started a worker');
    }
    api.privacy.approve = async () => {
      approvals++;
      return first;
    };
    const result = await runCmd('navigate');
    assert.equal(result?.cache, first ? 'miss' : 'disk', JSON.stringify(result));
    assert.equal(result.targets[0].row, 3);
    assert.equal(path.basename(vscode.window.activeTextEditor.document.fileName), 'Canvas.cs');
    assert.equal(
      vscode.window.activeTextEditor.document.getText(vscode.window.activeTextEditor.selection),
      'Paint',
    );
    const again = await at('Window.cs', 'Paint');
    assert.match(await hover(again.doc, again.pos), /Draw the selected layer/);
    assert.equal((await runCmd('navigate')).cache, 'memory');
    if (first) {
      assert.equal(queries[0].projectConventions, 'Sample preference for Paint');
      const def = await at('Canvas.cs', 'Paint');
      const refs = await runCmd('navigate');
      assert.equal(refs.mode, 'references');
      assert.deepEqual(
        refs.targets.map((h) => h.row),
        [3, 5],
      );
      await list(def.editor, def.pos, refs);
      assert.equal(queries.length, 2);
      const file = path.join(api.storage, 'decisions-v1.json');
      const cached = await fs.readFile(file, 'utf8');
      assert.doesNotMatch(cached, /Sample preference|Paint|Canvas|Window/);
      const docs = await fs.readFile(path.join(api.storage, 'hover-v1.json'), 'utf8');
      assert.doesNotMatch(docs, /Draw the selected layer|Sample preference|namespace Studio/);
      assert.ok(!docs.includes(root));
    } else {
      assert.equal(approvals, 0);
      const hit = await at('Window.cs', 'Paint');
      await config('mouseLanguages', []);
      assert.match(await hover(hit.doc, hit.pos), /Draw the selected layer/);
      await runCmd('clearCache');
      const info = await runCmd('cacheInfo');
      assert.equal(info.jumps.entries, 0);
      assert.equal(info.hover.entries, 0);
      assert.equal(await hover(hit.doc, hit.pos), '');
      await config('languages', ['lua']);
      assert.equal(await runCmd('navigate'), undefined);
    }
    assert.equal(focused, false, 'test window received focus');
    console.log('PASS', stage, result.cache, queries.length, 'unfocused');
  } finally {
    server.close();
    listener.dispose();
  }
}
module.exports = { run };
