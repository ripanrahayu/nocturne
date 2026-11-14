# Turn on sign-in and sync

Nocturne runs completely without this. Do these steps only when you want chats
to follow you between devices, or when you're ready to sell a Pro tier.
Budget about 15 minutes. Everything here is on Supabase's free tier.

---

## 1. Create the project (3 min)

1. Go to **supabase.com** → sign up with GitHub (use `ripanrahayu`).
2. **New project**. Name it `nocturne`. Pick the region closest to you —
   for Indonesia, **Singapore**.
3. Set a database password and **save it somewhere safe**. You won't need it for
   the app, only for direct database access.
4. Wait ~2 minutes for provisioning.

## 2. Create the tables (2 min)

1. In the left sidebar, open **SQL Editor** → **New query**.
2. Open `supabase/schema.sql` from this repo, copy the whole file, paste it in.
3. Press **Run**. You should see "Success. No rows returned".

This creates `profiles`, `conversations`, `presets`, their row-level security
policies, and the trigger that stops anyone from giving themselves Pro.

## 3. Connect the app (2 min)

1. **Project Settings** (gear icon) → **API**.
2. Copy two values:
   - **Project URL** — looks like `https://abcdefgh.supabase.co`
   - **anon public** key — a long string starting with `eyJ`
3. Copy `.env.example` to `.env.local` and fill both in:

```sh
cp .env.example .env.local     # then edit it
```

```sh
# .env.local — gitignored, never committed
VITE_SUPABASE_URL=https://abcdefgh.supabase.co
VITE_SUPABASE_ANON_KEY=sb_publishable_...
```

4. Rebuild (`npm run build`, or just `npm run dev`). The pill in the top bar
   now says **Sign in** instead of **Local**.

For production, add the same two variables in **Vercel → Settings →
Environment Variables** (or your host's equivalent) and redeploy. Nothing is
hardcoded in the repository, so the same commit can point at different
backends.

> The anon key is safe to publish — it is in the JavaScript of every Supabase
> web app. Your data is protected by row-level security, not by hiding this key.
> The **service_role** key is the dangerous one; never put it in `.env.local`
> or anywhere else in this repo.

## 4. Email + password (works immediately)

Already done — no extra setup. Users can create accounts from the app.

**While testing**, Supabase asks new users to confirm their email. Either click
the link in the email, or turn it off for now: **Authentication → Providers →
Email → Confirm email → off**.

## 5. Google sign-in (10 min, optional)

1. **Google Cloud Console** → console.cloud.google.com
2. Create a project (or pick one) → **APIs & Services** → **OAuth consent screen**
   - User type: **External**
   - App name: `Nocturne`, your email, save
   - Scopes: leave default, save
   - **Test users**: add your own Gmail so you can test before publishing
3. **Credentials** → **Create credentials** → **OAuth client ID**
   - Application type: **Web application**
   - **Authorized redirect URIs** → add exactly:
     ```
     https://<your-project-ref>.supabase.co/auth/v1/callback
     ```
     (find `<your-project-ref>` at the start of your Project URL)
4. Copy the **Client ID** and **Client secret**.
5. Back in Supabase: **Authentication → Providers → Google** → enable, paste both,
   **Save**.
6. In Supabase → **Authentication → URL Configuration**, set:
   - **Site URL**: your deployed address, e.g. `https://nocturne.vercel.app`
   - **Redirect URLs**: same, plus `http://localhost:5173` for local testing

The "Continue with Google" button in the app starts working immediately.

## 6. Check it

```sh
npm run build
node node_modules/vite/bin/vite.js preview --host 0.0.0.0 --port 4173
```

Open it, click the pill, sign in, send a message. Then open the Supabase
**Table Editor → conversations** — your chat should be there with a `payload`
column holding the message tree.

Try a second browser: sign in with the same account, the chat appears.

---

## How much this costs

| | Free tier | Rough capacity |
|---|---|---|
| Database | 500 MB | ~250k–400k messages |
| Monthly active users | 50,000 | far more than you need |
| Bandwidth | 5 GB/month | thousands of users |
| Price | **$0** | — |

Two limits worth knowing:

- **Projects pause after 7 days of inactivity.** Data is not lost — click
  Restore in the dashboard. Keep the app in use and this never happens.
- **500 MB is shared** across tables, backups and logs.

When you outgrow it, Pro is **$25/month**. By then you should have paying users.

---

## How Pro works

`profiles.plan` is `'free'` or `'pro'`. A trigger stops a signed-in user from
changing it on themselves — only the **service_role** key can, so upgrades must
come from a server-side payment webhook.

Right now `pro` only lifts the free cap of 100 synced chats. Deliberately no
token limits: users bring their own API keys and pay their provider directly,
so putting a limit on messages would be punishing the wrong person.

To flip an account to Pro by hand while there is no payment system:

```sql
-- in the Supabase SQL editor
update public.profiles set plan = 'pro' where email = 'someone@example.com';
```

The SQL editor runs as service_role, so the protection trigger lets it through.

---

## What is NOT stored on the server

**API keys.** They live in the browser's `localStorage` on each device and are
never uploaded. A database leak cannot expose a provider key. This is
intentional — do not "improve" it by syncing keys without encrypting them
client-side first.

Keys and settings are stored per account on the device: a second account on
the same browser does not inherit the first account's provider or keys. The
first account to sign in after the per-account update keeps the settings the
device already had; later accounts start from the defaults.

Also local-only: your selected provider, model, temperature, and font size.
Those are per-account device preferences, not data.


---

## Verified against a live project

`test/live.test.mjs` runs the real app bundle against the real project. It
checks: sign-in, profile auto-creation, streaming, that a conversation reaches
the server, that an anonymous request sees nothing (RLS), and that a user
cannot raise their own `plan` to `pro`.

```sh
npm run test:live                                  # signs up a throwaway account
NOCTURNE_TEST_EMAIL=you@example.com \
NOCTURNE_TEST_PASSWORD=... npm run test:live       # use an existing one
```

It skips cleanly when `VITE_SUPABASE_URL` / `VITE_SUPABASE_ANON_KEY` are unset.

### Gotcha: "Sign-up did not return a session"

Supabase sends a confirmation email on sign-up. Its built-in SMTP allows only a
couple per hour, so during testing you will hit
`over_email_send_rate_limit` or get an empty body. Turn off
**Authentication → Providers → Email → Confirm email** while developing. Signing
*in* is not rate limited and always works.

The app shows that exact message when it happens, rather than failing silently.
