# Afara

Speak or type in your language. Send it in theirs. Free and open source.

> "Hey Afara, I'm dictating in English, send it in Japanese."
> ...your message...
> "Hey Afara, send."

*Afara* is Yoruba for "bridge".

Afara is one translation engine with several ways in:

| Part | Folder | What it is | Status |
| --- | --- | --- | --- |
| API server | `server/` | Open HTTP (+ WebSocket when self-hosted) API that every front door uses. Node.js 22, no outside packages. Runs on Vercel or any server. | Built and tested (51 automated tests, including the voice-command parser) |
| Afara Web | `web/` | Web app: I speak → Send it in, one translation, "Hey Afara" voice commands, hands-free mode. | Built and tested in Chromium |
| Model worker | `worker/` | Runs the free open models on your GPU server: MADLAD-400 (translation), Whisper (speech), Lingua (language detection). | HTTP layer tested; models get their first real run on your server |
| Android SDK | `android/sdk/` | `Afara.translate()` and `AfaraDictation` for any Android app. Phone first (ML Kit), server for the rest. | Source complete; compiled by the GitHub workflow |
| Android keyboard | `android/keyboard/` | The Afara keyboard for any app on the phone. | Source complete; compiled by the GitHub workflow |

Launch languages: English, French, Japanese, Spanish, Yoruba. 44 languages are accepted in total.

## Voice commands

Start with "Hey Afara" (anywhere in what you say). Setting a language never sends; only "send" does.

| Say | Does |
| --- | --- |
| "Hey Afara, I'm dictating in English, send it in Japanese." | Sets both languages; what you say next is the message |
| "Hey Afara, switch to French." / "translate to Yoruba" / "Japanese." | Changes the language to send in |
| "Hey Afara, English to Spanish." | Sets both |
| "Hey Afara, send." | Puts the translation in the box and presses Send |
| "Hey Afara, stop." | Puts the translation in the box, without sending |
| "Hey Afara, new line." / "delete that." / "cancel." | Edits the message |

Language names work in several languages ("Japanese", "japonais", "日本語"). Command words are English for now; French, Spanish and Yoruba command words come after native-speaker review. The same parser runs on the web (`web/commands.js`) and Android (`AfaraCommands.kt`), with the same test cases on both.

**Hands-free:** turn on "Listen for 'Hey Afara'" and Afara ignores everything until it hears its name. It listens only while the page is open or the keyboard is on screen, never in the background.

## For AI agents

- MCP connector: `https://afara-lilac.vercel.app/mcp` (tools: translate, detect_language, list_languages)
- Agent skill: [skills/afara/SKILL.md](skills/afara/SKILL.md), or download `https://afara-lilac.vercel.app/afara-skill.zip`
- `/llms.txt` for language models

## How it stays free

1. **On the device first.** Afara Web uses Chrome's built-in translator on desktop where it has the language pack. The Android keyboard uses Google ML Kit, which is free and works offline once a language pack is downloaded. Dictation uses the phone's or browser's own recognizer where it supports the language.
2. **Your own server second.** Everything else, including all Yoruba, goes to the model worker running free open models.
3. **Limits protect the budget.** Free API keys, per-key and per-IP rate limits, and a daily allowance of server voice time. Typing on the device has no limit.

## Run it in 1 minute (demo mode)

Needs Node.js 22. No models: results are labelled `[es] ...` instead of translated, so you can try every screen and flow.

```bash
cd server
npm start
# open http://localhost:8080
```

## Host it for free (Vercel + Modal)

The website and API run on Vercel; the models run on Modal's GPUs, which sleep when nobody is using them. Step by step: [docs/LAUNCH.md](docs/LAUNCH.md). Google Play: [docs/PLAY_STORE.md](docs/PLAY_STORE.md).

## Run the full free stack on your own GPU server

Needs a Linux server with an NVIDIA GPU, Docker and the NVIDIA container toolkit. The first start downloads about 16 GB of models (MADLAD-400 3B is 11.8 GB).

```bash
cp .env.example .env      # set AFARA_SECRET and AFARA_WORKER_TOKEN to long random strings
docker compose up -d
# API and web app on port 8080. Put HTTPS in front (for example Caddy or Nginx).
```

Optional:

