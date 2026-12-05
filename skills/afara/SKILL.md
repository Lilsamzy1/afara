---
name: afara
description: Translate a message into another language with Afara, a free open-source translator (44 languages, including Yoruba). Use when the user wants something written, sent or read in a language other than the one it is in, says "send it in Japanese", "translate this to French" or "what does this Yoruba say", or asks which language a text is in.
---

# Afara translator

Afara translates text between 44 languages with free, open models. Its home is https://afara-lilac.vercel.app. It keeps no text it is sent.

## The fastest way: the MCP connector

If your environment supports MCP connectors, add this URL as a remote MCP server (no sign-in needed):

```
https://afara-lilac.vercel.app/mcp
```

It gives you three tools: `translate`, `detect_language` and `list_languages`. Prefer them over the HTTP calls below when they are available.

## Without MCP: the HTTP API

All calls are JSON over HTTPS. No key is needed for light use; heavier use should send a free key as `Authorization: Bearer afk_...` (get one with `POST /v1/keys` and body `{}`).

**Translate**

```bash
curl -s https://afara-lilac.vercel.app/v1/translate \
  -H 'content-type: application/json' \
  -d '{"text":"I will see you tomorrow at 6.","source":"en","targets":["ja"]}'
```

Reply: `{"source":"en","out":{"ja":"明日の６時に会いましょう。"}}`

- `source` is a language code, or `"auto"` to detect it.
- `targets` is a list of 1 to 5 codes. For a single language, send one.
- Text up to 5,000 characters per call. Split longer text at paragraph breaks.

**Detect a language**: `POST /v1/detect` with `{"text":"..."}` → `{"language":"yo","confidence":0.95}`

**Check a translation** by translating it back: `POST /v1/backtranslate` with `{"text":"<translation>","source":"<its language>","target":"<original language>"}`.

**List languages**: `GET /v1/languages`.

## Language codes

Launch languages: `en` English, `fr` French, `ja` Japanese, `es` Spanish, `yo` Yoruba.
Also: `af` `am` `ar` `bn` `cs` `da` `de` `el` `fa` `fi` `ha` `he` `hi` `hu` `id` `ig` `it` `ko` `ms` `nl` `no` `pl` `pt` `ro` `ru` `so` `sv` `sw` `ta` `te` `th` `tl` `tr` `uk` `ur` `vi` `xh` `zh` `zu`.

## How to use it well

1. Work out the target language from what the user said ("send it in Japanese" → `ja`). If it is unclear who the reader is or what language they read, ask.
2. Keep the user's meaning, names, numbers, dates and links exactly. Translate one message per call; do not merge separate messages.
3. Show the translation, and for anything that matters (legal, medical, money, a first message to someone important) say it is machine translation and offer to check it by translating it back.
4. Yoruba output can miss tone marks or misread greetings. For Yoruba, always offer the back-translation check.
5. If a call fails with `rate_limited`, wait for the number of seconds in `retry-after`. If it returns `no_provider` for a language, say that language is not available yet.
6. The first call after a quiet spell can take up to a minute while the models wake up. That is normal; do not retry in a loop.

## Errors

Errors look like `{"error":{"code":"bad_targets","message":"..."}}`. The `message` is written for people and can be shown to the user as is.
