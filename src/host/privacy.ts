import * as vscode from 'vscode';
import { permissionKey } from '../core/scope';
import type { Payload, SearchScope } from '../core/contracts';
import type { Profile } from '../models/config';
import { say, status } from './config';

const key = 'approvedServices.v2';
const scheme = 'pinpoint-request';

export class Privacy {
  private readonly previews = new Map<string, string>();
  private next = 0;
  constructor(private readonly context: vscode.ExtensionContext) {
    context.subscriptions.push(
      vscode.workspace.registerTextDocumentContentProvider(scheme, {
        provideTextDocumentContent: (uri) => this.previews.get(uri.toString()) ?? '',
      }),
      vscode.workspace.onDidCloseTextDocument((doc) => {
        if (doc.uri.scheme === scheme) this.previews.delete(doc.uri.toString());
      }),
    );
  }
  async show(requests: Payload[], summary: unknown) {
    const uri = vscode.Uri.from({ scheme, path: '/Pinpoint-' + ++this.next + '.json' });
    this.previews.set(uri.toString(), JSON.stringify({ summary, requests }, null, 2));
    try {
      const doc = await vscode.workspace.openTextDocument(uri);
      await vscode.window.showTextDocument(doc, { preview: true, viewColumn: vscode.ViewColumn.Beside });
    } catch (error) {
      this.previews.delete(uri.toString());
      throw error;
    }
  }
  async clear() {
    await this.context.workspaceState.update(key, undefined);
    status(say('Saved permissions cleared.', '已重置保存的授权。'));
  }
  async approve(scope: SearchScope, profile: Profile, requests: Payload[]) {
    const choiceKey = permissionKey(scope, profile.key);
    const saved = this.context.workspaceState.get<string[]>(key, []);
    if (Array.isArray(saved) && saved.includes(choiceKey)) return true;
    const once = say('Allow Once', '仅允许本次');
    const always = say('Allow for These Roots', '允许这些源码目录');
    const preview = say('Preview Only', '仅预览');
    const service = profile.endpoint?.url ?? profile.executable ?? 'Codex CLI';
    const count = requests.reduce((n, p) => n + p.candidates.length, 0);
    const detail = [
      profile.label,
      service,
      scope.roots.map((root, i) => 'root' + (i + 1) + '  ' + root).join('\n'),
      say(
        'The service receives snippets, registration hints, relative paths, symbols and matching rules from the listed search scope. The provider may charge for each request.',
        '服务将收到上述范围内的代码片段、注册信息、相对路径、标识符和匹配规则。服务商可能按请求收费。',
      ),
      say(
        count + ' candidates in ' + requests.length + ' request(s).',
        count + ' 个待判断位置，共 ' + requests.length + ' 次请求。',
      ),
    ].join('\n\n');
    const choice = await vscode.window.showInformationMessage(
      say('Allow Pinpoint to send this query?', '允许 Pinpoint 发送此次查询吗？'),
      { modal: true, detail },
      once,
      always,
      preview,
    );
    if (choice === always) {
      await this.context.workspaceState.update(key, [...saved.slice(-31), choiceKey]);
      return true;
    }
    if (choice === preview) await this.show(requests, { service: profile.label, sent: false });
    return choice === once;
  }
}
