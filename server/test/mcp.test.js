import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';

import { startServer } from '../test-support/helpers.js';

const rpc = (s, body, headers = {}) =>
  fetch(`${s.url}/mcp`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...headers },
    body: JSON.stringify(body),
  }).then(async (r) => ({ status: r.status, body: r.status === 202 ? null : await r.json() }));

describe('MCP server for AI agents', () => {
  let s;
  before(async () => {
    s = await startServer();
  });
  after(() => s.close());

  test('initialize, initialized notification, ping', async () => {
    const init = await rpc(s, { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } } });
    assert.equal(init.status, 200);
    assert.equal(init.body.result.protocolVersion, '2025-06-18');
    assert.equal(init.body.result.serverInfo.name, 'afara');
    assert.deepEqual(init.body.result.capabilities, { tools: { listChanged: false } });
    const older = await rpc(s, { jsonrpc: '2.0', id: 2, method: 'initialize', params: { protocolVersion: '2024-11-05' } });
    assert.equal(older.body.result.protocolVersion, '2024-11-05');
    const unknownVersion = await rpc(s, { jsonrpc: '2.0', id: 3, method: 'initialize', params: { protocolVersion: '1999-01-01' } });
    assert.equal(unknownVersion.body.result.protocolVersion, '2025-06-18');
    assert.equal((await rpc(s, { jsonrpc: '2.0', method: 'notifications/initialized' })).status, 202);
    assert.deepEqual((await rpc(s, { jsonrpc: '2.0', id: 4, method: 'ping' })).body, { jsonrpc: '2.0', id: 4, result: {} });
  });

  test('tools/list offers translate, detect_language, list_languages', async () => {
    const r = await rpc(s, { jsonrpc: '2.0', id: 5, method: 'tools/list' });
    assert.deepEqual(r.body.result.tools.map((t) => t.name), ['translate', 'detect_language', 'list_languages']);
    assert.deepEqual(r.body.result.tools[0].inputSchema.required, ['text', 'to']);
  });

  test('translate accepts codes and language names in any language', async () => {
    for (const to of ['ja', 'Japanese', 'japonais', '日本語']) {
      const r = await rpc(s, { jsonrpc: '2.0', id: 6, method: 'tools/call', params: { name: 'translate', arguments: { text: 'See you tomorrow', from: 'English', to } } });
      assert.equal(r.body.result.isError, undefined, to);
      assert.deepEqual(r.body.result.structuredContent, { from: 'en', to: 'ja', translation: '[ja] See you tomorrow' }, to);
      assert.equal(r.body.result.content[0].text, '[ja] See you tomorrow');
    }
    const auto = await rpc(s, { jsonrpc: '2.0', id: 7, method: 'tools/call', params: { name: 'translate', arguments: { text: 'Je veux aider le monde', to: 'yo' } } });
    assert.equal(auto.body.result.structuredContent.from, 'fr');
  });

  test('bad input comes back as a tool error the model can read, not a crash', async () => {
    const unknown = await rpc(s, { jsonrpc: '2.0', id: 8, method: 'tools/call', params: { name: 'translate', arguments: { text: 'Hi', to: 'Klingon' } } });
    assert.equal(unknown.body.result.isError, true);
    assert.match(unknown.body.result.content[0].text, /list_languages/);
    const empty = await rpc(s, { jsonrpc: '2.0', id: 9, method: 'tools/call', params: { name: 'translate', arguments: { text: '', to: 'fr' } } });
    assert.equal(empty.body.result.isError, true);
    const noTool = await rpc(s, { jsonrpc: '2.0', id: 10, method: 'tools/call', params: { name: 'nope', arguments: {} } });
    assert.equal(noTool.body.error.code, -32602);
    const noMethod = await rpc(s, { jsonrpc: '2.0', id: 11, method: 'resources/list' });
    assert.equal(noMethod.body.error.code, -32601);
    const invalid = await rpc(s, { hello: 'world' });
    assert.equal(invalid.body.error.code, -32600);
  });

  test('detect_language, list_languages and batches', async () => {
    const d = await rpc(s, { jsonrpc: '2.0', id: 12, method: 'tools/call', params: { name: 'detect_language', arguments: { text: 'こんにちは' } } });
    assert.equal(d.body.result.structuredContent.language, 'ja');
    assert.equal(d.body.result.structuredContent.name, 'Japanese');
    const l = await rpc(s, { jsonrpc: '2.0', id: 13, method: 'tools/call', params: { name: 'list_languages', arguments: {} } });
    assert.match(l.body.result.content[0].text, /yo: Yoruba \(Yorùbá\)/);
    const batch = await rpc(s, [{ jsonrpc: '2.0', id: 14, method: 'ping' }, { jsonrpc: '2.0', method: 'notifications/initialized' }]);
    assert.equal(batch.body.length, 1);
    assert.equal(batch.body[0].id, 14);
  });

  test('GET is refused with 405; CORS preflight works', async () => {
    const g = await fetch(`${s.url}/mcp`);
    assert.equal(g.status, 405);
    const pre = await fetch(`${s.url}/mcp`, { method: 'OPTIONS' });
    assert.equal(pre.status, 204);
    assert.match(pre.headers.get('access-control-allow-headers'), /mcp-protocol-version/);
  });
});
