import os
import time
from playwright.sync_api import sync_playwright
from PIL import Image, ImageChops
import numpy as np

BASE_OA = r"C:\Users\yashb\Desktop\open-agents"
BASE_A2D = r"C:\Users\yashb\Desktop\AtelierOS 2d"
OUT_OA = os.path.join(BASE_OA, "research", "atelieros-2d")
OUT_A2D = os.path.join(BASE_A2D, "research", "atelieros-2d")

os.makedirs(OUT_OA, exist_ok=True)
os.makedirs(OUT_A2D, exist_ok=True)

with sync_playwright() as p:
    browser = p.chromium.launch(headless=True)
    context = browser.new_context(viewport={"width": 1920, "height": 940})
    page = context.new_page()
    
    print("Navigating to http://localhost:5173...")
    page.goto("http://localhost:5173", wait_until="networkidle")
    time.sleep(2)
    
    # Ensure 2D mode is selected (look for button with text "2D")
    try:
        btn_2d = page.locator("button:has-text('2D')").first
        if btn_2d.is_visible():
            btn_2d.click()
            print("Clicked 2D mode button.")
            time.sleep(4)
    except Exception as e:
        print(f"Note clicking 2D button: {e}")
        
    time.sleep(4) # allow phaser to bake static plan and place furniture
    
    screen_path_oa = os.path.join(OUT_OA, "live_2d_rendered.png")
    screen_path_a2d = os.path.join(OUT_A2D, "live_2d_rendered.png")
    page.screenshot(path=screen_path_oa)
    page.screenshot(path=screen_path_a2d)
    print(f"Captured live browser screenshot to {screen_path_oa}")
    
    browser.close()

# Now analyze the screenshot and crop central canvas
img = Image.open(screen_path_oa).convert("RGB")
w, h = img.size
print(f"Screenshot size: {w}x{h}")

# The central viewport is roughly between x=270 and x=1580, y=70 and y=870
# Let's crop the central canvas area
canvas_crop = img.crop((280, 70, 1580, 880))
canvas_p_oa = os.path.join(OUT_OA, "live_central_viewport.png")
canvas_p_a2d = os.path.join(OUT_A2D, "live_central_viewport.png")
canvas_crop.save(canvas_p_oa)
canvas_crop.save(canvas_p_a2d)
print(f"Saved central viewport crop to {canvas_p_oa}")

# Load reference central viewport for automated comparison
ref_p = os.path.join(OUT_OA, "reference_central_viewport.png")
if os.path.exists(ref_p):
    ref_img = Image.open(ref_p).convert("RGB")
    print(f"Reference viewport size: {ref_img.size}")
    
    # Resize live canvas crop to match reference size for differential comparison
    live_resized = canvas_crop.resize(ref_img.size, Image.LANCZOS)
    
    # Generate difference heatmap
    diff = ImageChops.difference(ref_img, live_resized)
    diff_p = os.path.join(OUT_OA, "comparison_difference_heatmap.png")
    diff.save(diff_p)
    
    # Compute error metrics
    ref_arr = np.array(ref_img, dtype=float)
    live_arr = np.array(live_resized, dtype=float)
    mse = np.mean((ref_arr - live_arr) ** 2)
    mae = np.mean(np.abs(ref_arr - live_arr))
    similarity = max(0.0, 100.0 - (mae / 2.55))
    print(f"Automated comparison: MAE={mae:.2f}, MSE={mse:.2f}, Visual Similarity Score={similarity:.1f}%")

    # Generate side-by-side verification image
    sbs_w = ref_img.width * 2 + 20
    sbs_h = ref_img.height + 60
    sbs = Image.new("RGB", (sbs_w, sbs_h), (32, 31, 43))
    sbs.paste(ref_img, (0, 50))
    sbs.paste(live_resized, (ref_img.width + 20, 50))
    sbs_p = os.path.join(OUT_OA, "side_by_side_verification.png")
    sbs.save(sbs_p)
    print(f"Saved side-by-side comparison to {sbs_p}")
