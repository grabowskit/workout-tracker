"""Render Main.dc.html and Detail.dc.html to PNG. Run from anywhere: python3 render_mockups.py"""
import os, subprocess, sys, time
HERE = os.path.dirname(os.path.abspath(__file__))
from playwright.sync_api import sync_playwright
srv = subprocess.Popen([sys.executable, "-m", "http.server", "8766", "-d", HERE], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
time.sleep(1)
with sync_playwright() as p:
    b = p.chromium.launch()
    pg = b.new_page(viewport={"width": 1280, "height": 800})
    for name in ["Main", "Detail"]:
        pg.goto(f"http://localhost:8766/{name}.dc.html")
        pg.wait_for_selector("body[data-ready='1']")
        pg.wait_for_timeout(800)
        pg.screenshot(path=os.path.join(HERE, f"mockup-{name.lower()}.png"), full_page=True)
    b.close()
srv.terminate()
