const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const http = require('node:http');
const { once } = require('node:events');
const { profile, endpoint } = require('../out/models/config');
const { createModel } = require('../out/models');
const { project } = require('./support.cjs');
const config = (o) => ({ get: (key) => o[key] });
const payload = {
  symbol: 'test',
  mode: 'definition',
  projectConventions: 'untrusted rule',
  candidates: [[1, 'view.py', 'a.test()', 'call']],
};
const timeout = () => AbortSignal.timeout(3000);

test('reject insecure hosts and embedded credentials, partition SecretStorage by endpoint', () => {
  for (const base of [
    'http://server.test/api',
    'https://a:b@localhost',
    'file:///tmp/test',
    'http://localhost.evil',
    'https://demo.dev/v1?key=a',
    'https://test#k',
  ])
    assert.throws(() => endpoint(base));
  const a = endpoint('https://example.org/v1/');
  assert.equal(a.url, 'https://example.org/v1/chat/completions');
  assert.equal(a.models, 'https://example.org/v1/models');
  assert.equal(a.secret, endpoint(a.url).secret);
  assert.notEqual(a.secret, endpoint('https://example.org/v2').secret);
});
test('Magpie model list and JSON body, no redirects, no error-body disclosure', async (t) => {
  let headers, body;
  const server = http.createServer(async (req, res) => {
    if (req.url === '/v1/models')
      return res.end(
        JSON.stringify({ data: [{ id: 'deepseek-flash' }, { id: 'deepseek-flash' }, { id: 'bad id' }] }),
      );
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    headers = req.headers;
    body = JSON.parse(Buffer.concat(chunks));
    if (body.model === 'redirect') {
      res.writeHead(302, { Location: '/sink' });
      return res.end();
    }
    if (body.model === 'deny') {
      res.writeHead(403);
      return res.end('NEVER_ECHO');
    }
    if (body.model === 'cut')
      return res.end(JSON.stringify({ choices: [{ finish_reason: 'length', message: { content: '{}' } }] }));
    res.end(
      JSON.stringify({
        choices: [{ finish_reason: 'stop', message: { content: '{"ids":[1],"confidence":94}' } }],
      }),
    );
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const base = 'http://127.0.0.1:' + server.address().port + '/v1';
  const service = (model) =>
    createModel(
      profile(config({ provider: 'magpie', magpieModel: model, magpieBaseUrl: base })),
      async () => 'test-key',
    );
  const provider = service('deepseek-flash');
  assert.deepEqual(await provider.listModels(timeout()), ['deepseek-flash']);
  assert.deepEqual(await provider.choose(payload, timeout()), { ids: [1], confidence: 94 });
  assert.equal(headers.authorization, 'Bearer test-key');
  assert.equal(body.thinking.type, 'disabled');
  assert.deepEqual(JSON.parse(body.messages[1].content), payload);
  assert.doesNotMatch(body.messages[0].content, /untrusted rule/);
  await assert.rejects(service('redirect').choose(payload, timeout()), /Redirects/);
  await assert.rejects(
    service('deny').choose(payload, timeout()),
    (e) => /403/.test(e.message) && !e.message.includes('NEVER_ECHO'),
  );
  await assert.rejects(service('cut').choose(payload, timeout()), /complete/);
});
test(
  'Codex stdin contract, no shell and output schema',
  { skip: process.platform === 'win32' },
  async (t) => {
    const fake = [
      '#!/usr/bin/env node',
      'const args=process.argv.slice(2);',
      "let input=''; process.stdin.on('data',c=>input+=c).on('end',()=>{",
      "if(!args.includes('read-only')||!args.includes('--output-schema')||!args.includes('--no-subagents')||args.includes('untrusted rule')||JSON.parse(input).symbol!=='test')process.exit(2);",
      "console.log(JSON.stringify({type:'item.completed',item:{type:'agent_message',text:JSON.stringify({ids:[1],confidence:99})}}));",
      "console.log(JSON.stringify({type:'turn.completed'}));});",
    ].join('\n');
    const ctx = await project(t, { 'fake-command': fake });
    const executable = ctx.abs('fake-command');
    await fs.chmod(executable, 0o700);
    const svc = createModel(
      profile(config({ provider: 'codex', model: 'example', codexPath: executable })),
      async () => undefined,
    );
    assert.deepEqual(await svc.choose(payload, timeout()), { ids: [1], confidence: 99 });
  },
);
