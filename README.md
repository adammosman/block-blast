# Block Blast (Ad-Free PWA)

A clean, distraction-free, Classic Endless Block Blast puzzle game built as an offline-first Progressive Web App for the Pixel 10 Pro. Zero ads, zero trackers, zero external asset dependencies.

## Features

- **Classic Endless 8×8 gameplay** with simultaneous row/column clears, combo streaks (3-move grace period), All-Clear bonus (`+300`), and smart solvable 3-piece tray dealing.
- **Pixel-tuned touch controls**: generous tray hitboxes, upward thumb-lift offset on touch, magnetic placement snapping, live line-clear preview highlighting, and edge-safe side margins so Android back-gestures don't interrupt drags.
- **Synthesized sound & haptics**: Web Audio API chimes scaling with combo streaks + Pixel-crisp `navigator.vibrate()` patterns, both toggleable independently.
- **Auto-save & offline play**: current game, best score, and sound/haptics preferences persist in `localStorage`; Service Worker caches the entire app for offline play.

## Run Locally

```bash
cd /Users/aosman/GitWork/block-blast
python3 -m http.server 8080
```

Open `http://localhost:8080` in your browser.

## Run Tests

```bash
node --test /Users/aosman/GitWork/block-blast/tests/engine.test.mjs
```

## Regenerate App Icons

```bash
python3 /Users/aosman/GitWork/block-blast/scripts/generate_icons.py
```

## Install on Pixel 10 Pro (Full-Screen Offline PWA)

Android Chrome requires **HTTPS** to register the Service Worker for full offline caching and standalone WebAPK home-screen installation (plain LAN `http://192.168.x.x:8080` works for quick previewing, though without full offline install).

The easiest free HTTPS host is **GitHub Pages**:

1. Push this folder to a GitHub repository.
2. Enable **Settings → Pages → Deploy from branch (`main`, `/ (root)`)**.
3. Open the `https://<username>.github.io/<repo>/` URL in **Chrome** on your Pixel 10 Pro.
4. Tap the three-dot menu (**⋮**) → **Add to Home screen** → **Install** (or tap the **Install app** prompt).
5. Launch **Block Blast** from your home screen — it runs full-screen, offline, and ad-free.
