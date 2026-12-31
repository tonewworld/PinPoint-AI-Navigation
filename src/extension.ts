import * as vscode from 'vscode';
import path from 'node:path';
import { policyFor } from './adapters/evidence';
import { DecisionCache } from './core/cache';
import type { Action, ModelProvider, Outcome, Query } from './core/contracts';
import { resolve } from './core/engine';
import { plan } from './core/plan';
import { Source } from './core/text';
import {
  configExtensions,
  configNames,
  configStamp,
  findRipgrep,
  MAX_BYTES,
  MAX_SEARCH_BYTES,
  Ripgrep,
} from './core/workspace';
import { languages } from './core/languages';
import { WorkerAnalyzer } from './worker/client';
import { createModel } from './models';
import { profile } from './models/config';
import { settings } from './host/settings';
import {
  activeIds,
  cfg,
  days,
  folderOf,
  number,
  profileHash,
  say,
  scope,
  status,
  wordAt,
} from './host/config';
import { HoverStore } from './host/hover';
import { Privacy } from './host/privacy';
import { navigation, showReferences } from './host/navigation';
import { modified, verify } from './host/verify';
import type { Register } from './host/types';

type Result = Outcome & { elapsedMs: number };
let current: AbortController | undefined;
export function deactivate() {
  current?.abort();
}

