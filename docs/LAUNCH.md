# Getting Afara live

The hosted setup costs $0 a month to start:

| Part | Where | Cost |
| --- | --- | --- |
| Website + API | Vercel (Hobby), from the GitHub repo | Free |
| Translation and speech models | Modal (Starter), GPU only while in use | $30 a month free credit, then per second |
| Android keyboard | Google Play | $25 one time |
| Domain | any registrar or Vercel | about $12 a year for a .com |

## 1. GitHub
Create the public repo `afara` and push this folder. CI runs the server tests and builds the Android APK on every push.

## 2. Model worker on Modal

GitHub deploys it for you (`.github/workflows/modal.yml`).

1. In Modal: **Settings → API Tokens → New token**. Copy the token ID (`ak-...`) and token secret (`as-...`).
2. Make a worker token: a long random string (`openssl rand -hex 32`). Save it in a password manager.
3. In GitHub: repo **Settings → Secrets and variables → Actions → New repository secret**. Add `MODAL_TOKEN_ID`, `MODAL_TOKEN_SECRET` and `AFARA_WORKER_TOKEN`.
4. **Actions → Deploy model worker to Modal → Run workflow.**

The run ends by printing the URL, like `https://<you>--afara-worker-serve.modal.run`. The first request after deploying downloads about 16 GB of models into a Modal volume, which takes several minutes once. After that, a cold start loads them in about a minute, and the GPU stays warm for 5 minutes after the last request.

Check it: open `https://<you>--afara-worker-serve.modal.run/health`. You should see `{"ok": true}`.

## 3. Vercel
Import the GitHub repo as a Vercel project (no build command; `vercel.json` does the rest). Set these environment variables:

| Variable | Value |
| --- | --- |
| `AFARA_SECRET` | `openssl rand -hex 32`. Signs API keys; never change it after launch |
| `AFARA_WORKER_URL` | the Modal URL from step 2 |
| `AFARA_WORKER_TOKEN` | the same token as in the Modal secret |
| `AFARA_COMPOSE_URL` / `AFARA_COMPOSE_MODEL` | optional, for "Write for me" with a real model |

Redeploy. Open `/health`: `"demo": false` and `"providers": ["worker"]` means real translation is on.

## 4. Domain
Add the domain to the Vercel project (Settings → Domains). Update the contact email in `web/privacy.html` to an address on that domain.

## 5. Android
Follow [PLAY_STORE.md](PLAY_STORE.md). Until Play approval, testers can install the debug APK from the latest Android workflow run on GitHub.

## Before announcing
- [ ] Native speakers check 50 to 100 real sentences in each launch language, Yoruba first
- [ ] Time a cold start and a warm request from Lagos; note them in the README
- [ ] Set a spending limit in Modal (Settings → Usage) so free credit cannot be exceeded by surprise
- [ ] Test the keyboard on 2 or 3 real Android phones, including one on Android 15 or 16
