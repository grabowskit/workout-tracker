"""End-to-end check of the Workouts app with a fake GitHub API.

Serves the public/ folder locally, intercepts api.github.com with an
in-memory repo, and drives two browser contexts as two Macs.
"""
import base64, hashlib, json, re, subprocess, sys, time
from urllib.parse import urlparse, unquote
from playwright.sync_api import sync_playwright, expect

# Usage: python3 tests/e2e_fake_github.py [path/to/public]
import os
SITE = sys.argv[1] if len(sys.argv) > 1 else os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "public")
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "output"); os.makedirs(OUT, exist_ok=True)
srv = subprocess.Popen([sys.executable, "-m", "http.server", "8765", "-d", SITE], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
time.sleep(1)
URL = "http://localhost:8765/"

repo = {}  # path -> text
calls = []
errors = []

def sha(text):
    return hashlib.sha1(text.encode()).hexdigest()

def handle(route):
    req = route.request
    u = urlparse(req.url)
    path = u.path
    calls.append(f"{req.method} {path}")
    if req.headers.get("authorization") != "Bearer good-token":
        return route.fulfill(status=401, body=json.dumps({"message": "Bad credentials"}))
    def ok(data, status=200):
        route.fulfill(status=status, content_type="application/json", body=json.dumps(data))
    if path == "/repos/me/data" and req.method == "GET":
        return ok({"default_branch": "main"})
    if path.startswith("/repos/me/data/git/trees/"):
        if not repo:
            return ok({"message": "Git Repository is empty."}, 409)
        return ok({"tree": [{"path": p, "type": "blob", "sha": sha(t)} for p, t in repo.items()]})
    m = re.match(r"/repos/me/data/git/blobs/(\w+)", path)
    if m:
        for t in repo.values():
            if sha(t) == m.group(1):
                return ok({"content": base64.b64encode(t.encode()).decode()})
        return ok({"message": "Not Found"}, 404)
    m = re.match(r"/repos/me/data/contents/(.+)", path)
    if m:
        p = unquote(m.group(1))
        if req.method == "GET":
            if p not in repo:
                return ok({"message": "Not Found"}, 404)
            return ok({"sha": sha(repo[p]), "content": base64.b64encode(repo[p].encode()).decode()})
        if req.method == "PUT":
            body = json.loads(req.post_data)
            if p in repo and body.get("sha") != sha(repo[p]):
                return ok({"message": "does not match"}, 409 if body.get("sha") else 422)
            repo[p] = base64.b64decode(body["content"]).decode()
            return ok({"content": {"sha": sha(repo[p])}})
    return ok({"message": "unhandled " + path}, 500)

def wait_synced(page):
    expect(page.locator("#sync")).to_have_text("Synced", timeout=15000)

def check(cond, msg):
    print(("PASS " if cond else "FAIL ") + msg)
    if not cond:
        errors.append(msg)

with sync_playwright() as p:
    b = p.chromium.launch()
    def mac(name):
        ctx = b.new_context(viewport={"width": 1100, "height": 800})
        ctx.route("https://api.github.com/**", handle)
        page = ctx.new_page()
        page.on("console", lambda m: m.type in ("error", "warning") and print(f"  [{name} console] {m.text}"))
        page.on("pageerror", lambda e: errors.append(f"{name} pageerror {e}") or print(f"  [{name} pageerror] {e}"))
        page.goto(URL)
        return page

    # --- Mac A: setup with a bad token, then a good one ---
    a = mac("A")
    a.fill("#s-token", "wrong")
    a.fill("#s-repo", "me/data")
    a.fill("#s-device", "Mac Studio")
    a.click("button[type=submit]")
    a.wait_for_selector(".error:has-text('rejected')")
    check(True, "bad token shows a clear error")
    a.fill("#s-token", "good-token")
    a.click("button[type=submit]")
    a.wait_for_selector(".empty")
    check("prefs.json" in repo, "setup wrote prefs.json to the empty repo")

    # add an exercise
    a.click(".empty .primary")
    a.fill("#f-name", "Pushups")
    a.fill("#f-target", "100")
    a.fill("#f-quick", "10, 20, 25")
    a.click("dialog .swatch >> nth=6")
    a.click("dialog button[type=submit]")
    a.wait_for_selector(".row:not(.head)")
    check(a.locator(".row:not(.head) .name").inner_text().strip() == "Pushups", "exercise appears on the main list")
    check(a.locator(".dayhead").count() == 7, "7 day columns")

    # log sets on today
    today_cell = a.locator(".row:not(.head) .cell").first
    today_cell.click()
    a.wait_for_selector(".popover")
    a.click(".popover .quick button:has-text('+20')")
    a.click(".popover .quick button:has-text('+25')")
    expect(a.locator(".popover .pop-total b")).to_have_text("45")
    a.fill(".popover .custom input", "17")
    a.press(".popover .custom input", "Enter")
    expect(a.locator(".popover .pop-total b")).to_have_text("62")
    check(True, "popover total reaches 62 after +20, +25, 17")
    a.click(".popover button:has-text('Undo last set')")
    expect(a.locator(".popover .pop-total b")).to_have_text("45")
    check(True, "undo removes the 17")
    check(today_cell.locator(".v").inner_text() == "45", "cell shows 45")
    a.screenshot(path=OUT + "/a-popover.png")
    a.keyboard.press("Escape")
    check(a.locator(".popover").count() == 0, "Esc closes the popover")

    # yesterday: hit the target
    y = a.locator(".row:not(.head) .cell").nth(1)
    y.click()
    for _ in range(4):
        a.click(".popover .quick button:has-text('+25')")
    a.keyboard.press("Escape")
    expect(a.locator(".row:not(.head) .cell").nth(1)).to_have_class(re.compile("s-met"))
    check(True, "yesterday at 100 shows as met")

    # rest day via right-click on 2 days ago
    r = a.locator(".row:not(.head) .cell").nth(2)
    r.click(button="right")
    expect(a.locator(".row:not(.head) .cell .v").nth(2)).to_have_text("Rest")
    check(True, "right-click marks a rest day")

    wait_synced(a)
    files = sorted(repo)
    print("  repo files:", files)
    entries_file = [f for f in files if f.startswith("entries/")]
    check(len(entries_file) >= 1 and all(f.endswith("/mac-studio.jsonl") for f in entries_file), "sets pushed to mac-studio.jsonl")
    lines = [json.loads(l) for f in entries_file for l in repo[f].splitlines() if l]
    check(sum(1 for l in lines if l.get("op") == "del") == 1, "undo pushed as a del line")
    check("skips.json" in repo and "rest" in repo["skips.json"], "rest day pushed to skips.json")
    check(json.loads(repo["prefs.json"])["exercises"][0]["name"] == "Pushups", "exercise pushed to prefs.json")

    # --- Mac B: same repo, different device ---
    bpage = mac("B")
    bpage.fill("#s-token", "good-token")
    bpage.fill("#s-repo", "me/data")
    bpage.fill("#s-device", "MacBook Air")
    bpage.click("button[type=submit]")
    bpage.wait_for_selector(".row:not(.head)")
    wait_synced(bpage)
    expect(bpage.locator(".row:not(.head) .cell .v").first).to_have_text("45", timeout=10000)
    check(True, "Mac B sees today's 45 from Mac A")
    bcells = bpage.locator(".row:not(.head) .cell")
    check(bcells.nth(2).locator(".v").inner_text() == "Rest", "Mac B sees the rest day")

    # both log at once
    bcells.nth(0).click()
    bpage.click(".popover .quick button:has-text('+10')")
    bpage.keyboard.press("Escape")
    a.locator(".row:not(.head) .cell").first.click()
    a.click(".popover .quick button:has-text('+10')")
    a.keyboard.press("Escape")
    wait_synced(a)
    wait_synced(bpage)
    # force both to pull
    a.reload(); bpage.reload()
    wait_synced(a)
    wait_synced(bpage)
    expect(a.locator(".row:not(.head) .cell .v").first).to_have_text("65", timeout=10000)
    expect(bpage.locator(".row:not(.head) .cell .v").first).to_have_text("65", timeout=10000)
    va = a.locator(".row:not(.head) .cell .v").first.inner_text()
    vb = bpage.locator(".row:not(.head) .cell .v").first.inner_text()
    check(va == "65" and vb == "65", f"both Macs converge on 65 (A={va}, B={vb})")
    print("  repo files:", sorted(repo))

    # reload keeps data (IndexedDB)
    a.reload()
    a.wait_for_selector(".row:not(.head)")
    check(a.locator(".row:not(.head) .cell .v").first.inner_text() == "65", "reload keeps data")

    # offline: log while API is down, then recover
    a.context.unroute("https://api.github.com/**")
    a.context.route("https://api.github.com/**", lambda route: route.abort())
    a.locator(".row:not(.head) .cell").first.click()
    a.click(".popover .quick button:has-text('+10')")
    a.keyboard.press("Escape")
    expect(a.locator("#sync")).to_have_text(re.compile("^Offline"), timeout=15000)
    check(True, "offline state shows: " + a.locator("#sync").inner_text())
    a.context.unroute("https://api.github.com/**")
    a.context.route("https://api.github.com/**", handle)
    a.reload()
    wait_synced(a)
    bpage.reload()
    wait_synced(bpage)
    expect(bpage.locator(".row:not(.head) .cell .v").first).to_have_text("75", timeout=10000)
    check(True, "queued set syncs after reconnect")

    a.screenshot(path=OUT + "/a-main.png")

    # exercise detail screen (P0-6)
    a.locator(".row:not(.head) .name").click()
    expect(a.locator(".detail-head h1")).to_have_text("Pushups")
    check("#/ex/" in a.url, "clicking exercise name opens #/ex/<id> detail screen")
    for card in ("overview", "strength", "history", "calendar", "streaks", "frequency"):
        expect(a.locator(f"[data-card='{card}']")).to_be_visible()
    expect(a.locator("[data-card='overview'] .stat")).to_have_count(6)
    expect(a.locator("[data-card='overview'] .stat-val").nth(5)).to_have_text("175")
    expect(a.locator("[data-card='strength'] svg.chart")).to_be_visible()
    expect(a.locator("[data-card='history'] svg.chart .goal-line")).to_have_count(1)
    check(a.locator("[data-card='history'] svg.chart .bar-rect").count() >= 1, "history card draws weekly bars")
    check(a.locator("[data-card='calendar'] svg .cal-cell.c-met").count() >= 1, "calendar heatmap shows met day")
    check(a.locator("[data-card='calendar'] svg .cal-cell.c-rest").count() >= 1, "calendar heatmap shows rest day")
    expect(a.locator("[data-card='streaks'] .streak-bar").first).to_have_text("1")
    expect(a.locator("[data-card='frequency'] svg .freq-dot")).to_have_count(42)
    check(a.locator("[data-card='frequency'] svg .freq-dot.is-hit").count() >= 1, "frequency card highlights met weekday")
    check(True, "all 6 detail cards render")
    a.screenshot(path=OUT + "/a-detail.png", full_page=True)

    # pencil opens the edit dialog and updates the detail header
    a.click("button[aria-label='Edit exercise']")
    expect(a.locator("dialog.dialog")).to_be_visible()
    expect(a.locator("#f-name")).to_have_value("Pushups")
    a.locator("dialog .checks input[value='3']").check()
    a.click("dialog button[type=submit]")
    expect(a.locator("dialog.dialog")).to_have_count(0)
    expect(a.locator(".detail-sub")).to_contain_text("Rest days on Wednesday.")
    check(True, "pencil opens edit dialog and updates detail screen")

    # back button returns to main list
    a.click("button[aria-label='Back to all workouts']")
    expect(a.locator(".sheet")).to_be_visible()
    check(True, "back button returns to main list")

    # phone width
    ph = b.new_context(viewport={"width": 390, "height": 844})
    ph.route("https://api.github.com/**", handle)
    pp = ph.new_page()
    pp.goto(URL)
    pp.click("button:has-text('Try it without syncing')")
    pp.wait_for_selector(".empty")
    pp.screenshot(path=OUT + "/phone-empty.png")
    check(True, "local-only mode starts")

    b.close()

srv.terminate()
print("\nAPI calls:", len(calls))
print("FAILURES:" if errors else "ALL PASSED", errors)
