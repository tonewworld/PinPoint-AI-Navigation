import * as vscode from 'vscode';
import { languages, supported, wordPattern } from '../core/languages';
import { fingerprint } from '../core/text';
import { workspaceScope, type LanguagePaths } from '../core/scope';

export const say = (en: string, zh: string) => (vscode.env.language.startsWith('zh') ? zh : en);
export const cfg = (uri?: vscode.Uri) => vscode.workspace.getConfiguration('pinpoint', uri);
export const update = (name: string, value: unknown) =>
  cfg().update(name, value, vscode.ConfigurationTarget.Global);
export const status = (message: string) => vscode.window.setStatusBarMessage('Pinpoint · ' + message, 4800);
export const number = (name: string, defaultValue: number, min: number, max: number) => {
  const n = cfg().get<number>(name);
  return Number.isInteger(n) ? Math.min(max, Math.max(min, n!)) : defaultValue;
};
export const days = () => number('cacheDays', 30, 1, 365);
export function activeIds() {
  const config = cfg();
  const legacy =
    config.get<boolean>('preferLuaPinpoint') && !!vscode.extensions.getExtension('tonewworld.lua-pinpoint');
  const list = config.get<string[]>('languages', []);
  return languages.map((s) => s.id).filter((id) => list.includes(id) && (!legacy || id !== 'lua'));
}
export function wordAt(doc: vscode.TextDocument, pos: vscode.Position) {
  if (!supported(doc.languageId)) return;
  const range = doc.getWordRangeAtPosition(pos, wordPattern(doc.languageId));
  if (range && range.start.line === range.end.line && range.end.character - range.start.character <= 160)
    return range;
}
export function folderOf(uri: vscode.Uri) {
  const folder = vscode.workspace.getWorkspaceFolder(uri);
  if (!folder || uri.scheme !== 'file' || folder.uri.scheme !== 'file')
    throw new Error(
      say('Open the containing folder in a trusted workspace.', '请在受信任的工作区内打开源码目录。'),
    );
  return folder;
}
export function selectedFolders(uri: vscode.Uri, language: string) {
  const origin = folderOf(uri);
  const all = (vscode.workspace.workspaceFolders ?? []).filter((f) => f.uri.scheme === 'file');
  const enabled = cfg(uri).get<string[]>('crossFolderLanguages', []);
  const selected = Array.isArray(enabled) && enabled.includes(language) ? all : [origin];
  const folders = selected.map((f) => {
    const c = cfg(f.uri);
    return {
      folder: f.uri.fsPath,
      roots: c.get<string[]>('sourceRoots', []),
      exclude: c.get<string[]>('exclude', []),
      paths: c.get<Record<string, LanguagePaths>>('languagePaths', {})[language],
    };
  });
  return { folders, boundaries: all.map((f) => f.uri.fsPath) };
}
export function scope(uri: vscode.Uri, language: string) {
  const { folders, boundaries } = selectedFolders(uri, language);
  return workspaceScope(folders, boundaries);
}
export const profileKeys = [
  'provider',
  'model',
  'effort',
  'magpieBaseUrl',
  'magpieModel',
  'externalBaseUrl',
  'externalModel',
  'deepseekModel',
  'codexPath',
];
export function profileHash(config: vscode.WorkspaceConfiguration) {
  return fingerprint(profileKeys.map((k) => config.get(k)));
}
