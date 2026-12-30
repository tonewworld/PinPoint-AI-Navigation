import type { ModelProvider } from '../core/contracts';
import type { Profile } from './config';
import { ChatCompletions, type SecretReader } from './http';
import { CodexCli } from './codex';

export function createModel(config: Profile, secrets: SecretReader): ModelProvider {
  return config.provider === 'codex' ? new CodexCli(config) : new ChatCompletions(config, secrets);
}
