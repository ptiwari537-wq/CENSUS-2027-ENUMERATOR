# Census 2027 Hybrid Voice Mapper — Backend

This is a small Cloudflare Worker proxy for Gemini. It does **not** save transcripts, family records, or AI responses.

## Security
- Never put the Gemini API key in `index.html`, browser JavaScript, GitHub, or a public config file.
- Add it in Cloudflare as a Worker Secret named `GEMINI_API_KEY`.
- Set `APP_ORIGIN` to the exact deployed Census Manager origin (scheme + host, no trailing slash), for example `https://YOUR-SITE.pages.dev`.
- The Worker rejects browser origins that do not match `APP_ORIGIN`.
- The endpoint limits transcript length to 15,000 characters and does not log request bodies.
- AI output is only a suggestion. The client must show a review screen and require explicit user confirmation before applying answers.
- Questions 36–40: full identity numbers must not be returned by the AI. Ask the respondent to enter sensitive numbers directly in the local app if the official process requires them.

## Deploy with Cloudflare dashboard (no command line required)
1. Open https://dash.cloudflare.com/ and sign in.
2. Go to **Workers & Pages** → **Create** → **Create Worker**.
3. Give it a name such as `census-voice-mapper`.
4. Open **Edit code**, replace the starter code with the complete contents of `worker.js`, then **Deploy**.
5. Open the Worker → **Settings** → **Variables and Secrets**.
6. Add a secret:
   - Type: Secret
   - Name: `GEMINI_API_KEY`
   - Value: paste your Gemini API key directly into Cloudflare's secret field.
7. Add a plain-text variable:
   - Name: `APP_ORIGIN`
   - Value: the exact origin of the Census Manager website (for example `https://YOUR-SITE.pages.dev`).
8. Optional variable:
   - Name: `GEMINI_MODEL`
   - Value: `gemini-2.5-flash`
9. Save and deploy the new version.

## Test
Open `https://YOUR-WORKER.workers.dev/health`. It should return JSON with `ok: true`.

The mapping endpoint is `POST https://YOUR-WORKER.workers.dev/api/map` with JSON body:
```json
{ "transcript": "यहाँ परीक्षण के लिए नकली transcript लिखें।" }
```

Do not test with a real household's personal information until the Census Manager review screen, consent notice, and backend origin are configured.

## Important limitation
This backend currently returns question-number suggestions (1–40), not the app's internal field keys for composite questions. The next integration step must map each reviewed suggestion to the exact existing app fields, validate allowed options, and save only after user confirmation. Do not apply raw AI output directly to the member record.
