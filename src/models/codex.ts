import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';
import type { ModelProvider, Payload, Choice } from '../core/contracts';
import { instructions, type Profile } from './config';

function bin() {
  const name = process.platform === 'win32' ? 'codex.exe' : 'codex';
  return (
    [path.join(os.homedir(), '.local', 'bin', name), '/opt/homebrew/bin/codex'].find((p) => existsSync(p)) ??
    name
  );
}
/** Run only the configured executable in an empty directory. Input stays off the command line. */
export class CodexCli implements ModelProvider {
  constructor(private readonly profile: Profile) {}
  get key() {
    return this.profile.key;
  }
  get label() {
    return this.profile.label;
  }
  async choose(payload: Payload, signal: AbortSignal): Promise<Choice> {
    signal.throwIfAborted();
    const cwd = await fs.mkdtemp(path.join(os.tmpdir(), 'pinpoint-cli-'));
    const args = [
      '--no-daemon',
      'exec',
      '--ephemeral',
      '--ignore-user-config',
      '--skip-git-repo-check',
      '--no-read-memories',
      '--no-subagents',
      '--web-search',
      'disabled',
      '--sandbox',
      'read-only',
      '--disable',
      'shell_tool',
      '--disable',
      'plugins',
      '--disable',
      'hooks',
      '--disable',
      'shell_snapshot',
      '--enable',
      'omit_skill_descriptions',
      '--disable',
      'code_mode_host',
      '-c',
      'project_doc_max_bytes=0',
      '-c',
      'approval_policy="never"',
      '-c',
      'model_instructions_file=' + JSON.stringify(instructions(payload.mode)),
      '--model',
      this.profile.model,
      '--effort',
      this.profile.effort,
      '--output-schema',
      path.join(__dirname, 'choice.json'),
      '--json',
      '-',
    ];
    try {
      signal.throwIfAborted();
      return await new Promise<Choice>((resolve, reject) => {
        const proc = spawn(this.profile.executable || bin(), args, {
          cwd,
          stdio: ['pipe', 'pipe', 'ignore'],
          windowsHide: true,
        });
        const stop = () => {
          if (proc.exitCode === null) proc.kill('SIGKILL');
        };
        const cancel = () => {
          stop();
          reject(signal.reason);
        };
        signal.addEventListener('abort', cancel, { once: true });
        proc.once('error', () => reject(new Error('Cannot start Codex CLI. Check pinpoint.codexPath.')));
        proc.stdin.on('error', () => {
          /* process close reports the single sanitized failure */
        });
        let bytes = 0;
        proc.stdout.on('data', (b) => {
          if ((bytes += b.length) > 1024 * 1024) stop();
        });
        const lines = createInterface({ input: proc.stdout });
        let done = false,
          answer: string | undefined;
        lines.on('line', (line) => {
          let event;
          try {
            event = JSON.parse(line);
          } catch {
            return;
          }
          if (
            event.type === 'item.completed' &&
            event.item?.type === 'agent_message' &&
            (!event.item.phase || event.item.phase === 'final_answer')
          )
            answer = event.item.text;
          if (event.type === 'turn.completed') {
            done = true;
            setTimeout(stop, 1500).unref();
          }
        });
        proc.once('close', () => {
          signal.removeEventListener('abort', cancel);
          if (done && answer) {
            try {
              resolve(JSON.parse(answer));
              return;
            } catch {
              /* Do not echo model output. */
            }
          }
          reject(
            new Error(
              'Codex CLI did not return a complete answer. Check the CLI version, sign-in and model.',
            ),
          );
        });
        proc.stdin.end(JSON.stringify(payload));
      });
    } finally {
      await fs.rm(cwd, { recursive: true, force: true }).catch(() => {});
    }
  }
}
