import fs from 'node:fs/promises';
import type { Choice, ModelProvider, Payload } from '../core/contracts';
import { instructions, type Profile } from './config';

export type SecretReader = (key: string) => PromiseLike<string | undefined>;
/** Keys are scoped to the exact validated service URL. Never log or forward error bodies. */
export class ChatCompletions implements ModelProvider {
  constructor(
    private readonly profile: Profile,
    private readonly secret: SecretReader,
  ) {}
  get key() {
    return this.profile.key;
  }
  get label() {
    return this.profile.label;
  }
  private async request(signal: AbortSignal, body?: unknown) {
    const endpoint = this.profile.endpoint!;
    const key = await this.secret(endpoint.secret);
    signal.throwIfAborted();
    if (!key && !endpoint.local)
      throw new Error('Set an API key for this service using Pinpoint: Set API Key.');
    const headers: Record<string, string> = { Accept: 'application/json' };
    if (key) headers.Authorization = 'Bearer ' + key;
    if (body) headers['Content-Type'] = 'application/json';
    let response: Response;
    try {
      response = await fetch(body ? endpoint.url : endpoint.models, {
        method: body ? 'POST' : 'GET',
        headers,
        body: JSON.stringify(body),
        signal,
        redirect: 'error',
        credentials: 'omit',
      });
    } catch {
      signal.throwIfAborted();
      throw new Error('Cannot reach the model service. Check the URL and network. Redirects are blocked.');
    }
    if (!response.ok) {
      await response.body?.cancel();
      throw new Error(
        'Model service HTTP ' + response.status + '. Check the endpoint, model, API key and quota.',
      );
    }
    try {
      let bytes = 0;
      const chunks: Uint8Array[] = [];
      const reader = response.body!.getReader();
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        bytes += value.byteLength;
        if (bytes > (body ? 256 : 2048) * 1024) {
          await reader.cancel();
          throw new Error();
        }
        chunks.push(value);
      }
      return JSON.parse(Buffer.concat(chunks).toString('utf8'));
    } catch {
      signal.throwIfAborted();
      throw new Error('Invalid or oversized model response.');
    }
  }
  async listModels(signal: AbortSignal): Promise<string[]> {
    const res = await this.request(signal);
    const ids: string[] = Array.isArray(res?.data)
      ? res.data
          .map((item: { id?: string }) => item?.id)
          .filter(
            (id: unknown) =>
              typeof id === 'string' && id.length > 0 && id.length <= 256 && !/[\s\x00-\x1f]/.test(id),
          )
      : [];
    if (!ids.length) throw new Error('No models returned. Enter a model ID in Settings.');
    return [...new Set(ids)];
  }
  async choose(payload: Payload, signal: AbortSignal): Promise<Choice> {
    const { model, effort } = this.profile;
    const body: Record<string, unknown> = {
      model,
      stream: false,
      messages: [
        { role: 'system', content: await fs.readFile(instructions(payload.mode), 'utf8') },
        { role: 'user', content: JSON.stringify(payload) },
      ],
    };
    if (effort === 'disabled') {
      body.thinking = { type: 'disabled' };
      body.response_format = { type: 'json_object' };
      body.max_tokens = 512;
    } else if (effort !== 'default') body.reasoning_effort = effort;
    const response = await this.request(signal, body);
    try {
      const first = response.choices[0];
      if (first.finish_reason && first.finish_reason !== 'stop') throw new Error();
      return JSON.parse(first.message.content);
    } catch {
      throw new Error('Expected a complete JSON response with candidate IDs.');
    }
  }
}
