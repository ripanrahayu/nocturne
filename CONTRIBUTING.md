# Contributing

Nocturne is MIT licensed and open to outside contributions.

## Setup

```
npm install
npm run dev          # http://localhost:5173
```

Sign-in needs a free Supabase project — see [SETUP-SYNC.md](SETUP-SYNC.md). The app boots without one; sync and auth stay disabled.

## Before opening a PR

- Keep provider keys out of the bundle. Anything that holds a key belongs in `localStorage`, never in `VITE_*`.
- `src/lib/store.ts` is the only writer. Mutations go through it, never straight into React state.
- Run both smoke suites and keep them green:

```
node node_modules/vite/bin/vite.js build --ssr src/main.tsx --outDir .test-build
node test/branch.test.mjs
node test/presets.test.mjs
```

## Good first issues

- New provider adapters behind `src/lib/api.ts` (must stream).
- Markdown renderer edge cases in `src/lib/markdown.tsx`.
- Accessibility and keyboard navigation in `src/components/`.

## Reporting bugs

Include the provider, the model, and the exact steps. Redact keys. A failing branch or preset is easier to fix as a `test/` case than as a description.

## License

By contributing you agree your work ships under the MIT license in [LICENSE](LICENSE).
