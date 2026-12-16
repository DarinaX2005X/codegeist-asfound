"""Run from the repo root after npm run dev on an empty local preview.
Optional tools: Playwright for Python with Chromium, ffmpeg with libwebp_anim.
Only connects to the local in-memory store. Never resets any existing data.
"""
from pathlib import Path
import os
import subprocess
import tempfile
from playwright.sync_api import sync_playwright

dest=Path('docs/readme')
dest.mkdir(parents=True,exist_ok=True)
base='http://127.0.0.1:'+str(int(os.getenv('ASFOUND_PORT','5397')))
with sync_playwright() as pw, tempfile.TemporaryDirectory() as tmp:
    browser=pw.chromium.launch()
    ctx=browser.new_context(viewport={'width':1440,'height':900}, record_video_dir=tmp,
                            record_video_size={'width':1440,'height':900})
    page=ctx.new_page()
    page.set_default_timeout(12000)
    page.goto(base,wait_until='networkidle')
    page.get_by_role('button',name='Try the sample certificate').click()
    fields=page.locator('.af-reading-point input')
    fields.nth(1).wait_for()
    page.wait_for_timeout(900)
    page.screenshot(path=dest/'oven.png')
    page.wait_for_timeout(1550)
    fields.nth(1).fill('2.2')
    page.get_by_text('11',exact=True).first.wait_for()
    page.wait_for_timeout(2350)
    fields.nth(1).fill('1.4')
    fields.nth(2).fill('1.2')
    page.get_by_text('20',exact=True).first.wait_for()
    page.wait_for_timeout(2600)
    fields.nth(2).fill('+0.4')
    fields.nth(1).fill('+1.4')
    page.locator('.af-finding h1').click()
    page.wait_for_timeout(1800)
    video=page.video
    ctx.close()
    # Retain the settled readings and cut the initial loading frames.
    subprocess.run(['ffmpeg','-loglevel','error','-y','-sseof','-8.4','-i',str(video.path()),
        '-vf','fps=12,crop=1224:646:200:4,scale=820:-2:flags=lanczos','-loop','0',
        '-c:v','libwebp_anim','-quality','85','-compression_level','6',str(dest/'readings.webp')],check=True)
    page=browser.new_page(viewport={'width':1440,'height':900})
    page.goto(base+'/impact/new?instrument=W-010&lab=sample',wait_until='networkidle')
    page.locator('.bt-chainstage').wait_for()
    page.wait_for_timeout(900)
    page.locator('.bt-chainstage').screenshot(path=dest/'chain.png')
    browser.close()
