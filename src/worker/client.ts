import path from 'node:path';
import { spawn, type ChildProcess } from 'node:child_process';
import type { Analysis, Analyzer, Scan } from '../core/contracts';
import { spec } from '../core/languages';

// Node exits with code 9 if a runtime no longer accepts an engine option.
// Retry once without tuning on such hosts. No source is sent to a service here.
class UnsupportedOptions extends Error {}
interface Reply {
  analysis?: Analysis;
  error?: string;
  rss?: number;
}

/**
 * A single query-scoped parser process, reused briefly for related files.
 * Separate address spaces return compiled WASM memory to the OS on exit.
 */
export class WorkerAnalyzer implements Analyzer {
  private worker?: ChildProcess;
  private family?: string;
  private idle?: NodeJS.Timeout;
  private pending?: (error: Error) => void;
  private bytes = 0;
  private tune = true;
  constructor(private readonly idleMs = 15000) {}
  get running() {
    return !!this.worker;
  }
  get pid() {
    return this.worker?.pid;
  }
  get lastRss() {
    return this.bytes;
  }
  dispose() {
    clearTimeout(this.idle);
    const worker = this.worker;
    this.worker = undefined;
    this.bytes = 0;
    this.pending?.(new Error('Analysis was interrupted.'));
    if (worker) worker.kill('SIGKILL');
  }
  private start() {
    // Electron needs this switch to run as Node instead of opening a new GUI.
    // Exclude NODE_OPTIONS, debugger hooks and provider credentials.
    const env: NodeJS.ProcessEnv = { ELECTRON_RUN_AS_NODE: '1' };
    for (const key of ['SystemRoot', 'WINDIR', 'TMP', 'TEMP', 'TMPDIR', 'LANG']) {
      if (process.env[key]) env[key] = process.env[key];
    }
    // Short lived syntax scans benefit little from optimized WASM tiers.
    // Restrict tuning to the parser, never the shared VS Code extension host.
    const flags =
      this.tune && this.family !== 'lua' ? ['--no-wasm-dynamic-tiering', '--no-wasm-tier-up'] : [];
    const worker = spawn(process.execPath, [...flags, path.join(__dirname, 'entry.js')], {
      cwd: __dirname,
      env,
      windowsHide: true,
      serialization: 'advanced',
      stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
    });
    const exited = (code?: number | null) => {
      if (this.worker !== worker) return;
      this.worker = undefined;
      this.bytes = 0;
      this.pending?.(
        code === 9 && flags.length ? new UnsupportedOptions() : new Error('The parser stopped unexpectedly.'),
      );
    };
    worker.on('error', () => exited()).on('exit', exited);
    return worker;
  }
  async analyze(input: Scan, signal: AbortSignal): Promise<Analysis> {
    try {
      return await this.scan(input, signal);
    } catch (err) {
      if (!(err instanceof UnsupportedOptions) || !this.tune) throw err;
      this.tune = false;
      return this.scan(input, signal);
    }
  }
  private async scan(input: Scan, signal: AbortSignal) {
    signal.throwIfAborted();
    const family = spec(input.language).family;
    if (this.family !== family || this.pending) this.dispose();
    clearTimeout(this.idle);
    this.family = family;
    const worker = (this.worker ??= this.start());
    return new Promise<Analysis>((resolve, reject) => {
      const abort = () => {
        finish(signal.reason);
        this.dispose();
      };
      const message = (result: Reply) => {
        this.bytes = result.rss ?? 0;
        finish(
          result.error || !result.analysis ? new Error(result.error ?? 'Invalid parser response.') : null,
          result.analysis,
        );
      };
      const finish = (error: Error | null, result?: Analysis) => {
        if (this.pending !== finish) return;
        signal.removeEventListener('abort', abort);
        worker.removeListener('message', message);
        this.pending = undefined;
        if (this.worker === worker) this.idle = setTimeout(() => this.dispose(), this.idleMs).unref();
        if (error) reject(error);
        else resolve(result!);
      };
      this.pending = finish;
      signal.addEventListener('abort', abort, { once: true });
      worker.once('message', message);
      const { text, language, offset, symbol } = input;
      worker.send({ file: path.basename(input.file), text, language, offset, symbol }, (error) => {
        if (error) finish(new Error('Cannot reach the parser.'));
      });
    });
  }
}
