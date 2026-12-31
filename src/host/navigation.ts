import * as vscode from 'vscode';
import type { HoverStore } from './hover';
import { activeIds, cfg, wordAt } from './config';

export async function showReferences(
  doc: vscode.TextDocument,
  cursor: vscode.Position,
  targets: vscode.Location[],
) {
  if (!targets.length) return;
  if (targets.length > 1) {
    // Normal navigation with 'peek' closes on an explicit open (Enter or double click).
    await vscode.commands.executeCommand('editor.action.goToLocations', doc.uri, cursor, targets, 'peek');
    return;
  }
  // VS Code would jump directly to a single result. Scope this provider to one
  // invocation, one cursor and one document version so Find References can show a list.
  const version = doc.version;
  const provider = vscode.languages.registerReferenceProvider(
    { language: doc.languageId, scheme: 'file' },
    {
      provideReferences(buffer, position, _context, token) {
        if (
          buffer === doc &&
          doc.version === version &&
          position.isEqual(cursor) &&
          !token.isCancellationRequested
        )
          return targets;
      },
    },
  );
  try {
    await vscode.commands.executeCommand('editor.action.findReferences', doc.uri, cursor);
  } finally {
    provider.dispose();
  }
}

interface Gesture {
  editor: vscode.TextEditor;
  position: vscode.Position;
  version: number;
  time: number;
}
type Navigate = (
  pos: vscode.Position,
  token?: vscode.CancellationToken,
) => Promise<vscode.Location | undefined>;
export function navigation(context: vscode.ExtensionContext, hover: HoverStore, run: Navigate) {
  let provider: vscode.Disposable | undefined;
  let aliases: vscode.Disposable | undefined;
  let last: Gesture | undefined;
  let pending: Gesture | undefined;
  const clear = () => {
    last = undefined;
    pending = undefined;
  };
  const refresh = () => {
    provider?.dispose();
    clear();
    const ids = activeIds();
    void vscode.commands.executeCommand('setContext', 'pinpoint.activeLanguages', ids);
    void vscode.commands.executeCommand('setContext', 'pinpoint.f12Languages', cfg().get('f12Languages', []));
    // Keep existing keyboard shortcuts working after uninstalling the Lua-only extension.
    const needsAliases = ids.includes('lua') && !vscode.extensions.getExtension('tonewworld.lua-pinpoint');
    if (!needsAliases) {
      aliases?.dispose();
      aliases = undefined;
    } else if (!aliases) {
      aliases = vscode.Disposable.from(
        ...['navigate', 'definition', 'references'].map((id) =>
          vscode.commands.registerCommand('luaPinpoint.' + id, () => {
            if (vscode.window.activeTextEditor?.document.languageId === 'lua')
              return vscode.commands.executeCommand('pinpoint.' + id);
          }),
        ),
      );
    }
    const enabled = cfg()
      .get<string[]>('mouseLanguages', [])
      .filter((id) => ids.includes(id));
    if (!enabled.length) return;
    provider = vscode.languages.registerDefinitionProvider(
      enabled.map((language) => ({ language, scheme: 'file' })),
      {
        async provideDefinition(doc, pos, token) {
          const editor = vscode.window.activeTextEditor;
          if (
            !editor ||
            editor.document !== doc ||
            token.isCancellationRequested ||
            !vscode.workspace.getWorkspaceFolder(doc.uri)
          )
            return;
          const atCaret = editor.selection.isEmpty && editor.selection.active.isEqual(pos);
          const word = wordAt(doc, pos);
          if (!word) return;
          // Modifier previews also call provideDefinition. Require the preceding
          // mouse selection before starting a query, even for a cached lookup.
          if (
            atCaret &&
            last?.editor === editor &&
            last.version === doc.version &&
            last.position.isEqual(pos) &&
            performance.now() - last.time < 550
          ) {
            clear();
            return run(pos, token);
          }
          const existing = await hover.peek(doc, pos, token);
          if (token.isCancellationRequested) return;
          if (
            existing &&
            (!atCaret ||
              existing.location.uri.fsPath !== doc.uri.fsPath ||
              !existing.location.range.start.isEqual(word.start))
          ) {
            return existing.location;
          }
          if (!atCaret) return;
          // Clicking the current caret emits no mouse selection. Offer a zero-width
          // landing on the word's other edge. Wait for VS Code to actually land
          // before doing work. A passive preview cannot populate any cache.
          const edge = pos.isEqual(word.start) ? word.end : word.start;
          pending = { editor, version: doc.version, position: edge, time: performance.now() };
          return new vscode.Location(doc.uri, edge);
        },
      },
    );
  };
  context.subscriptions.push(
    { dispose: () => provider?.dispose() },
    { dispose: () => aliases?.dispose() },
    vscode.window.onDidChangeActiveTextEditor(clear),
    vscode.window.onDidChangeTextEditorSelection((e) => {
      const hit = pending;
      clear();
      if (
        e.textEditor !== vscode.window.activeTextEditor ||
        e.selections.length !== 1 ||
        !e.selections[0].isEmpty
      )
        return;
      const position = e.selections[0].active;
      if (e.kind === vscode.TextEditorSelectionChangeKind.Mouse) {
        last = {
          editor: e.textEditor,
          position,
          time: performance.now(),
          version: e.textEditor.document.version,
        };
      } else if (
        hit &&
        e.kind !== vscode.TextEditorSelectionChangeKind.Keyboard &&
        hit.editor === e.textEditor &&
        hit.version === e.textEditor.document.version &&
        hit.position.isEqual(position) &&
        performance.now() - hit.time < 800
      ) {
        void run(position);
      }
    }),
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (
        ['languages', 'preferLuaPinpoint', 'mouseLanguages', 'f12Languages'].some((k) =>
          e.affectsConfiguration('pinpoint.' + k),
        )
      )
        refresh();
    }),
    vscode.extensions.onDidChange(refresh),
  );
  refresh();
}