- **Compose mode ("Write for me")**: set `AFARA_COMPOSE_URL` and `AFARA_COMPOSE_MODEL` to any OpenAI-compatible endpoint. A free self-hosted open model through Ollama works, for example `http://ollama:11434/v1` with `llama3.1`.
- **LibreTranslate** as a second free translation engine: set `AFARA_LIBRETRANSLATE_URL`.

## Server settings

| Variable | Default | Meaning |
| --- | --- | --- |
| `PORT` | `8080` | Port |
| `AFARA_SECRET` | random at start | Signs short-lived stream tokens. Set it, or tokens break on restart |
| `AFARA_WORKER_URL` / `AFARA_WORKER_TOKEN` | none | Model worker address and shared token |
| `AFARA_LIBRETRANSLATE_URL` / `AFARA_LIBRETRANSLATE_KEY` | none | Optional LibreTranslate |
| `AFARA_COMPOSE_URL` / `AFARA_COMPOSE_MODEL` / `AFARA_COMPOSE_KEY` | none | Optional compose model |
| `AFARA_ALLOW_ANONYMOUS` | `true` | Allow calls without an API key (lower limit) |
| `AFARA_KEY_PER_MINUTE` / `AFARA_ANON_PER_MINUTE` | `60` / `20` | Requests per minute |
| `AFARA_VOICE_SECONDS_PER_DAY` | `1800` | Server dictation allowance per key or IP |
| `AFARA_TRUST_PROXY` | `false` | Read the client IP from `X-Forwarded-For`. Only behind your own proxy |
| `AFARA_REVOKED_KEYS` | none | Comma-separated key ids (the 16 characters after `afk_`) to block |

With no worker and no LibreTranslate set, the server runs in demo mode and says so in its log and on the web page.

## API

Full reference: [docs/API.md](docs/API.md).

```bash
curl -X POST https://your-server/v1/translate \
  -H 'content-type: application/json' \
  -d '{"text":"Je veux aider à construire un monde plus juste.","targets":["en","es","ja","yo"]}'
```

## Android

```bash
cd android
./gradlew assembleDebug
# APK: android/keyboard/build/outputs/apk/debug/keyboard-debug.apk
```

Needs JDK 17 and the Android SDK (Android Studio installs both). Pushing to GitHub runs the same build in `.github/workflows/android.yml` and attaches the APK to the run.

On the phone: open **Afara**, turn on the keyboard, allow the microphone, and enter your server address (`https://...`). Common languages translate on the phone even without a server.

Using the SDK in another app:

```kotlin
val afara = Afara(serverUrl = "https://your-server")
val r = afara.translate("Ẹ kú àárọ̀", targets = listOf("en", "fr", "ja"))
r.out["en"]   // translation
r.via["en"]   // DEVICE, SERVER or SAME
```

## Tests

```bash
cd server && npm test                                   # API, WebSocket, providers, web helpers
cd worker && python3 -m unittest discover -s tests -t . # worker HTTP layer
```

## Known limits in v0.1

- Typing Japanese on the Android keyboard needs kana input, which is not built yet. Japanese works by dictation, and as a target language everywhere.
- Chrome's built-in translator works on desktop only and has no Yoruba. Those cases use the server automatically.
- On Android, "send" presses the app's Send key when the app offers one to keyboards (Telegram, Messages and most chat apps). WhatsApp needs its "Enter is send" setting plus Afara's "Send by pressing Enter" option; otherwise Afara fills the box and you tap Send.
- When you dictate through the phone's or browser's recognizer, commands are heard best if spoken in the language you dictate in or in English.
- Spoken commands ("new line", "delete that") are in English, French and Spanish. Yoruba and Japanese commands need native-speaker review first.
- Translation quality, above all for Yoruba, must be checked with native speakers before launch.
- "Literal / Natural" changes compose mode now. MADLAD-400 and LibreTranslate ignore it for plain translation.
- On Vercel, rate limits are counted per serverless instance, so they are looser than on a single server. Add a shared store (for example Upstash Redis) before heavy public use.
- Live drafts while speaking come from the browser or phone recognizer. Server dictation (Yoruba, "Detect language") translates each phrase when you pause.

## Privacy

Afara stores no text or audio. The server logs only method, path, status and timing. API keys are signed, not stored. Full policy: [web/privacy.html](web/privacy.html). The Android keyboard never translates password, number or incognito fields.

## Licence

Apache 2.0. See [LICENSE](LICENSE) and [NOTICE](NOTICE).
