# CALI 6W — Calisthenics Strength Tracker (PWA)

Mobile-first, offline-ready 6-week calisthenics strength tracker built for Android Chrome & GitHub Pages (zero build tools, zero external dependencies).

## Deploy to GitHub Pages (2 minutes)

1. Create a new public repository on GitHub (e.g. `cali-6w`).
2. Upload all files from this folder directly to the repository root:
   - `index.html`
   - `styles.css`
   - `program.js`
   - `app.js`
   - `manifest.webmanifest`
   - `sw.js`
   - `icon.svg`, `icon-192.png`, `icon-512.png`
3. Open **Settings → Pages → Build and deployment → Source: Deploy from a branch**, pick `main` / `/ (root)` and click **Save**.
4. Open your `https://<username>.github.io/<repo>/` URL in **Android Chrome**.
5. Tap **Install** in the app header (or Chrome menu `⋮ → Add to Home screen` / `Install app`) to launch fullscreen offline.

## Key Features

- **6-Week Cycle Control:** Calibration (W1), Build (W2–4), Auto-Deload (W5 — automatically halves target sets to 2 working sets), Test Week (W6).
- **One-Handed Set Logger:** Large steppers (`−/+`), leverage presets + custom field, `Same / L-R` toggle for unilateral movements, RIR `0–3+` selector, and previous workout comparison with double-progression cues.
- **Built-In Isometric Stopwatch:** `3s` prep countdown with audio ticks & vibration + auto-fills hold seconds right into the active set.
- **Timestamp-Safe Rest Timer:** Auto-starts after logging a set, won't drift when Android locks the screen, `2:00 / 3:00 / 4:00` presets, `−15s / +30s`, sound & vibration alerts, plus Screen Wake Lock.
- **Progress, Calendar & PR Benchmarks:** 6-week matrix, SVG strength curves with leverage-change markers, and preloaded `2026-12-08` pull-up baseline.
- **1-Tap AI Export & JSON Backup:** Copy or download `.md` reports for Last Session, Selected Week, or Full Cycle + `.json` local backup/restore.
