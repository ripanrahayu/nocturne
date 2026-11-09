# Security headers

`vercel.json` sends a Content-Security-Policy on every response. Two of its
directives differ from a textbook strict policy, and both differences are
deliberate. This file is the record of why, so the next person does not "fix"
them back into a bug.

## `script-src 'self' 'unsafe-inline'`

A strict `script-src 'self'` was the goal, and it breaks the artifact previews.

Artifacts are rendered with `iframe[srcdoc]` — an inline document holding
model-written HTML, CSS and JavaScript. A `srcdoc` frame **inherits the parent
document's CSP**; it does not get a policy of its own, and the `sandbox`
attribute controls capabilities rather than sources. So with `'self'` alone,
every `<script>` inside an artifact is blocked, and the calculator you just
asked for renders as a dead form.

The alternative that would allow `'self'` is to move artifact rendering to a
separate origin (a second host, or a blob URL with its own policy). That is a
larger change than a header, and it would not remove the need for inline scripts
— only relocate it.

What still holds with `'unsafe-inline'` present:

- No `'unsafe-eval'`. `eval`, `new Function` and string-timer execution are
  still refused everywhere, including inside artifacts.
- `object-src 'none'`, `base-uri 'self'`, `form-action 'self'`.
- `default-src 'self'`, so a stray `<script src>` to a third party is refused.
- Artifacts keep `sandbox="allow-scripts allow-modals allow-popups"` **without**
  `allow-same-origin`, so their origin is opaque: they cannot reach this app's
  localStorage, cookies or session, which is where the keys and tokens live.

The realistic threat here is a model-written artifact trying to read the API key
out of localStorage. The opaque origin is what stops it, and that control is
independent of `script-src`.

## `connect-src` is broad, on purpose

The app lets a user point a "custom" provider at any base URL, and Ollama runs
on `http://localhost:11434`. A `connect-src` listing only the providers that
ship in `PROVIDERS` would silently break both, and the failure — a fetch
refused with a console message most people never open — looks like the app
being broken rather than a policy doing its job.

The list is therefore the four public providers plus localhost. It is not `*`:
a script injected into the page cannot post the contents of localStorage to an
arbitrary host, which is the exfiltration path worth closing.

If you self-host with a different gateway, add its origin here.

## What was already fine and stays

- `X-Frame-Options: DENY` and `frame-ancestors 'none'` — the app cannot be
  framed, so it cannot be clickjacked.
- `Referrer-Policy: no-referrer` — share links are tokens in the URL, and a
  referrer leak would hand them to whatever a user clicked next.
- `X-Content-Type-Options: nosniff`.
- `Strict-Transport-Security` with `preload`, matching the TLS-only posture.
- No source maps: `vite.config` does not enable them, and `dist/` contains none.
