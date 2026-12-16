"""Capture synthetic records on an empty local preview with Python Playwright and FFmpeg.

Only run against scripts/local-preview.mts. This creates a sample result and
deviation on its in-memory store. It never resets existing records.
"""
import os
from pathlib import Path
import subprocess
import tempfile
from playwright.sync_api import sync_playwright

dest = Path("docs/readme")
dest.mkdir(parents=True, exist_ok=True)
base = "http://127.0.0.1:" + str(int(os.getenv("ASFOUND_PORT", "5397")))
size = {"width": 1440, "height": 900}

with sync_playwright() as pw, tempfile.TemporaryDirectory() as tmp:
    browser = pw.chromium.launch()
    ctx = browser.new_context(viewport=size, record_video_dir=tmp, record_video_size=size)
    page = ctx.new_page()
    page.set_default_timeout(12000)
    page.goto(base, wait_until="networkidle")
    panel = page.locator(".af-case")
    panel.wait_for()
    page.evaluate("document.fonts.ready")
    crop = panel.bounding_box()
    page.wait_for_timeout(2100)
    page.get_by_role("button", name="+2.2 °C").click()
    page.locator(".af-reading-total b", has_text="11").wait_for()
    page.wait_for_timeout(1900)
    page.locator(".af-rack button").nth(2).click()
    page.wait_for_timeout(2900)
    page.locator(".af-rack button").nth(2).click()
    page.get_by_role("button", name="+1.4 °C").click()
    page.wait_for_timeout(1350)
    video = page.video
    ctx.close()
    x, y, w, h = (int(crop[v]) for v in ("x", "y", "width", "height"))
    subprocess.run([
        "ffmpeg", "-loglevel", "error", "-y", "-sseof", "-7.8", "-i", str(video.path()),
        "-vf", f"fps=12,crop={w+12}:{h+12}:{x-6}:{y-6},scale=900:-2:flags=lanczos",
        "-loop", "0", "-c:v", "libwebp_anim", "-quality", "90",
        "-compression_level", "5", str(dest / "readings.webp")
    ], check=True)

    page = browser.new_page(viewport=size)
    page.set_default_timeout(12000)
    page.goto(base, wait_until="networkidle")
    page.get_by_role("button", name="Review sample runs").click()
    page.locator(".bt-cert").wait_for()
    page.get_by_text("9", exact=True).first.wait_for()
    page.wait_for_timeout(600)
    page.screenshot(path=dest / "oven.png")
    page.get_by_role("button", name="Save result").click()
    page.get_by_role("button", name="Review deviation").click()
    page.get_by_role("button", name="Open deviation and request").click()
    page.locator(".bt-dv-owner .bt-key").first.wait_for()
    page.locator("#run-R01 .af-decide").click()
    page.mouse.move(0, 0)
    page.wait_for_timeout(800)
    page.screenshot(path=dest / "decision.png")
    page.goto(base + "/impact/new?instrument=W-010&lab=sample", wait_until="networkidle")
    page.locator(".af-branch").first.wait_for()
    page.wait_for_timeout(550)
    page.locator(".bt-impact-route").screenshot(path=dest / "chain.png")
    browser.close()
