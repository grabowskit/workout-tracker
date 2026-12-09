# Workouts

Instructions for any coding agent working in this repo (Antigravity, Claude Code, and others).

Tom's personal daily rep tracker. A static web app in `public/`, hosted as a Render static site (`render.yaml`), syncing across devices through a private GitHub data repo.

Read first: `docs/screenshots/design/` (approved mockups; match them).

## Rules (don't break these)

1. No build step, no dependencies, no third-party code. Plain ES modules served as-is from `public/`.
2. Strict CSP (meta tag in `public/index.html` and headers in `render.yaml`; keep them in sync). Build DOM with `h()` / `svg()` from `util.js`. Never use `innerHTML` with data, never set a `style` attribute. Use the `vars` prop for dynamic colors and sizes.
3. Append-only data: sets and deletes are lines in `entries/YYYY-MM/<device>.jsonl`. Never rewrite another device's file. Ask before changing data formats or sync logic.
4. Totals, status, streaks and scores are derived in `model.js` as pure functions with unit tests, never stored.
5. Charts are hand-written SVG.
6. Real buttons with aria-labels, 44 px touch targets, visible focus.

Decided: rest days hold a streak but don't add to it. System fonts only. Not building: native app, widgets, Apple Health sync, plans, timers, weights, sharing.

## Test

Run both before calling any task done:

- `node --test 'tests/unit/*.test.mjs'`
- `python3 tests/e2e_fake_github.py` (needs `pip install playwright` and `python -m playwright install chromium`). Extend it for each new screen. The CSP blocks string eval, so use `expect(...)` assertions, not `wait_for_function` or string `evaluate`.

## Working with Tom

- Work on a branch and open a pull request for each task. Render builds a preview site for every PR.
- Don't edit `render.yaml` without saying why in the PR.
- Ask rather than guess when requirements are ambiguous.
- User-facing copy and docs: plain, direct language, no em dashes.
