import type { LanguageAdapter, Scan } from '../core/contracts';
import { spec, validSymbol } from '../core/languages';

// The parser has no network responsibilities. It receives one sanitized file
// snapshot, never credentials, model prompts, workspace objects or cache data.
process.once('disconnect', () => process.exit(0));
process.on('message', async (input: Scan) => {
  try {
    if (!validSymbol(input.language, input.symbol)) throw new Error('Invalid identifier');
    const adapter: LanguageAdapter = spec(input.language).grammar
      ? require('../adapters/syntax').syntax
      : require('../adapters/lua').lua;
    const analysis = await adapter.analyze(input);
    if (process.connected) process.send!({ analysis, rss: process.memoryUsage.rss() });
  } catch {
    if (process.connected)
      process.send!({ error: 'Unable to analyze this source. Check file size and syntax.' });
  }
});
