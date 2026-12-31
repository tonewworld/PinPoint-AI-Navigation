import * as vscode from 'vscode';
import { isDeepStrictEqual } from 'node:util';
import {
  migrateSettings,
  legacyKeys,
  destinationKeys,
  type Preferences,
  type Scope,
} from '../core/migration';
import { cfg, say, status } from './config';
import { endpoint } from '../models/config';

const levels = {
  user: ['globalValue', vscode.ConfigurationTarget.Global],
  workspace: ['workspaceValue', vscode.ConfigurationTarget.Workspace],
  folder: ['workspaceFolderValue', vscode.ConfigurationTarget.WorkspaceFolder],
} as const;
function values(config: vscode.WorkspaceConfiguration, keys: string[], scope: Scope): Preferences {
  const result: Preferences = {};
  for (const key of keys) {
    const value = config.inspect(key)?.[levels[scope][0]];
    if (value !== undefined) result[key] = value;
  }
  return result;
}
interface Change {
  scope: Scope;
  uri?: vscode.Uri;
  key: string;
  before: unknown;
  value: unknown;
}

export function migrationPlan() {
  const folders = vscode.workspace.workspaceFolders ?? [];
  const multi = !!vscode.workspace.workspaceFile;
  const layers: { scope: Scope; uri?: vscode.Uri }[] = [{ scope: 'user' }];
  if (folders.length) layers.push({ scope: 'workspace' });
  if (multi) for (const f of folders) layers.push({ scope: 'folder', uri: f.uri });
  const inputs = layers.map(({ scope, uri }) => ({
    scope,
    uri,
    legacy: values(vscode.workspace.getConfiguration('luaPinpoint', uri), legacyKeys, scope),
    current: values(cfg(uri), destinationKeys, scope),
  }));
  const installed = !!vscode.extensions.getExtension('tonewworld.lua-pinpoint');
  if (!installed && !inputs.some((i) => Object.keys(i.legacy).length)) return [];
  const changes: Change[] = [];
  for (const { scope, uri, legacy, current } of inputs) {
    // The previous default service was Codex. A machine value must never
    // be taken from the shared workspace or inferred from a project rule.
    if (scope === 'user' && installed) legacy.provider ??= 'codex';
    const edits = migrateSettings(scope, legacy, current, {
      includeShortcuts: true,
      crossFolder: folders.length > 1,
    });
    for (const [key, value] of Object.entries(edits)) {
      if ((key === 'magpieBaseUrl' || key === 'externalBaseUrl') && value) endpoint(String(value));
      changes.push({ scope, uri, key, before: current[key], value });
    }
  }
  return changes;
}

export async function applyMigration(changes: Change[]) {
  const applied: Change[] = [];
  try {
    for (const change of changes) {
      const { scope, uri, key, before, value } = change;
      const config = cfg(uri);
      if (!isDeepStrictEqual(values(config, [key], scope)[key], before))
        throw new Error(say('Settings changed. Retry the import.', '设置已变化，请重新导入。'));
      await config.update(key, value, levels[scope][1]);
      applied.push(change);
    }
  } catch (error) {
    let incomplete = false;
    for (const { scope, uri, key, before, value } of applied.reverse()) {
      try {
        const config = cfg(uri);
        if (isDeepStrictEqual(values(config, [key], scope)[key], value))
          await config.update(key, before, levels[scope][1]);
        else incomplete = true;
      } catch {
        incomplete = true;
      }
    }
    if (incomplete)
      throw new Error(
        say('Import was interrupted. Review your Pinpoint settings.', '导入中断，请核对 Pinpoint 设置。'),
      );
    throw error;
  }
}
export async function importLua() {
  const changes = migrationPlan();
  if (!changes.length) return status(say('No new Lua Pinpoint settings to import.', '没有可导入的新设置。'));
  const confirm = say('Import', '导入');
  const details = changes.map(
    (c) =>
      (c.uri?.fsPath ?? (c.scope === 'user' ? say('User', '用户') : say('Workspace', '工作区'))) +
      ' · ' +
      c.key,
  );
  const info = say(
    'Existing Pinpoint values are preserved. Rules are merged at their original level. Cross-folder search includes all local workspace folders for Lua. API keys, cache and model permissions stay separate.',
    '保留现有 Pinpoint 设置，在原层级合并规则。跨目录搜索会包含工作区内的所有本地文件夹，仅对 Lua 开启。密钥、缓存及模型授权不会复制。',
  );
  const choice = await vscode.window.showInformationMessage(
    say('Import Lua Pinpoint settings?', '导入 Lua Pinpoint 设置？'),
    { modal: true, detail: [...details, '', info].join('\n') },
    confirm,
  );
  if (choice !== confirm) return;
  if (!isDeepStrictEqual(changes, migrationPlan()))
    throw new Error(say('Settings changed. Retry the import.', '设置已变化，请重新导入。'));
  await applyMigration(changes);
  if (vscode.extensions.getExtension('tonewworld.lua-pinpoint')) {
    const button = say('Show Lua Pinpoint', '查看 Lua Pinpoint');
    const selected = await vscode.window.showInformationMessage(
      say(
        'Settings imported. Disable Lua Pinpoint and reload to switch Lua navigation.',
        '设置已导入。禁用旧版 Lua Pinpoint 并重载窗口即可切换。',
      ),
      button,
    );
    if (selected === button)
      await vscode.commands.executeCommand('extension.open', 'tonewworld.lua-pinpoint');
  } else status(say('Lua Pinpoint settings imported.', '已导入 Lua Pinpoint 设置。'));
}
