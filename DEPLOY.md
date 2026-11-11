# Nocturne — deployment notes

Live: **https://nocturne-liard.vercel.app**
Vercel project: `nocturne` (team `Xvpann`)
Supabase project: `jtbkxyhxegkxsocarrke`

## How this deployment was made

Static upload via the Vercel deployments API, not the git integration. The
GitHub App is not installed on the Vercel account, so pushes do **not** deploy
automatically. To ship a change:

```sh
npm run build
# then re-run the deploy step (see "Deploying" below)
```

## Environment variables (set in Vercel, Production + Preview + Development)

| Key | Value |
| --- | --- |
| `VITE_SUPABASE_URL` | `https://jtbkxyhxegkxsocarrke.supabase.co` |
| `VITE_SUPABASE_ANON_KEY` | the publishable key in `.env.local` |

These are inlined into the JavaScript bundle by Vite. That is expected: the
publishable key is public by design and row-level security protects the data.
Never put a provider API key (Anthropic/OpenAI) in a `VITE_` variable.

### River proxy access (`/api/river`)

| Key | Value |
| --- | --- |
| `RIVER_ALLOWED_EMAILS` | comma-separated emails allowed to spend the shared River balance |
| `VITE_OWNER_EMAILS` | owner accounts of a private instance; also the River list when `RIVER_ALLOWED_EMAILS` is empty |

The proxy is fail-closed: an account not on the list gets a 403 with a clear
message, and with both variables empty nobody can use River. The list is read
on every request; changing it in Vercel needs a redeploy to take effect.

## Two settings that had to be changed

1. **Deployment protection off.** With SSO protection on, every request
   returned `302` to `vercel.com/sso-api` and nobody but the owner could open
   the site.
2. **Framework set to null.** With `framework: "vite"` Vercel tried to run
   `vite build` on the uploaded files and failed with exit code 127, because
   the upload is already-built static output. `vercel.json` is still in the
   repo for people deploying with the CLI or the Git integration; the API
   deploy passes the same routes and headers inline instead.

## Routes configured on the deployment

- `/((?!assets/|sw\.js).*)` → `/index.html` (SPA fallback, so deep links work)
- `/assets/(.*)` → `cache-control: public, max-age=31536000, immutable`
- `/sw.js` → `cache-control: public, max-age=0, must-revalidate`
- all routes → `x-content-type-options: nosniff`, `referrer-policy: no-referrer`,
  `x-frame-options: DENY`

## Verified after deploy

- `/`, `/sw.js`, `/manifest.webmanifest`, icon files, and a deep route all 200
- security headers present on `/`
- the publishable Supabase key is present in the shipped bundle
- sign-in against the Supabase project succeeds

## To make pushes deploy automatically

Install the GitHub App: Vercel dashboard → the project → **Settings → Git** →
connect `ripanrahayu/nocturne`. After that, set the framework back to **Vite**
and let Vercel build on every push — it has npm and will run `npm run build`.
