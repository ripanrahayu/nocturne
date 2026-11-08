# Push this to your own GitHub repo

The local repo is ready (one commit, `main` branch, 35 files, no secrets).
Pick whichever path fits.

## Option A — GitHub token already in the app (fastest)

The Rynex app sets `$GITHUB_TOKEN` when you connect GitHub in Settings.
If it is set, this creates the repo and pushes in one go:

```sh
cd ~/workspace/nocturne
curl -s -H "Authorization: Bearer $GITHUB_TOKEN" \
     -H "Accept: application/vnd.github+json" \
     https://api.github.com/user/repos \
     -d '{"name":"nocturne","description":"Local-first chat client with branching conversations","private":true}' \
     | grep -o '"full_name": *"[^"]*"' | head -1

git remote add origin "https://x-access-token:$GITHUB_TOKEN@github.com/<your-user>/nocturne.git"
git push -u origin main
```

Replace `<your-user>` with your GitHub username (the first command prints it).

## Option B — GitHub CLI

```sh
gh repo create nocturne --private --source=. --push
```

## Option C — no token, existing empty repo

Create the repo on github.com, then:

```sh
cd ~/workspace/nocturne
git remote add origin git@github.com:<your-user>/nocturne.git   # or the https URL
git push -u origin main
```

With https you will be asked for a username and a Personal Access Token
(classic, scope `repo`) as the password. GitHub stopped accepting account
passwords. Create one at github.com/settings/tokens.

## Then deploy

```sh
npx vercel --prod
```

Or connect the repo on vercel.com — `vercel.json` already sets the build
command, output dir and headers.

## Keep this out of the repo

`.env` and `.env.*` are gitignored; only `.env.example` is tracked and it has
no values. The app never bundles a key — visitors type their own into Settings
and it stays in their browser.
