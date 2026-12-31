# Boom Blocks (Ad-Free PWA)

A clean, distraction-free, endless block puzzle game built as an offline-first Progressive Web App for the Pixel 10 Pro. Zero ads, zero trackers, zero external asset dependencies.

## Features

- **Main Menu & Two Modes**: Switch anytime between **Boom Blocks** (blue, red & black splash) and **🦄 Aya's Unicorns** (dreamy pastel-rainbow unicorn mode with separate saved run/high score). Includes a bold cursive title, best score, theme preview/picker, **Continue / New Game** (or **Play**), and quick Sound & Haptics toggles.
- **Aya's Unicorns Mode**: 6 shuffled unicorn themes (**Cotton Candy Unicorns**, **Cloud Castle**, **All-Pink Unicorn Pearl**, **Rainbow Meadow**, **Starlight Pony**, **All-Gold Alicorn**) — placing blocks reveals a custom underlying unicorn illustration cell-by-cell that changes with every theme (precached for offline play). Also features kawaii unicorn faces with golden spiral horns, rainbow stripes, stardust glitter, alicorn wings, twinkling drag sparkle trails, star/heart rainbow confetti, unicorn callouts, and fairy-harp chime overtones.
- **Lighter Outside Grid & 20 Randomized Themes Across 17 Block Styles**: Rotates every **6 lines cleared** in a shuffled non-repeating deck (every theme plays once before reshuffling, with no back-to-back repeat across reshuffles) across 13 multi-color and 7 all-one-color themes — including **Lego Bricks**, **Ceramic Studio**, **Terrazzo Pop**, **Woodshop**, **Candy Gummies**, **Glacier Ice**, **Origami Fold**, **Moroccan Mosaic**, **All-Carrara Marble**, **Neon Arcade**, **Patchwork Quilt**, **Honeycomb Hive**, **All-Chocolate Bar**, **Jewel Box**, **Blueprint Studio**, **Retro Arcade**, and more. Tap the theme pill on the Main Menu anytime to browse or pick a starting theme.
- **No 1-Block Pieces + 3-Block Diagonals**: All dealt trays contain shapes with at least 2 blocks, including both 2-block and 3-block diagonal pieces.
- **Combo-Preserving Smart Dealing & Difficulty Scaling**: Tray generation tries to guarantee a valid 3-block placement sequence that clears at least one line (so you can keep stacking combos, even after an All-Clear), while smoothly shifting weights toward larger and trickier shapes as your score climbs toward 10,000+.
- **Prominent, High-Reward Combos**: Centered glowing combo banner that tracks your current group of 3 blocks (clear at least one line per group of 3 blocks to keep stacking), boosted combo points (`base × combo × 2 + (combo − 1) × 25 × lines` for `combo >= 2`), big combo callouts, board glow pulses, and extra particle punch.
- **Pixel-Tuned Touch Controls**: Generous tray hitboxes, upward thumb-lift offset on touch, magnetic placement snapping, live line-clear preview glow, edge-safe side margins, synthesized Web Audio chimes, and Pixel haptics.
- **Auto-Save & Offline Play**: Game progress, high score, and preferences persist in `localStorage`; Service Worker uses network-first with cache fallback so updates roll out cleanly while staying 100% playable offline.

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

## Install on Pixel 10 Pro

Open https://adammosman.github.io/block-blast/ in **Chrome** on your Pixel 10 Pro, tap **⋮** → **Add to Home screen** → **Install**, and launch **Boom Blocks** from your home screen.
