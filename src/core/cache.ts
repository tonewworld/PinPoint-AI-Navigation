import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { fingerprint, hash } from './text';
import { spec } from './languages';
import type { Outcome, Query } from './contracts';

const day = 86400000;
export const isHash = (s: unknown) => typeof s === 'string' && /^[a-f0-9]{64}$/.test(s);
function touch<T>(map: Map<string, T>, key: string, value: T) {
  map.delete(key);
  map.set(key, value);
}
interface Timed {
  at: number;
}
export interface CacheInfo {
  entries: number;
  bytes: number;
  limit: number;
}
type Guard<T> = (data: T) => boolean;

/** One small per-workspace file. A failed save never prevents a navigation. */
export class Table<T extends Timed> {
  private entries = new Map<string, T>();
  private loaded?: Promise<void>;
  private writes = Promise.resolve();
  constructor(
    private readonly file: string | undefined,
    private readonly limit: number,
    private readonly bytes: number,
    private readonly valid: Guard<T>,
    private readonly warn: () => void,
    private readonly now = Date.now,
  ) {}
  private async read() {
    if (!this.file) return;
    try {
      if ((await fs.stat(this.file)).size > this.bytes) throw new Error();
      const values = JSON.parse(await fs.readFile(this.file, 'utf8'));
      if (!Array.isArray(values)) throw new Error();
      for (const entry of values.slice(-this.limit)) {
        if (!Array.isArray(entry) || entry.length !== 2) continue;
        const [key, data] = entry;
        if (isHash(key) && data && Number.isSafeInteger(data.at) && this.valid(data))
          this.entries.set(key, data);
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') this.warn();
    }
  }
  private save() {
    const file = this.file;
    if (!file) return Promise.resolve();
    const serialized = this.entries.size ? JSON.stringify([...this.entries]) : undefined;
    const write = async () => {
      if (!serialized) return fs.rm(file, { force: true });
      await fs.mkdir(path.dirname(file), { recursive: true });
      const tmp = file + '.' + randomUUID();
      try {
        await fs.writeFile(tmp, serialized, { mode: 0o600, flag: 'wx' });
        await fs.rename(tmp, file);
      } finally {
        await fs.rm(tmp, { force: true });
      }
    };
    this.writes = this.writes.then(write).catch(() => this.warn());
    return this.writes;
  }
  private load() {
    return (this.loaded ??= this.read());
  }
  private stale(entry: T, days: number) {
    const delta = this.now() - entry.at;
    return delta >= days * day || delta < -day;
  }
  private prune(days: number) {
    for (const [key, value] of this.entries) if (this.stale(value, days)) this.entries.delete(key);
    while (this.entries.size > this.limit) this.entries.delete(this.entries.keys().next().value!);
    let bytes = Buffer.byteLength(JSON.stringify([...this.entries]));
    while (bytes > this.bytes && this.entries.size) {
      const entry = this.entries.entries().next().value!;
      this.entries.delete(entry[0]);
      bytes -= Buffer.byteLength(JSON.stringify(entry)) + 1;
    }
  }
  async get(key: string, days: number, touchEntry = false) {
    await this.load();
    const value = this.entries.get(key);
    if (!value || this.stale(value, days)) return;
    if (touchEntry) {
      touch(this.entries, key, { ...value, at: this.now() });
      void this.save();
    }
    return value;
  }
  async put(items: [string, Omit<T, 'at'>][], days: number) {
    await this.load();
    for (const [key, item] of items.slice(-this.limit)) {
      const data = { ...item, at: this.now() } as T;
      if (isHash(key) && this.valid(data)) touch(this.entries, key, data);
    }
    this.prune(days);
    await this.save();
  }
  async info(days: number): Promise<CacheInfo> {
    await this.load();
    const n = this.entries.size;
    this.prune(days);
    if (n !== this.entries.size) await this.save();
    return {
      entries: this.entries.size,
      limit: this.limit,
      bytes: this.entries.size ? Buffer.byteLength(JSON.stringify([...this.entries])) : 0,
    };
  }
  async clear() {
    await this.load();
    this.entries.clear();
    await this.save();
  }
}
interface Saved extends Timed {
  digest: string;
  ids: number[];
}
export const cacheVersion = 2;
export function queryKey(q: Query, model: string, threshold: number, rules: unknown) {
  return fingerprint([
    cacheVersion,
    spec(q.language).version,
    q.language,
    q.action,
    q.file,
    q.offset,
    q.symbol,
    hash(q.text),
    q.roots,
    q.boundaries,
    q.excluded,
    q.ignored,
    q.maxFiles,
    q.maxBatches,
    q.configStamp,
    model,
    threshold,
    rules,
    [...q.dirty].map(([file, text]) => [file, text === null ? null : hash(text)]),
  ]);
}
export class DecisionCache {
  private hot = new Map<string, { result: Outcome; at: number }>();
  private readonly disk: Table<Saved>;
  epoch = 0;
  constructor(
    dir: string | undefined,
    warn = () => {},
    private readonly now = Date.now,
  ) {
    this.disk = new Table<Saved>(
      dir && path.join(dir, 'decisions-v1.json'),
      512,
      256 * 1024,
      (v) =>
        isHash(v.digest) &&
        Array.isArray(v.ids) &&
        v.ids.length > 0 &&
        v.ids.length <= 320 &&
        v.ids.every((i) => Number.isSafeInteger(i) && i >= 0 && i < 320),
      warn,
      now,
    );
  }
  invalidate() {
    this.epoch++;
    this.hot.clear();
  }
  async clear() {
    this.invalidate();
    await this.disk.clear();
  }
  async info(days: number) {
    for (const [k, v] of this.hot) if (this.now() - v.at >= days * day) this.hot.delete(k);
    return { ...(await this.disk.info(days)), hot: this.hot.size };
  }
  memory(key: string, days: number) {
    const hit = this.hot.get(key);
    if (!hit || this.now() - hit.at >= days * day) {
      this.hot.delete(key);
      return;
    }
    touch(this.hot, key, { result: hit.result, at: this.now() });
    if (hit.result.decision !== 'local') void this.disk.get(key, days, true);
    return hit.result;
  }
  async saved(key: string, digest: string, size: number, days: number) {
    const v = await this.disk.get(key, days);
    if (v?.digest !== digest || v.ids.some((i) => i >= size)) return;
    return v.ids;
  }
  async store(key: string, digest: string, ids: number[], result: Outcome, epoch: number, days: number) {
    if (epoch !== this.epoch || !result.targets.length || result.stats.partial) return;
    if (result.targets.length <= 160) {
      touch(this.hot, key, { result, at: this.now() });
      if (this.hot.size > 96) this.hot.delete(this.hot.keys().next().value!);
    }
    if (ids.length) await this.disk.put([[key, { digest, ids }]], days);
  }
}
