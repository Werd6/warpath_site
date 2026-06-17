# Warpath Companion Site

Static HTML/CSS/JS companion site for the tabletop game **Warpath**.

## What’s included

- **Rules** (`/rules/`)
- **Build Squad** (`/build/`)
- **Play Game** tools (`/play/`)
- **PVP Scenarios** library + modal details (`/scenarios/`)
- **Co-op Campaigns** (Campaign 1: *The Orcs*) (`/coop/`)
- **Gallery** (maps + art) (`/gallery/`)
- **Paper standee generator** (`/tools/`)

## Run locally

From the project root:

```bash
python3 -m http.server 8080
```

Then open:

- `http://localhost:8080/`

## Repository layout

- `index.html` – landing page
- `styles.css` – site styles
- `nav.js` – shared navigation
- `data/` – scenario/campaign data
- `js/` – shared page scripts
- `gallery/` – gallery page + image assets
- `assets/` – brand + PDFs
- `coop/`, `scenarios/`, `rules/`, `build/`, `play/`, `tools/`, `about/` – page folders

## GitHub Pages (important)

This site uses **root-absolute** URLs (for example, `/styles.css`, `/play/`, etc.).

- Works as-is on `http://localhost:8080/`
- Works best when hosted at the **domain root**
- If you host as a **project** on GitHub Pages (for example `https://<user>.github.io/warpath_site/`),
  you may need to update paths (or add a base-path strategy) if anything 404s.

## Enemy import for Pathfinder Dashboard

For the Orc campaign, the import JSON lives at:

- `coop/orcs/enemies.txt`

The campaign page includes a button that copies this file to your clipboard for pasting into
Pathfinder Dashboard.
