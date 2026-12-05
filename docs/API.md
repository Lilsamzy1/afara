# Afara API v1

Base URL: your server, for example `https://afara.example.com`. All bodies are JSON (`content-type: application/json`).

## Keys and limits

- **Free key:** `POST /v1/keys` with `{}` returns `{"key":"afk_...","limits":{...}}`. Store it: keys are signed, not stored, so they cannot be shown again.
- Send it as `Authorization: Bearer afk_...`. Without a key, calls are allowed at a lower rate per IP (unless the server turns that off).
- Every response carries `x-ratelimit-limit` and `x-ratelimit-remaining`. Over the limit: `429` with `retry-after` in seconds.
- Up to 5 target languages per call. Text up to 5,000 characters.

## Errors

```json
{"error":{"code":"bad_targets","message":"Choose between 1 and 5 target languages."}}
```

| Status | Codes |
| --- | --- |
| 400 | `bad_request`, `bad_json`, `bad_source`, `bad_target`, `bad_targets`, `text_too_long` |
| 401 | `bad_key`, `key_required` |
| 413 / 415 | `body_too_large` / `bad_content_type` |
| 422 | `unsupported_source`, `detect_failed` |
| 429 | `rate_limited` |
| 501 | `no_compose`, `no_speech` (not configured on this server) |

## Endpoints

### `GET /health`
`{"ok":true,"demo":false,"providers":["worker"],"speech":true,"compose":false}`

### `GET /v1/languages`
`{"languages":[{"code":"yo","name":"Yoruba","native":"Yorùbá","launch":true}, ...],"maxTargets":5}`

### `POST /v1/translate`
```json
{"text":"Je veux aider.","source":"auto","targets":["en","es","yo"],"style":"natural"}
```
```json
{"source":"fr","detected":{"language":"fr","confidence":0.97},"out":{"en":"I want to help.","es":"Quiero ayudar.","yo":"..."}}
```
- `source`: a language code or `"auto"` (default).
- A target equal to the source is returned unchanged.
- If no model can serve a target, it is left out of `out` and listed in `errors`, for example `{"errors":{"xx":"no_provider"}}`. The other targets still succeed.

### `POST /v1/detect`
`{"text":"Ẹ kú àárọ̀"}` → `{"language":"yo","confidence":0.93}`

### `POST /v1/backtranslate`
Translate a result back, to check what it says.
`{"text":"Quiero ayudar.","source":"es","target":"en"}` → `{"source":"es","target":"en","text":"I want to help."}`

### `POST /v1/compose`
Write text from an instruction, then translate it.
```json
{"instruction":"Write an email about the world I want to help create","source":"auto","targets":["es","fr"]}
```
→ `{"source":"en","draft":"...","out":{"es":"...","fr":"..."}}`

### `POST /v1/transcribe?source=auto&targets=es,fr&sampleRate=16000`
Body: one spoken phrase as raw 16-bit mono PCM, `content-type: application/octet-stream`, up to 1 MB (about 30 s at 16 kHz). Leave out `targets` to get the text only.
→ `{"lang":"yo","text":"...","out":{"es":"...","fr":"..."}}`, or `{"lang":"en","text":"New line.","command":"new_line"}`.
Counts toward the daily voice allowance (`429 voice_limit` when used up). Works on serverless hosts.

### `GET /v1/warm`
Wakes the model server (it sleeps when idle). Returns at once with `{"ok":true}`.

### `POST /v1/stream-token` (self-hosted only)
`{}` → `{"token":"...","expiresIn":300,"voiceSecondsLeftToday":1740}`. Use it within 5 minutes to open the stream.

## Live speech: `GET /v1/stream?token=...` (WebSocket, self-hosted only; not available on Vercel)

1. Send `{"type":"start","source":"auto","targets":["es","fr"],"mode":"dictate","style":"natural","sampleRate":16000}`.
2. Wait for `{"type":"ready"}`.
3. Send audio as binary frames: 16-bit little-endian mono PCM at `sampleRate`, about 100 ms per frame.
4. Send `{"type":"stop"}` when done. The server finishes the last phrase, then sends `{"type":"done"}`.

The server cuts phrases at pauses (about 0.7 s) or after 12 s of talking.

| Message | Meaning |
| --- | --- |
| `{"type":"draft","seg":3,"lang":"en","source":"I want to","out":{"es":"Quiero"}}` | Grey preview of the phrase in progress, first target only |
| `{"type":"final","seg":3,"lang":"en","source":"I want to help.","out":{"es":"...","fr":"..."}}` | Locked phrase in every target. Replaces drafts with the same `seg` |
| `{"type":"command","seg":4,"name":"new_line"}` | A spoken command: `new_line`, `delete_that`, `full_stop` |
| `{"type":"heard","seg":1,"text":"..."}` | Compose mode: part of the instruction heard so far |
| `{"type":"compose","lang":"en","source":"<draft>","out":{...}}` | Compose mode, after stop |
| `{"type":"error","code":"voice_limit","message":"..."}` | Problem. `voice_limit` ends server dictation for the day |

Close codes: `1008` voice limit reached, `1011` speech not configured.

## MCP connector for AI agents

`POST /mcp` is a Model Context Protocol server (Streamable HTTP, stateless, JSON replies). Add `https://afara-lilac.vercel.app/mcp` as a remote connector in any MCP client. No sign-in; the same fair-use limits as the HTTP API apply.

Tools:

| Tool | Arguments | Returns |
|---|---|---|
| `translate` | `text`, `to`, optional `from` (codes or names, e.g. `"ja"` or `"Japanese"`) | the translation, plus `{from, to, translation}` as structured content |
| `detect_language` | `text` | `{language, name, confidence}` |
| `list_languages` | none | every code and name |

Bad input comes back as a tool result with `isError: true` and a message the model can act on. `GET /mcp` returns 405, since there is no server-to-client stream.

An agent skill that explains when and how to call Afara lives in `skills/afara/SKILL.md`, and is served zipped at `/afara-skill.zip`. `/llms.txt` summarises all of this for language models.
