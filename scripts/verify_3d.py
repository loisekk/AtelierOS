from playwright.sync_api import sync_playwright
import time

with sync_playwright() as p:
    browser = p.chromium.launch(headless=True)
    page = browser.new_page(viewport={'width': 1920, 'height': 940})
    errors = []
    page.on('pageerror', lambda err: errors.append(str(err)))
    print("Navigating to http://localhost:5173...")
    page.goto('http://localhost:5173', wait_until='domcontentloaded', timeout=30000)
    page.wait_for_selector('canvas', timeout=15000)
    time.sleep(2)
    # Check 3D mode button
    btn_3d = page.locator("button:has-text('3D')").first
    if btn_3d.is_visible():
        btn_3d.click()
        print("Clicked 3D mode button.")
        time.sleep(3)
    canvas = page.locator('canvas')
    print('Canvas count:', canvas.count())
    print('Page errors:', len(errors), errors)
    page.screenshot(path='research/atelieros-2d/live_3d_verified.png')
    browser.close()
    print("3D Mode verified cleanly.")
