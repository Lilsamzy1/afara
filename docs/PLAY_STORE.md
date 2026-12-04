# Afara Keyboard on Google Play

## Before you start

- **Account:** Google Play developer account, $25 one time. A *personal* account created after 13 November 2023 must run a **closed test with at least 12 testers for 14 days in a row** before it can publish to everyone. An *organization* account (for example Syncthesis) skips that test but needs a D-U-N-S number and business verification.
- **Target API:** new apps must target Android 16 (API 36). Afara already does.
- **Package name:** `app.afara.keyboard`. It is permanent once uploaded. Change it in `android/keyboard/build.gradle.kts` first if you want another one (for example `com.getafara.keyboard`).

## Signing key (one time, keep it safe forever)

```bash
keytool -genkeypair -v -keystore afara-release.jks -alias afara -keyalg RSA -keysize 4096 -validity 10000
```

Store the file and passwords in a password manager. Then add four GitHub repository secrets (Settings → Secrets and variables → Actions):

| Secret | Value |
| --- | --- |
| `AFARA_KEYSTORE_BASE64` | output of `base64 -w0 afara-release.jks` (macOS: `base64 -i afara-release.jks`) |
| `AFARA_KEYSTORE_PASSWORD` | keystore password |
| `AFARA_KEY_ALIAS` | `afara` |
| `AFARA_KEY_PASSWORD` | key password |

The next push builds `afara-keyboard-release-aab` in the Android workflow run. Upload that `.aab` to Play Console. Turn on **Play App Signing** when asked.

## Store listing

**App name** (30 max): `Afara Keyboard: Translate`

**Short description** (80 max):
`Speak in your language, send it in theirs. Say "Hey Afara" to switch. Free.`

**Full description:**

```
Afara is a free keyboard that lets you speak or type in your own language and send it in someone else's.

Say "Hey Afara, I'm dictating in English, send it in Japanese", then talk. Afara shows the Japanese above the keys and puts it into WhatsApp, Gmail, LinkedIn or any app. Say "Hey Afara, send" and it sends.

WHAT IT DOES
• Speak or type in your language, send it in any of 44 languages
• "Hey Afara" voice commands: switch languages, send, new line, delete that
• Hands-free: Afara listens for its name while the keyboard is open
• Check: turn a translation back into your language to see what it really says
• Yoruba tone-mark keys (ẹ, ọ, ṣ, à, á and more)

PRIVATE BY DESIGN
• Common languages translate on your phone, even offline
• Nothing you type or say is stored
• Password, PIN and number fields are never translated or heard
• Listens only while the keyboard is on screen, never in the background
• No ads, no tracking

FREE AND OPEN SOURCE
Afara is open source under the Apache 2.0 licence. Afara means "bridge" in Yoruba.
```

**Category:** Tools. **Tags:** Keyboard, Translator.
**Contact email:** a public address you control (needed for the listing).
**Privacy policy URL:** `https://<your-domain>/privacy.html`

## Data safety form

| Question | Answer |
| --- | --- |
| Does the app collect or share user data? | Collects: **Yes** (text and voice are sent to the server to translate). Shares: **No** |
| Data types | Messages → "Other in-app messages"; Audio → "Voice or sound recordings" |
| Is it processed ephemerally? | **Yes**: processed in memory, not stored |
| Required or optional? | Optional: on-device translation works without it |
| Purpose | App functionality |
| Encrypted in transit? | **Yes** (HTTPS) |
| Can users request deletion? | Nothing is stored, so there is nothing to delete |

## Content rating

IARC questionnaire: category "Utility, productivity, communication or other"; no violence, sexual content, gambling or user-to-user sharing. Expected result: Everyone / PEGI 3.

## Graphics you need

- App icon 512 × 512 PNG (from `web/icon.svg`)
- Feature graphic 1024 × 500 PNG
- At least 2 phone screenshots (take them on a real phone or emulator: keyboard with the translation strip, settings screen)

## Release order

1. Internal testing: upload the `.aab`, install from the Play link on your own phone, check typing, dictation and settings.
2. Closed testing: invite 12+ testers (friends, Syncthesis community), keep them opted in for 14 days.
3. Apply for production access, answer the questionnaire, publish.
