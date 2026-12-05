// Afara as an MCP server (Model Context Protocol, Streamable HTTP transport, stateless).
// Any MCP client (Claude, ChatGPT, agent frameworks) can add https://<host>/mcp as a connector
// and get three tools: translate, detect_language and list_languages.
//
// Each POST carries one JSON-RPC message (or a batch); replies are plain JSON.
// There is no server-to-client stream, so GET returns 405 as the transport allows.

import { languageFromName } from '../../web/commands.js';
import { EngineError } from './engine.js';
import { LANGUAGES, isSupported, languageName } from './languages.js';

const PROTOCOL_VERSIONS = ['2025-06-18', '2025-03-26', '2024-11-05'];
const SERVER_INFO = { name: 'afara', title: 'Afara translator', version: '0.1.0' };

const INSTRUCTIONS =
  'Afara translates text between 44 languages, including Yoruba, with free open models. ' +
  'Use translate to put a message into the language its reader speaks. ' +
  'Languages can be given as codes ("ja") or names ("Japanese", "japonais", "日本語"). ' +
  'Leave "from" out to detect it. Results are machine translation: for anything important, ' +
  'tell the user so, and offer to check it by translating it back.';

const TOOLS = [
  {
    name: 'translate',
    title: 'Translate text',
    description:
      'Translate text into another language. Use this whenever the user wants a message written or sent in a language other than the one they wrote it in.',
    inputSchema: {
      type: 'object',
      properties: {
        text: { type: 'string', description: 'The text to translate (up to 5,000 characters).' },
        to: { type: 'string', description: 'Target language: a code like "ja" or a name like "Japanese".' },
        from: { type: 'string', description: 'Source language code or name. Leave out to detect it automatically.' },
      },
      required: ['text', 'to'],
    },
    outputSchema: {
      type: 'object',
      properties: { from: { type: 'string' }, to: { type: 'string' }, translation: { type: 'string' } },
      required: ['from', 'to', 'translation'],
    },
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
  {
    name: 'detect_language',
    title: 'Detect language',
    description: 'Tell which language a piece of text is written in.',
    inputSchema: {
      type: 'object',
      properties: { text: { type: 'string', description: 'The text to check.' } },
      required: ['text'],
    },
    outputSchema: {
      type: 'object',
      properties: { language: { type: 'string' }, name: { type: 'string' }, confidence: { type: 'number' } },
      required: ['language', 'name'],
    },
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
  {
    name: 'list_languages',
    title: 'List languages',
    description: 'List the languages Afara can translate between, with their codes.',
    inputSchema: { type: 'object', properties: {} },
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
];

class ToolInputError extends Error {}

function resolveLanguage(value, field, allowAuto = false) {
  if (value === undefined || value === null || value === '') {
    if (allowAuto) return 'auto';
    throw new ToolInputError(`"${field}" is required.`);
  }
  if (typeof value !== 'string') throw new ToolInputError(`"${field}" must be a language code or name.`);
  const v = value.trim();
  if (allowAuto && v.toLowerCase() === 'auto') return 'auto';
  if (isSupported(v.toLowerCase())) return v.toLowerCase();
  const byName = languageFromName(v);
  if (byName) return byName;
  throw new ToolInputError(`Afara does not know the language "${v}". Call list_languages to see the options.`);
}

function requireText(value, max) {
  if (typeof value !== 'string' || !value.trim()) throw new ToolInputError('"text" must be a non-empty string.');
  if (value.length > max) throw new ToolInputError(`"text" must be at most ${max} characters.`);
  return value;
}

const ok = (text, structured) => ({ content: [{ type: 'text', text }], ...(structured ? { structuredContent: structured } : {}) });
const toolError = (text) => ({ content: [{ type: 'text', text }], isError: true });

async function callTool(name, args, { engine, config }) {
  try {
    if (name === 'translate') {
      const text = requireText(args.text, config.maxTextChars);
      const to = resolveLanguage(args.to, 'to');
      const from = resolveLanguage(args.from, 'from', true);
      const r = await engine.translateMany({ text, source: from, targets: [to] });
      const translation = r.out[to];
      if (typeof translation !== 'string') return toolError(`No model is available for ${languageName(r.source)} to ${languageName(to)} yet.`);
      return ok(translation, { from: r.source, to, translation });
    }
    if (name === 'detect_language') {
      const text = requireText(args.text, config.maxTextChars);
      const d = await engine.detect(text);
      return ok(`${languageName(d.language)} (${d.language})`, { language: d.language, name: languageName(d.language), confidence: d.confidence ?? 0 });
    }
    if (name === 'list_languages') {
      const lines = LANGUAGES.map((l) => `${l.code}: ${l.name}${l.native !== l.name ? ` (${l.native})` : ''}`);
      return ok(lines.join('\n'), { languages: LANGUAGES.map(({ code, name: n, native }) => ({ code, name: n, native })) });
    }
    return null; // unknown tool
  } catch (e) {
    if (e instanceof ToolInputError || e instanceof EngineError) return toolError(e.message);
    return toolError('The translation server could not complete this request. Try again in a minute.');
  }
}

async function handleMessage(msg, ctx) {
  const isRequest = msg && typeof msg === 'object' && msg.jsonrpc === '2.0' && typeof msg.method === 'string';
  if (!isRequest) return { jsonrpc: '2.0', id: msg?.id ?? null, error: { code: -32600, message: 'Invalid request' } };
  const { id, method, params = {} } = msg;
  if (id === undefined) return null; // a notification (for example notifications/initialized): no reply

  switch (method) {
    case 'initialize': {
      const asked = params.protocolVersion;
      const protocolVersion = PROTOCOL_VERSIONS.includes(asked) ? asked : PROTOCOL_VERSIONS[0];
      return { jsonrpc: '2.0', id, result: { protocolVersion, capabilities: { tools: { listChanged: false } }, serverInfo: SERVER_INFO, instructions: INSTRUCTIONS } };
    }
    case 'ping':
      return { jsonrpc: '2.0', id, result: {} };
    case 'tools/list':
      return { jsonrpc: '2.0', id, result: { tools: TOOLS } };
    case 'tools/call': {
      const result = await callTool(params.name, params.arguments ?? {}, ctx);
      if (!result) return { jsonrpc: '2.0', id, error: { code: -32602, message: `Unknown tool: ${params.name}` } };
      return { jsonrpc: '2.0', id, result };
    }
    default:
      return { jsonrpc: '2.0', id, error: { code: -32601, message: `Method not found: ${method}` } };
  }
}

/** Handles one POST body. Returns { status, body } where body is null for 202 Accepted. */
export async function handleMcp(payload, ctx) {
  if (Array.isArray(payload)) {
    if (!payload.length) return { status: 400, body: { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Empty batch' } } };
    const replies = (await Promise.all(payload.map((m) => handleMessage(m, ctx)))).filter(Boolean);
    return replies.length ? { status: 200, body: replies } : { status: 202, body: null };
  }
  const reply = await handleMessage(payload, ctx);
  return reply ? { status: 200, body: reply } : { status: 202, body: null };
}
