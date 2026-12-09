# Workouts

A personal daily rep tracker for whatever exercises you want to track. I built it to make logging sets fast, keep an honest streak with planned rest days, and visualize consistency over months.

It runs as a static web app with no build step and no third-party dependencies. Your data stays in plain JSON and JSONL files inside a private GitHub repo you own, with local IndexedDB storage for offline use.

## Screens

### Daily list and quick logging

Click any day cell to log a set in two clicks, type a custom amount, undo the last set, or right-click to mark a rest day. Each row shows a gradual strength ring and the last 7 days of totals.

![Main list with strength rings, 7-day rep grid, and quick-add popover](docs/screenshots/design/mockup-main.png)

### Exercise detail and progress charts

Open an exercise to see how consistency builds over time: strength percentage, monthly and yearly change, current and best streaks, total reps, a strength trend line, weekly totals against your target, a 26-week calendar heatmap, top streaks, and weekday frequency.

![Exercise detail screen showing overview metrics, strength chart, weekly history, calendar heatmap, best streaks, and weekday frequency](docs/screenshots/design/mockup-detail.png)

## How it tracks progress

- **Fast daily logging:** Adding a set takes two clicks from the main grid with quick-add buttons, custom amounts, one-click undo, and support for logging yesterday.
- **Honest streaks with rest days:** A day counts toward your streak when you hit your daily target. Scheduled or one-off rest days hold your streak without adding to it or breaking it.
- **Gradual strength score:** An exponential moving average with a 13-day half-life, capped at 100% per day. Missing a single day dents the score instead of erasing months of work.
- **Local-first sync:** Writes go to IndexedDB first and sync in the background as append-only per-device JSONL files in your private GitHub data repo. You can also use it locally in one browser without connecting GitHub, and export everything as CSV or JSON at any time.
- **Zero dependencies:** Plain HTML, CSS, and ES modules with hand-written SVG charts and a strict Content Security Policy.

## Research behind habit loops and visual tracking

Workouts is built around a few well-studied ideas from behavioral science on what helps people stick to daily goals:

- **Tracking progress improves follow-through:** In a meta-analysis of 138 experimental studies, [Harkin et al. (2016)](https://doi.org/10.1037/bul0000025) (*Psychological Bulletin*) found that monitoring goal progress significantly increases goal attainment, and the effect is stronger when progress is physically recorded or made visible.
- **One missed day does not ruin a habit:** [Lally et al. (2010)](https://doi.org/10.1002/ejsp.674) (*European Journal of Social Psychology*) tracked real-world habit formation and found that habits build through daily repetition (median 66 days) and that missing a single opportunity does not materially harm long-term habit formation. That is why Workouts uses a gradual strength score and supports rest days rather than resetting everything on one gap.
- **Context cues and repetition drive automaticity:** [Wood and Rünger (2016)](https://doi.org/10.1146/annurev-psych-122414-033417) (*Annual Review of Psychology*) review how repeating a behavior in a stable context turns conscious effort into a reliable routine.
- **Lower friction keeps the loop alive:** BJ Fogg's [Behavior Model](https://www.behaviormodel.org/) (*Tiny Habits*) shows that a behavior happens when motivation, ability, and a prompt align. Keeping set logging under 5 seconds reduces friction so the habit loop stays easy to complete between meetings.
- **Visual habit loops:** James Clear's [The Habit Loop](https://jamesclear.com/habit-loop) and [The Ultimate Habit Tracker Guide](https://jamesclear.com/habit-tracker) give practical overviews of how cues, responses, and immediate visual rewards reinforce daily consistency.

## Run locally

```bash
python3 -m http.server -d public 8000
```

Open http://localhost:8000 and choose "Try it without syncing", or connect a private data repo.

## Data repo setup

To sync across devices:

1. Create a private GitHub repo (for example `workout-data`).
2. Create a fine-grained personal access token with `Contents: Read and write` scoped to that repo only.
3. Enter the repo name, token, and a device name on the setup screen.

The token is stored only in your browser's IndexedDB and is never sent anywhere except `api.github.com`.

## Deploy on Render

`render.yaml` defines a static site that publishes `public/`, sets strict security headers, and builds a preview site for every pull request. In the Render dashboard, choose **New > Blueprint**, pick this repo, and apply.

## Project layout

```text
public/              the app, served as-is
  index.html         CSP meta tag, loads app.css and js/app.js
  app.css            styles, CSS custom properties, dark mode via prefers-color-scheme
  js/                util, model, db, github, sync, detail, app (plain ES modules)
tests/
  unit/              node --test unit tests for model.js and sync merge rules
  e2e_fake_github.py Playwright test with an in-memory fake GitHub API
docs/                mockups and screenshots
render.yaml          Render Blueprint (static site)
```

## Test

```bash
node --test 'tests/unit/*.test.mjs'
python3 tests/e2e_fake_github.py      # needs: pip install playwright && python -m playwright install chromium
```
