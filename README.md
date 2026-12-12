# Nocturne

**Live demo:** https://nocturne-liard.vercel.app · MIT licensed · BYOK — provider keys never leave the browser.

A chat client for Claude, GPT and local models. Using it requires an account
(Supabase sign-in). API keys and settings stay in your browser's
`localStorage`, and model requests go straight from your browser to the
provider you configured.

```
npm install
npm run dev       # http://localhost:5173
npm run build     # static site in dist/
npm run preview   # serve the build
```

## Sign-in and sync (required)

Every chat belongs to a signed-in account; there is no account-free mode.
Connect a free Supabase project before deploying — see
**[SETUP-SYNC.md](SETUP-SYNC.md)**. It takes about 15 minutes. Without
`VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` the app only shows a notice
that sign-in is not available.

Design rule: **provider API keys never leave the device.** Only conversations
and presets sync, so a database leak cannot expose a key.

## What it does

**Branching conversations.** Sending a message appends to the current head.
Regenerating an answer, or editing one of your own messages, creates a *sibling*
instead of overwriting: nothing already written is destroyed. Siblings show as
`‹ 2/3 ›` in the message header, and switching is instant because every version
stays in the store.

Messages are a flat map (`Record<id, Message>`) with a `parentId` chain and one
`headId` per conversation. The visible thread is just the path from the root to
the head, so a branch switch is a pointer move.

**Prompt library.** Save reusable prompts as presets, with `{{variable}}`
placeholders filled in at use time. Presets can be created from scratch, saved
from any message you sent, edited, deleted, copy-pasted, and exported to JSON.
Usage is counted so the ones you actually use float to the top. Open with the
composer's ⊘ button, the sidebar, or `Ctrl/Cmd+Shift+P`.

**Providers.** Anthropic (`/v1/messages`), OpenAI, Ollama served locally, and any
OpenAI-compatible endpoint. Your key is stored per provider, never bundled, and
sent only to that provider.

**Sync.** Email/password and Google sign-in via Supabase, last-write-wins per
conversation, offline queue, and a `plan` column protected by a trigger so
nobody can grant themselves Pro. The sync pill in the top bar shows Local,
Sign in, Syncing, Synced or Offline.

**Also:** streaming with a caret, token + cost estimates per message and per
session, stop mid-stream (`Esc`), regenerate, markdown with tables and code
fences, file/image attachments, per-conversation system prompt, full-text search
over chats, pinning, Markdown export, and JSON backup/restore.

## Install as an app

The build ships a web manifest and a service worker, so on HTTPS you can "Add to
Home Screen" and it launches standalone and works offline (minus the actual model
calls). `vercel.json` sets the SPA rewrite, immutable asset caching, no-referrer,
and `nosniff`; deploy with `npx vercel --prod` or drop `dist/` on any static host.

## Layout

```
src/
  App.tsx                 turn orchestration, shortcuts, layout
  lib/
    store.ts              persistence + all mutations (the only writer)
    tree.ts               branch helpers, migration, prompt templating
    api.ts                SSE streaming for each provider
    providers.ts          model registry, context windows, pricing
    markdown.tsx          dependency-free renderer
  components/             Sidebar, MessageView, Composer, SettingsModal, PromptLibrary
test/                     jsdom smoke tests (branching, prompt library)
scripts/gen-icons.mjs     PNG icon rasteriser, no native deps
```

## Tests

```
node node_modules/vite/bin/vite.js build --ssr src/main.tsx --outDir .test-build
node test/branch.test.mjs
node test/presets.test.mjs
```

Both suites boot the real app in jsdom against a fake SSE stream, so they cover
the streaming path, the tree mutations, persistence, and the UI wiring.

## Contributing

MIT, PRs welcome — see **[CONTRIBUTING.md](CONTRIBUTING.md)** for setup, the store rule, and the two smoke suites to run before opening one.

## Notes

- Keys are in `localStorage`, which is readable by anything running on the same
  origin. Don't deploy this to a domain you share with other apps, and use a key
  you can revoke.
- Anthropic requires the `anthropic-dangerous-direct-browser-access` header for
  browser calls; it is set for you.
- Cost figures are estimates from a hard-coded price table, not billing truth.
