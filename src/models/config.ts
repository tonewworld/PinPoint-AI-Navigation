import path from 'node:path';
import { fingerprint } from '../core/text';
import type { Payload } from '../core/contracts';

export interface Settings {
  get<T>(key: string): T | undefined;
}
export const providerNames = {
  magpie: 'Magpie',
  codex: 'Codex CLI',
  deepseek: 'DeepSeek',
  compatible: 'OpenAI compatible',
};
export type ProviderName = keyof typeof providerNames;
export interface Profile {
  provider: ProviderName;
  model: string;
  effort: string;
  key: string;
  label: string;
  endpoint?: ReturnType<typeof endpoint>;
  executable?: string;
}
export function endpoint(raw: string) {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error('Configure a valid model service URL in user settings.');
  }
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (
    !url.hostname ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    (url.protocol !== 'https:' && !(local && url.protocol === 'http:'))
  ) {
    throw new Error('Use HTTPS or loopback HTTP. Omit credentials, query strings and fragments.');
  }
  url.pathname = url.pathname.replace(/\/+$/, '').replace(/\/chat\/completions$/, '') + '/chat/completions';
  return {
    url: url.href,
    local,
    models: new URL('../models', url).href,
    secret: 'apiKey.' + fingerprint(url.href),
  };
}
export function profile(settings: Settings, selected?: ProviderName): Profile {
  const provider = selected ?? settings.get<ProviderName>('provider') ?? 'magpie';
  if (!Object.hasOwn(providerNames, provider)) throw new Error('Unknown model provider.');
  const get = (key: string) => settings.get<string>(key)?.trim() ?? '';
  const presets = {
    magpie: [get('magpieBaseUrl'), get('magpieModel')],
    compatible: [get('externalBaseUrl'), get('externalModel')],
    deepseek: ['https://api.deepseek.com', get('deepseekModel') || 'deepseek-flash'],
    codex: ['', get('model')],
  };
  const [url, model] = presets[provider];
  if (!model || model.length > 256 || /[\s\x00-\x1f]/.test(model) || model.startsWith('-'))
    throw new Error('Configure a valid model ID.');
  const flash =
    (provider === 'deepseek' || provider === 'magpie') &&
    /(?:^|\/)deepseek-(?:v4(?:\.1)?-)?flash$/i.test(model);
  const effort = flash
    ? 'disabled'
    : provider === 'codex' || (provider === 'magpie' && /^codex\/gpt-/.test(model))
      ? get('effort') || 'medium'
      : 'default';
  const executable = provider === 'codex' ? get('codexPath') : undefined;
  if (executable && !path.isAbsolute(executable)) throw new Error('Use an absolute path to Codex CLI.');
  const service = provider === 'codex' ? undefined : endpoint(url);
  return {
    provider,
    model,
    effort,
    endpoint: service,
    executable,
    key: fingerprint([provider, model, effort, service?.url, executable]),
    label: providerNames[provider] + ' · ' + model,
  };
}
// Only choose between fixed, bundled instructions. A setting can never supply a file name.
export function instructions(payload: Payload) {
  const definition = payload.mode === 'definition';
  if (payload.language === 'Lua' && (payload.projectConventions || payload.evidence?.length)) {
    return path.join(
      __dirname,
      definition
        ? 'lua-definition.txt'
        : payload.profile === 'dataModel' && payload.projectConventions
          ? 'lua-data-model.txt'
          : 'lua-references.txt',
    );
  }
  return path.join(__dirname, definition ? 'definition.txt' : 'references.txt');
}
