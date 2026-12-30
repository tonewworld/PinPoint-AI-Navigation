import * as vscode from 'vscode';
import { Source } from '../core/text';
import type { Point, Query } from '../core/contracts';
import { readSource, safeFile, inScope } from '../core/workspace';
import { say } from './config';

export function modified(scope: Pick<Query, 'language' | 'roots' | 'ignored' | 'excluded'>, origin: string) {
  return vscode.workspace.textDocuments.filter(
    (doc) =>
      doc.isDirty &&
      doc.uri.scheme === 'file' &&
      doc.uri.fsPath !== origin &&
      inScope(doc.uri.fsPath, scope, scope.language),
  );
}
/** Recheck the whole file fingerprint and exact UTF-16 range before handing locations to VS Code. */
export async function verify(q: Query, points: Point[], signal: AbortSignal) {
  const byFile = new Map<string, Point[]>();
  for (const point of points) {
    if (!byFile.has(point.file)) byFile.set(point.file, []);
    byFile.get(point.file)!.push(point);
  }
  const fail = () =>
    new Error(say('A navigation target changed. Run the query again.', '跳转目标已变化，请重新查询。'));
  for (const [file, items] of byFile) {
    signal.throwIfAborted();
    if (!inScope(file, q, q.language)) throw fail();
    const open = vscode.workspace.textDocuments.find((d) => d.uri.scheme === 'file' && d.uri.fsPath === file);
    let source: Source;
    if (open) {
      if (!(await safeFile(file, q))) throw fail();
      source = new Source({ file, text: open.getText(), language: open.languageId });
    } else {
      const doc = await readSource(file, q, signal);
      if (!doc) throw fail();
      source = new Source(doc);
    }
    if (!items.every((p) => source.matches(p, q.symbol))) throw fail();
  }
  return points.map(
    (p) =>
      new vscode.Location(
        vscode.Uri.file(p.file),
        new vscode.Range(p.row, p.col, p.row, p.col + q.symbol.length),
      ),
  );
}
