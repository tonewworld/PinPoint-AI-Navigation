import * as vscode from 'vscode';
import path from 'node:path';
import { languages } from '../core/languages';
import { profile, providerNames, type Profile, type ProviderName } from '../models/config';
import { ChatCompletions } from '../models/http';
import { cfg, folderOf, say, status, update, wordAt } from './config';
import { compileRules } from '../core/rules';
import type { Register } from './types';
import { importLua } from './migration';

const ext = '@ext:tonewworld.pinpoint-ai-navigation';
function preferences() {
  return vscode.commands.executeCommand('workbench.action.openSettings', ext);
}
async function selectLanguages(mouse = false) {
  const key = mouse ? 'mouseLanguages' : 'languages';
  const selected = cfg().get<string[]>(key, []);
  const result = await vscode.window.showQuickPick(
    languages.map((l) => ({
      label: l.label,
      id: l.id,
      picked: selected.includes(l.id),
      description: l.extensions.map((ext) => '.' + ext).join(', '),
    })),
    {
      canPickMany: true,
      title: mouse
        ? say('Pinpoint · Modifier + Click', 'Pinpoint · 修饰键单击跳转')
        : say('Pinpoint · Enabled languages', 'Pinpoint · 启用的语言'),
      placeHolder: mouse
        ? say('Other extensions may respond to the same gesture.', '其他扩展也可能响应同一个手势。')
        : say('Enable navigation for the selected languages.', '在所选语言中启用跳转。'),
    },
  );
  if (!result) return;
  await update(
    key,
    result.map((r) => r.id),
  );
  if (
    result.some((r) => r.id === 'lua') &&
    cfg().get('preferLuaPinpoint') &&
    vscode.extensions.getExtension('tonewworld.lua-pinpoint')
  ) {
    const action = say('Open Settings', '打开设置');
    if (
      await vscode.window.showInformationMessage(
        say(
          'Lua Pinpoint is handling Lua. Disable the older extension before switching.',
          '当前由旧版 Lua Pinpoint 处理 Lua。切换前建议先禁用旧扩展。',
        ),
        action,
      )
    )
      await preferences();
  }
}
async function selectFolders() {
  const folders = vscode.workspace.workspaceFolders ?? [];
  if (!folders.length) throw new Error(say('Open a workspace first.', '请先打开工作区。'));
  const selected = cfg().get<string[]>('crossFolderLanguages', []);
  const picks = await vscode.window.showQuickPick(
    languages.map((l) => ({ label: l.label, id: l.id, picked: selected.includes(l.id) })),
    {
      title: say('Pinpoint · Cross-folder search', 'Pinpoint · 跨目录搜索'),
      placeHolder: say(
        'Search all local workspace folders for these languages.',
        '选中语言会搜索当前工作区的所有本地文件夹。',
      ),
      canPickMany: true,
    },
  );
  if (picks)
    await cfg().update(
      'crossFolderLanguages',
      picks.map((p) => p.id),
      vscode.ConfigurationTarget.Workspace,
    );
}
async function changeKey(secrets: vscode.SecretStorage, config: Profile, remove = false) {
  const endpoint = config.endpoint;
  if (!endpoint) {
    void vscode.window.showInformationMessage(
      say('Codex CLI uses its own local sign-in.', 'Codex CLI 使用本机登录。'),
    );
    return false;
  }
  const title = providerNames[config.provider] + ' · ' + endpoint.url;
  if (remove) {
    const action = say('Delete', '删除');
    if (
      !(await vscode.window.showWarningMessage(
        say('Delete API key?', '删除 API 密钥？'),
        { modal: true, detail: title },
        action,
      ))
    )
      return false;
    await secrets.delete(endpoint.secret);
  } else {
    const value = await vscode.window.showInputBox({
      title,
      password: true,
      ignoreFocusOut: true,
      prompt: say(
        'Save the key in VS Code SecretStorage for this endpoint.',
        '密钥按服务地址保存在 VS Code SecretStorage。',
      ),
    });
    if (!value?.trim()) return false;
    await secrets.store(endpoint.secret, value.trim());
  }
  status(remove ? say('Key deleted', '密钥已删除') : say('Key saved', '密钥已保存'));
  return true;
}
async function selectModel(secrets: vscode.SecretStorage) {
  const config = cfg();
  const pick = await vscode.window.showQuickPick(
    (Object.keys(providerNames) as ProviderName[]).map((id) => ({
      label: providerNames[id],
      id,
      description: config.get('provider') === id ? say('Current provider', '当前服务') : '',
      detail: {
        codex: config.get<string>('model'),
        deepseek: config.get<string>('deepseekModel'),
        magpie: config.get<string>('magpieBaseUrl'),
        compatible:
          config.get<string>('externalBaseUrl') || say('Custom URL and model ID', '自定义服务地址和模型 ID'),
      }[id],
    })),
    { title: say('Pinpoint · Choose a model service', 'Pinpoint · 选择模型服务') },
  );
  if (!pick) return;
  const provider = pick.id;
  const modelKey = {
    magpie: 'magpieModel',
    codex: 'model',
    compatible: 'externalModel',
    deepseek: 'deepseekModel',
  }[provider];
  const edits: Record<string, string> = {};
  if (provider === 'compatible' || provider === 'magpie') {
    const key = provider === 'compatible' ? 'externalBaseUrl' : 'magpieBaseUrl';
    const value = await vscode.window.showInputBox({
      title: pick.label + ' · Base URL',
      value: config.get<string>(key),
      prompt: say(
        'Use HTTPS or loopback HTTP. Do not include API keys.',
        '仅限 HTTPS 或本机 HTTP 地址，请勿在地址中填写密钥。',
      ),
    });
    if (!value?.trim()) return;
    edits[key] = value.trim();
  }
  const draft = { get: <T>(key: string) => (edits[key] ?? config.get<T>(key)) as T | undefined };
  if (provider === 'magpie') {
    const options = profile(draft, provider);
    if (
      !options.endpoint!.local &&
      !(await secrets.get(options.endpoint!.secret)) &&
      !(await changeKey(secrets, options))
    )
      return;
    const http = new ChatCompletions(options, (key) => secrets.get(key));
    let models: string[] = [];
    try {
      models = await http.listModels(AbortSignal.timeout(6000));
    } catch {
      const label = say('Enter ID manually', '手动填写模型 ID');
      if (
        !(await vscode.window.showWarningMessage(
          say(
            'Cannot list models. Check the gateway or enter the ID manually.',
            '无法读取模型列表，请检查网关或手动输入模型 ID。',
          ),
          label,
        ))
      )
        return;
    }
    if (models.length) {
      const id = await vscode.window.showQuickPick(
        models.map((id) => ({ label: id, description: id === options.model ? say('Current', '当前') : '' })),
        { title: 'Magpie · ' + say('Models', '模型') },
      );
      if (!id) return;
      edits[modelKey] = id.label;
    }
  }
  if (!edits[modelKey]) {
    const id = await vscode.window.showInputBox({
      title: pick.label + ' · ' + say('Model ID', '模型 ID'),
      value: config.get<string>(modelKey),
    });
    if (!id?.trim()) return;
    edits[modelKey] = id.trim();
  }
  const options = profile(draft, provider);
  if (
    options.endpoint &&
    !options.endpoint.local &&
    !(await secrets.get(options.endpoint.secret)) &&
    !(await changeKey(secrets, options))
  )
    return;
  for (const [key, value] of Object.entries(edits)) await update(key, value);
  await update('provider', provider);
  status(options.label);
}

