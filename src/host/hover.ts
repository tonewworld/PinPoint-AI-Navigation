import * as vscode from 'vscode';
import fs from 'node:fs/promises';
import path from 'node:path';
import { Table, isHash, cacheVersion } from '../core/cache';
import type { Outcome, Point, SearchScope } from '../core/contracts';
import { languageFor, languages, spec } from '../core/languages';
import { MAX_BYTES, inScope, rootOf, safeFile } from '../core/workspace';
import { fingerprint, hash, normalized } from '../core/text';
import { describe } from '../adapters/comments';
import { activeIds, cfg, scope, days, wordAt, profileHash, selectedFolders } from './config';

interface RecordValue {
  at: number;
  source: string;
  target: string;
  root: string;
  path: string;
  row: number;
  col: number;
}
const validPath = (s: string) =>
  typeof s === 'string' &&
  s.length > 0 &&
  s.length <= 1024 &&
  !path.isAbsolute(s) &&
  !s.split(/[\\/]/).includes('..') &&
  !s.includes('\0') &&
  !!languageFor(s);
const coordinate = (value: number) => Number.isSafeInteger(value) && value >= 0 && value < MAX_BYTES;
const valid = (v: RecordValue) =>
  isHash(v.source) &&
  isHash(v.target) &&
  isHash(v.root) &&
  validPath(v.path) &&
  coordinate(v.row) &&
  coordinate(v.col);
const limit = 256;
export class HoverStore {
  private readonly table: Table<RecordValue>;
  private hashes = new WeakMap<vscode.TextDocument, { version: number; hash: string }>();
  constructor(context: vscode.ExtensionContext, warn: () => void) {
    const store = context.storageUri?.fsPath;
    this.table = new Table<RecordValue>(
      store && path.join(store, 'hover-v1.json'),
      limit,
      128 * 1024,
      valid,
      warn,
    );
    context.subscriptions.push(
      vscode.languages.registerHoverProvider(
        languages.map((s) => ({ scheme: 'file', language: s.id })),
        {
          provideHover: async (doc, pos, token) => {
            const hit = await this.peek(doc, pos, token);
            if (!hit || token.isCancellationRequested) return;
            const md = new vscode.MarkdownString();
            md.isTrusted = false;
            md.supportHtml = false;
            md.appendCodeblock(hit.details.signature.replace(/\x60{3,}/g, '\x60\x60'), hit.language);
            if (hit.details.comments) md.appendMarkdown('\n\n').appendText(hit.details.comments);
            return new vscode.Hover(md, hit.range);
          },
        },
      ),
    );
  }
  clear() {
    return this.table.clear();
  }
  info() {
    return this.table.info(days());
  }
  private enabled() {
    return cfg().get('cache') && cfg().get('hover');
  }
  private digest(doc: vscode.TextDocument) {
    if (doc.offsetAt(doc.lineAt(doc.lineCount - 1).range.end) > MAX_BYTES) return;
    const previous = this.hashes.get(doc);
    if (previous?.version === doc.version) return previous.hash;
    const value = hash(doc.getText());
    this.hashes.set(doc, { version: doc.version, hash: value });
    return value;
  }
  private profile(uri: vscode.Uri, language: string) {
    const c = cfg(uri);
    return fingerprint([
      cacheVersion,
      profileHash(c),
      selectedFolders(uri, language),
      ...['sourceRoots', 'exclude', 'projectSemantics', 'projectSemanticsEnabled', 'confidenceThreshold'].map(
        (k) => c.get(k),
      ),
    ]);
  }
  private slot(profile: string, point: Pick<Point, 'file' | 'row' | 'col'>, name: string) {
    return fingerprint([profile, point.file, point.row, point.col, name]);
  }
  async remember(name: string, origin: Point, result: Outcome, scope: SearchScope, language: string) {
    const target = result.declaration;
    if (!target || !this.enabled()) return;
    const root = rootOf(target.file, scope);
    if (!root) return;
    const config = this.profile(vscode.Uri.file(origin.file), language);
    const sites = result.sites ?? (result.mode === 'references' ? result.targets : []);
    const values = [...sites.slice(-limit + 2), origin, target];
    const dest = {
      root: hash(root),
      path: path.relative(root, target.file),
      target: target.hash,
      row: target.row,
      col: target.col,
    };
    await this.table.put(
      values.map((v) => [this.slot(config, v, name), { ...dest, source: v.hash }]),
      days(),
    );
  }
  async peek(doc: vscode.TextDocument, pos: vscode.Position, token: vscode.CancellationToken) {
    if (
      token.isCancellationRequested ||
      !this.enabled() ||
      !activeIds().includes(doc.languageId) ||
      !vscode.workspace.getWorkspaceFolder(doc.uri)
    )
      return;
    const range = wordAt(doc, pos);
    if (!range) return;
    const version = doc.version;
    const symbol = doc.getText(range);
    const config = this.profile(doc.uri, doc.languageId);
    const slot = this.slot(
      config,
      { file: doc.uri.fsPath, row: range.start.line, col: range.start.character },
      symbol,
    );
    const saved = await this.table.get(slot, days());
    if (!saved || saved.source !== this.digest(doc) || token.isCancellationRequested) return;
    // A hit can read exactly one previously verified file. Never launch the parser or rg here.
    try {
      const current = await scope(doc.uri, doc.languageId);
      const root = current.roots.find((r) => hash(r) === saved.root);
      if (!root || !inScope(doc.uri.fsPath, current, doc.languageId)) return;
      const file = path.resolve(root, saved.path);
      if (!inScope(file, current, doc.languageId) || !(await safeFile(file, current))) return;
      const language = languageFor(file, doc.languageId)!;
      if (spec(language).family !== spec(doc.languageId).family) return;
      const open = () =>
        vscode.workspace.textDocuments.find((t) => t.uri.scheme === 'file' && t.uri.fsPath === file);
      const target = open();
      let line: (row: number) => string | undefined;
      if (target) {
        if (this.digest(target) !== saved.target) return;
        line = (row) => (row >= 0 && row < target.lineCount ? target.lineAt(row).text : undefined);
      } else {
        const text = normalized(await fs.readFile(file, 'utf8'));
        if (open()?.isDirty || hash(text) !== saved.target) return;
        const lines = text.split(/\r?\n/);
        line = (row) => lines[row];
      }
      const details = describe(language, line, saved.row, saved.col, symbol);
      if (
        !details ||
        token.isCancellationRequested ||
        doc.isClosed ||
        doc.version !== version ||
        !this.enabled() ||
        this.profile(doc.uri, doc.languageId) !== config ||
        (await this.table.get(slot, days())) !== saved
      )
        return;
      return {
        range,
        details,
        language,
        location: new vscode.Location(vscode.Uri.file(file), new vscode.Position(saved.row, saved.col)),
      };
    } catch {
      return;
    }
  }
}