export function activate(context: vscode.ExtensionContext) {
  if (!vscode.workspace.isTrusted) return;
  const log = vscode.window.createOutputChannel('Pinpoint');
  const analyzer = new WorkerAnalyzer();
  const warn = () => log.appendLine('Workspace cache unavailable.');
  const cache = new DecisionCache(context.storageUri?.fsPath, warn);
  const privacy = new Privacy(context);
  const hover = new HoverStore(context, warn);
  context.subscriptions.push(log, analyzer, { dispose: deactivate });
  let watching = false;
  function watch() {
    if (watching) return;
    watching = true;
    const suffixes = [...new Set(languages.flatMap((l) => l.extensions))];
    const pattern =
      '**/{' +
      [
        ...suffixes.map((ext) => '*.' + ext),
        ...configNames,
        ...configExtensions.map((ext) => '*.' + ext),
      ].join(',') +
      '}';
    const watcher = vscode.workspace.createFileSystemWatcher(pattern);
    const invalidate = (uri: vscode.Uri) => {
      cache.invalidate();
      if (
        configNames.includes(path.basename(uri.fsPath)) ||
        configExtensions.includes(path.extname(uri.fsPath).slice(1))
      )
        void hover.clear();
    };
    context.subscriptions.push(
      watcher,
      watcher.onDidCreate(invalidate),
      watcher.onDidDelete(invalidate),
      watcher.onDidChange(invalidate),
    );
  }
  const invalidate = () => {
    deactivate();
    cache.invalidate();
  };
  context.subscriptions.push(
    vscode.workspace.onDidChangeWorkspaceFolders(invalidate),
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (e.affectsConfiguration('pinpoint')) invalidate();
    }),
  );

  async function guarded<T>(action: () => T | PromiseLike<T>) {
    try {
      return await action();
    } catch (error) {
      if ((error as Error).name === 'AbortError') return;
      const message = (error as Error).message;
      const show = say('Settings', '设置');
      void vscode.window.showWarningMessage('Pinpoint · ' + message, show).then((choice) => {
        if (choice) void vscode.commands.executeCommand('pinpoint.settings');
      });
      if (context.extensionMode === vscode.ExtensionMode.Test) throw error;
    }
  }
  const register: Register = (name, handler) =>
    context.subscriptions.push(vscode.commands.registerCommand('pinpoint.' + name, () => guarded(handler)));
  settings(register, context.secrets);
  register('cancel', deactivate);
  register('log', () => log.show(true));
  register('resetConsent', () => {
    deactivate();
    return privacy.clear();
  });
  register('clearCache', async () => {
    deactivate();
    await Promise.all([cache.clear(), hover.clear()]);
    status(say('Workspace cache cleared.', '当前工作区缓存已清空。'));
  });
  register('cacheInfo', async () => {
    const jumps = await cache.info(days());
    const docs = await hover.info();
    const kb = Math.ceil((jumps.bytes + docs.bytes) / 1024);
    const message = say(
      'Memory ' +
        jumps.hot +
        ' · Decisions ' +
        jumps.entries +
        ' · Hover ' +
        docs.entries +
        ' · ' +
        kb +
        ' KiB on disk',
      '内存 ' +
        jumps.hot +
        ' 条 · 判断 ' +
        jumps.entries +
        ' 条 · 悬停 ' +
        docs.entries +
        ' 条 · 磁盘 ' +
        kb +
        ' KiB',
    );
    status(message);
    return { jumps, hover: docs };
  });
  for (const mode of ['navigate', 'definition', 'references'] as const) register(mode, () => run(mode));
  register('preview', () => run('navigate', undefined, undefined, true));
  const mouse = async (pos: vscode.Position, token?: vscode.CancellationToken) => {
    const result = await guarded(() => run('navigate', pos, token));
    return result instanceof vscode.Location ? result : undefined;
  };
  navigation(context, hover, mouse);

  async function run(
    action: Action,
    clicked?: vscode.Position,
    token?: vscode.CancellationToken,
    preview = false,
  ): Promise<Result | vscode.Location | undefined> {
    const start = performance.now();
    const editor = vscode.window.activeTextEditor;
    if (!editor || !activeIds().includes(editor.document.languageId) || !vscode.workspace.isTrusted) return;
    const doc = editor.document;
    const uri = doc.uri;
    const cursor = clicked ?? editor.selection.active;
    if (token?.isCancellationRequested || !editor.selection.active.isEqual(cursor)) return;
    const range = wordAt(doc, cursor);
    if (!range) {
      status(say('Place the cursor on an identifier.', '请将光标放在标识符上。'));
      return;
    }
    if (doc.offsetAt(doc.lineAt(doc.lineCount - 1).range.end) > MAX_BYTES)
      throw new Error(say('Source exceeds 2 MiB.', '源文件超过 2 MiB。'));
    const folder = folderOf(uri).uri.fsPath;
    const config = cfg(uri);
    const originalVersion = doc.version;
    const settingsFingerprint = profileHash(config);
    const timeoutMs = number('timeoutMs', 30000, 1000, 120000);
    deactivate();
    const controller = (current = new AbortController());
    const { signal } = controller;
    const subscription = token?.onCancellationRequested(() => controller.abort());
    const progress = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 500);
    progress.command = 'pinpoint.cancel';
    progress.text = '$(sync~spin) Pinpoint  $(close)';
    progress.tooltip = say('Cancel the active query', '取消当前查询');
    progress.show();
    let remaining = timeoutMs;
    let resumed = performance.now();
    let timer: NodeJS.Timeout;
    const resume = () => {
      resumed = performance.now();
      timer = setTimeout(
        () => controller.abort(new Error(say('Query timed out.', '查询超时。'))),
        Math.max(1, remaining),
      );
    };
    async function prompt<T>(op: () => PromiseLike<T>): Promise<T> {
      clearTimeout(timer);
      remaining -= performance.now() - resumed;
      try {
        return await op();
      } finally {
        if (!signal.aborted) resume();
      }
    }
    resume();
    try {
      const roots = await scope(uri, doc.languageId);
      const file = uri.fsPath;
      const language = doc.languageId;
      const dirty = modified({ ...roots, language }, file);
      const edits = new Map<string, string | null>();
      let budget = MAX_SEARCH_BYTES;
      for (const buffer of dirty) {
        if (buffer.offsetAt(buffer.lineAt(buffer.lineCount - 1).range.end) > Math.min(MAX_BYTES, budget)) {
          edits.set(buffer.uri.fsPath, null);
          continue;
        }
        const value = buffer.getText();
        const bytes = Buffer.byteLength(value);
        if (bytes > Math.min(MAX_BYTES, budget)) edits.set(buffer.uri.fsPath, null);
        else {
          edits.set(buffer.uri.fsPath, value);
          budget -= bytes;
        }
      }
      const versions = new Map(dirty.map((d) => [d, d.version]));
      const check = () => {
        signal.throwIfAborted();
        const live = modified({ ...roots, language }, file);
        if (
          editor !== vscode.window.activeTextEditor ||
          doc.version !== originalVersion ||
          !editor.selection.active.isEqual(cursor) ||
          versions.size !== live.length ||
          live.some((d) => versions.get(d) !== d.version)
        ) {
          throw new Error(
            say('The editor changed. Run the query again.', '光标或编辑内容已变化，请重新查询。'),
          );
        }
      };
      check();
      const query: Query = {
        ...roots,
        language,
        file,
        text: doc.getText(),
        symbol: doc.getText(range),
        offset: doc.offsetAt(range.start),
        action,
        dirty: edits,
        maxFiles: number('maxFiles', 160, 1, 500),
        maxBatches: number('maxBatches', 3, 1, 4),
        configStamp: await configStamp(file, folder),
      };
      const dependencies = {
        analyzer,
        policyFor,
        search: new Ripgrep(findRipgrep(vscode.env.appRoot, config.get<string>('ripgrepPath'))),
        rules: config.get<boolean>('projectSemanticsEnabled') ? config.get('projectSemantics', []) : [],
      };
      if (preview) {
        const p = await plan(query, dependencies, signal);
        check();
        await privacy.show(p.requests, {
          language,
          sourceRoots: roots.roots.length,
          mode: p.mode,
          local: p.certain.length,
          candidates: p.total,
          partial: p.partial,
          matchedRules: p.rules,
          invalidRules: p.invalid,
          modelRequests: p.requests.length,
          sent: false,
        });
        return;
      }
      const caching = config.get<boolean>('cache');
      if (caching) watch();
      // Only construct the actual service if a model request is necessary.
      // A missing API key or invalid custom server cannot block lexical navigation.
      let provider: ModelProvider | undefined;
      const model: ModelProvider = {
        key: settingsFingerprint,
        label: config.get<string>('provider', ''),
        choose: (payload, signal) =>
          (provider ??= createModel(profile(config), (k) => context.secrets.get(k))).choose(payload, signal),
      };
      const result = await resolve(
        query,
        {
          ...dependencies,
          check,
          cache: caching ? cache : undefined,
          model,
          days: days(),
          threshold: number('confidenceThreshold', 85, 0, 100),
          approve: async (requests) => prompt(() => privacy.approve(roots, profile(config), requests)),
          pick: async (candidates, suggested, confidence) =>
            prompt(async () => {
              const items = candidates
                .map((candidate, i) => ({
                  index: i,
                  label: candidate.label + ':' + (candidate.row + 1) + ':' + (candidate.col + 1),
                  description: i === suggested ? say('Model suggestion', '模型建议') : '',
                  detail: candidate.snippet,
                }))
                .sort((a, b) => Number(b.index === suggested) - Number(a.index === suggested));
              const cancel = new vscode.CancellationTokenSource();
              const stop = () => cancel.cancel();
              signal.addEventListener('abort', stop, { once: true });
              try {
                const item = await vscode.window.showQuickPick(
                  items,
                  {
                    title:
                      say('Pinpoint · Choose a definition', 'Pinpoint · 选择定义') +
                      (confidence === undefined ? '' : ' · ' + confidence + '/100'),
                    matchOnDetail: true,
                  },
                  cancel.token,
                );
                return item?.index;
              } finally {
                signal.removeEventListener('abort', stop);
                cancel.dispose();
              }
            }),
        },
        signal,
      );
      if (!result) return;
      check();
      const targets = await verify(query, result.targets, signal).catch((error) => {
        cache.invalidate();
        throw error;
      });
      check();
      if (targets.length && result.mode === 'definition' && !token) {
        const destination = await vscode.workspace.openTextDocument(targets[0].uri);
        check();
        if (
          !new Source({
            file: destination.uri.fsPath,
            language: destination.languageId,
            text: destination.getText(),
          }).matches(result.targets[0], query.symbol)
        ) {
          cache.invalidate();
          throw new Error(say('The definition changed.', '定义已变化。'));
        }
        const view = await vscode.window.showTextDocument(destination, {
          preview: true,
          selection: targets[0].range,
        });
        view.revealRange(targets[0].range, vscode.TextEditorRevealType.InCenterIfOutsideViewport);
      } else if (targets.length && result.mode === 'references') {
        await showReferences(doc, cursor, targets);
      }
      if (caching && !signal.aborted && doc.version === originalVersion && result.declaration) {
        await hover.remember(query.symbol, new Source(query).point(query.offset), result, roots, language);
      }
      const elapsedMs = Math.round(performance.now() - start);
      const { mode, decision, stats, cache: hit } = result;
      log.appendLine(
        JSON.stringify({
          at: new Date().toISOString(),
          language,
          mode,
          decision,
          cache: hit,
          elapsedMs,
          ...stats,
        }),
      );
      const label =
        mode === 'references'
          ? say(targets.length + ' references', targets.length + ' 处引用')
          : targets.length
            ? say('Definition found', '已定位定义')
            : say('No matching definition', '没有匹配的定义');
      const via =
        hit === 'memory' || hit === 'disk'
          ? say('cache', '缓存')
          : decision === 'local'
            ? say('local', '本地确认')
            : decision === 'manual'
              ? say('selected', '手动选择')
              : stats.sent
                ? model.label
                : say('search', '本地检索');
      status(
        [label, stats.partial ? say('Incomplete results', '结果不完整') : '', via, elapsedMs + ' ms']
          .filter(Boolean)
          .join(' · '),
      );
      if (token) return !token.isCancellationRequested && mode === 'definition' ? targets[0] : undefined;
      return { ...result, elapsedMs };
    } catch (error) {
      if (signal.aborted && signal.reason?.name === 'AbortError') return;
      throw signal.reason ?? error;
    } finally {
      subscription?.dispose();
      clearTimeout(timer!);
      progress.dispose();
      if (current === controller) current = undefined;
    }
  }
  if (context.extensionMode === vscode.ExtensionMode.Test)
    return { privacy, mouse, analyzer, storage: context.storageUri?.fsPath };
}
