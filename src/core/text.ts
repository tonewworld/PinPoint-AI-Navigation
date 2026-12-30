import { createHash } from 'node:crypto';
import type { Point, Snapshot } from './contracts';

export const hash = (text: string) => createHash('sha256').update(text).digest('hex');
export const fingerprint = (value: unknown) => hash(JSON.stringify(value));
export const normalized = (text: string) => text.replace(/^\uFEFF/, '');
export class Source {
  readonly starts: number[] = [0];
  readonly digest: string;
  constructor(readonly doc: Snapshot) {
    const text = doc.text;
    this.digest = hash(text);
    for (let i = text.indexOf('\n'); i !== -1; i = text.indexOf('\n', i + 1)) this.starts.push(i + 1);
  }
  point(offset: number): Point {
    let lo = 0,
      hi = this.starts.length;
    while (lo + 1 < hi) {
      const mid = (lo + hi) >>> 1;
      if (this.starts[mid] > offset) hi = mid;
      else lo = mid;
    }
    return { file: this.doc.file, row: lo, col: offset - this.starts[lo], hash: this.digest };
  }
  line(row: number): string {
    return row < 0 || row >= this.starts.length
      ? ''
      : this.doc.text.slice(this.starts[row], this.starts[row + 1]).replace(/\r?\n$/, '');
  }
  matches(p: Point, symbol: string) {
    return this.digest === p.hash && this.line(p.row).slice(p.col, p.col + symbol.length) === symbol;
  }
}
export const compare = (a: Point, b: Point) => a.file.localeCompare(b.file) || a.row - b.row || a.col - b.col;