async function semantics() {
  const editor = vscode.window.activeTextEditor;
  if (!editor || !languages.some((l) => l.id === editor.document.languageId)) return preferences();
  const { document, selection } = editor;
  const { uri, languageId } = document;
  folderOf(uri);
  const scope =
    (vscode.workspace.workspaceFolders?.length ?? 0) > 1
      ? vscode.ConfigurationTarget.WorkspaceFolder
      : vscode.ConfigurationTarget.Workspace;
  const chosen = await vscode.window.showQuickPick(
    [
      {
        label: say('Add a rule for this language', '为当前语言添加规则'),
        key: 'add',
        description: languageId,
      },
      { label: say('Edit rules in JSON', '编辑 JSON 规则'), key: 'json' },
      {
        label: cfg(uri).get('projectSemanticsEnabled')
          ? say('Disable rules', '关闭项目语义')
          : say('Enable rules', '启用项目语义'),
        key: 'toggle',
      },
    ],
    { title: 'Pinpoint · ' + say('Project semantics', '项目语义') },
  );
  if (!chosen) return;
  if (chosen.key === 'toggle')
    return cfg(uri).update('projectSemanticsEnabled', !cfg(uri).get('projectSemanticsEnabled'), scope);
  if (chosen.key === 'json')
    return vscode.commands.executeCommand(
      scope === vscode.ConfigurationTarget.WorkspaceFolder
        ? 'workbench.action.openFolderSettingsFile'
        : 'workbench.action.openWorkspaceSettingsFile',
      { revealSetting: { key: 'pinpoint.projectSemantics', edit: true } },
    );
  const range = wordAt(document, selection.active);
  const modes = [
    { label: say('Definitions and references', '定义和引用'), key: 'both' },
    { label: say('Definitions', '定义'), key: 'definition' },
    { label: say('References', '引用'), key: 'references' },
  ];
  const mode = await vscode.window.showQuickPick(modes, { title: say('Apply to', '应用范围') });
  if (!mode) return;
  const kind = await vscode.window.showQuickPick(
    [
      {
        label: say('Symbol name', '标识符'),
        key: 'symbols',
        example: range ? document.getText(range) : 'paint',
      },
      {
        label: say('Relative path pattern', '相对路径模式'),
        key: 'file',
        example: '**/*' + path.extname(document.fileName),
      },
      { label: say('Text on cursor line', '光标行片段'), key: 'line', example: 'service.{symbol}' },
      { label: say('Receiver', '调用对象'), key: 'receiver', example: 'view' },
      { label: say('Surrounding code', '附近代码'), key: 'context', example: 'Canvas' },
      { label: say('Candidate snippet', '候选代码片段'), key: 'candidates', example: 'Canvas' },
    ],
    { title: say('When should the rule apply?', '什么时候启用规则？') },
  );
  if (!kind) return;
  const make = (trigger: string, prompt: string) => ({
    languages: [languageId],
    mode: mode.key,
    [kind.key]: kind.key === 'file' ? trigger : [trigger],
    prompt,
  });
  const trigger = await vscode.window.showInputBox({
    title: kind.label,
    value: kind.example,
    validateInput: (s) =>
      compileRules([make(s.trim(), 'x')], mode.key, languageId).invalid.length
        ? say('Check the condition.', '请检查条件。')
        : undefined,
  });
  if (!trigger) return;
  const text = await vscode.window.showInputBox({
    title: say('Project convention', '项目约定'),
    prompt: say(
      'Saved in workspace settings and sent with matching requests. Do not include secrets.',
      '将保存至工作区设置，随命中的请求发送。请勿填写密钥。',
    ),
    validateInput: (s) =>
      !s.trim() || s.length > 768 ? say('Use 1–768 characters.', '请输入 1 至 768 个字符。') : undefined,
  });
  if (!text) return;
  const config = cfg(uri);
  const existing = config.inspect<unknown[]>('projectSemantics');
  const rules =
    (scope === vscode.ConfigurationTarget.WorkspaceFolder
      ? existing?.workspaceFolderValue
      : existing?.workspaceValue) ?? [];
  if (!Array.isArray(rules) || rules.length >= 32)
    throw new Error(say('Edit project rules in JSON first.', '请先在 JSON 中整理规则。'));
  await config.update('projectSemantics', [...rules, make(trigger.trim(), text.trim())], scope);
  status(say('Rule saved. Use Preview Request to verify it.', '规则已保存。可预览请求来验证匹配。'));
}

export function settings(register: Register, secrets: vscode.SecretStorage) {
  register('folders', selectFolders);
  register('importLuaPinpoint', importLua);
  register('languages', () => selectLanguages());
  register('mouse', () => selectLanguages(true));
  register('model', () => selectModel(secrets));
  register('setApiKey', () => changeKey(secrets, profile(cfg())));
  register('deleteApiKey', () => changeKey(secrets, profile(cfg()), true));
  register('semantics', semantics);
  register('settings', preferences);
  register('shortcuts', () => vscode.commands.executeCommand('workbench.action.openGlobalKeybindings', ext));
}
