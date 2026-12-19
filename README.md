# Warpath

Companion site and online virtual tabletop for **Warpath**, an unofficial Pathfinder 2e narrative skirmish wargame. Live at [warpathplaytest.com](https://www.warpathplaytest.com/).

This repo holds two deployables:

| Part | Folder | Hosted on | Deploys |
|---|---|---|---|
| Static site (companion pages + VTT pages) | `site/` | Vercel (Root Directory = `site`) | automatically on `git push` |
| Backend (Auth, Firestore, Functions, Storage) | repo root | Firebase project `warpath-vtt-playtest` | `npm run deploy` |

The VTT pages are plain static files that talk to Firebase from the browser, so Vercel only serves files. All trusted game logic runs in Cloud Functions.

## Site routes

Companion pages: `/`, `/rules/`, `/build/`, `/play/`, `/scenarios/`, `/coop/`, `/gallery/`, `/tools/`, `/about/`.

Online play: `/online/` (entry page), `/account/`, `/armies/`, `/armies/new/`, `/lobby/`, `/vtt/?game=…`, `/warleaders/`.

Scenario maps live once in `site/gallery/scenarios/` and are shared by the gallery, scenario modals and the VTT battlefield. Old `/maps/...` URLs redirect there (see `site/vercel.json` and `firebase.json`).

## Layout

- `site/` — everything that is served
  - `index.html`, `styles.css`, `nav.js` and the companion page folders
  - `online/`, `account/`, `armies/`, `lobby/`, `vtt/`, `warleaders/` — VTT pages
  - `css/app.css` etc. — VTT styles; `js/` — shared and VTT scripts
  - `data/` — shared scenario, skill action and injury tables
  - `js/firebase-config.js` — public Firebase web config (not a secret)
  - `vercel.json` — trailing slashes, `/maps` redirects, cache headers
- `functions/` — Cloud Functions (phases, armies, recovery)
- `fixtures/` — rules data used by Functions (synced into `functions/fixtures` on deploy)
- `firestore.rules`, `storage.rules`, `firestore.indexes.json`, `firebase.json`
- `test/` — domain and emulator acceptance tests
- `docs/` — implementation notes and open rules decisions; `WARPATH_PRD.md` — product spec

## Local preview

Static only (companion pages; VTT pages use the production Firebase project):

```bash
npm run serve:site   # http://localhost:8080
```

Full local stack against the emulator (`demo-warpath`, needs Node 22+ and JDK 21):

```bash
npm install
npm install --prefix functions
npm run emulators    # site at http://127.0.0.1:5050, emulator UI at :4000
```

Append `?emulator` to a localhost URL to force the emulator when a production config is present.

## Test

```bash
npm run test:domain  # fast unit tests
npm test             # unit tests + emulator acceptance tests
```

## Deploy

- **Site:** push to `main`. Vercel builds nothing and serves `site/` as-is. Bump the `?v=` query on a changed script or stylesheet if a browser cache seems stale.
- **Backend:** `npx firebase login` once, then `npm run deploy` (rules, indexes, storage, functions).
- **Firebase Auth → Authorized domains** must include `warpathplaytest.com` and `www.warpathplaytest.com` for sign-in to work on the live site.

`npm run deploy:firebase-hosting` still publishes `site/` to `warpath-vtt-playtest.web.app` as a fallback host.
