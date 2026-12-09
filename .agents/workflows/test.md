---
description: Run the unit tests and the end-to-end test for Workouts
---

1. Run the unit tests: `node --test 'tests/unit/*.test.mjs'`. All must pass.
2. Check Playwright is available: `python3 -c "import playwright"`. If it fails, install it with `pip install playwright` and `python3 -m playwright install chromium`.
3. Run the end-to-end test: `python3 tests/e2e_fake_github.py`. The last line must say `ALL PASSED []`. A single `net::ERR_FAILED` console line during the offline step is expected.
4. Report the pass counts. If anything fails, show the failing lines and fix the cause before going on.
