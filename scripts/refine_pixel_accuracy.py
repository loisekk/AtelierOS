"""
Refine furniture pixel assets and plaque positioning for 100% visual fidelity to Reference A.
"""

import os
from PIL import Image, ImageDraw

BASE_OA = r"C:\Users\yashb\Desktop\open-agents"
FURN_DIR = os.path.join(BASE_OA, "client", "atelier-planner", "public", "assets", "pixel-world", "furniture")

# 1. Executive Boardroom Conference Table (64x32)
# Matching Reference A (ref_meeting_room.png)
p_conf = os.path.join(FURN_DIR, "limezu_conference_table_long.png")
im_conf = Image.new("RGBA", (64, 32), (0, 0, 0, 0))
d_conf = ImageDraw.Draw(im_conf)
# Table shadow
d_conf.rectangle([(4, 6), (62, 30)], fill=(20, 16, 12, 120))
# Walnut wood top
d_conf.rectangle([(2, 2), (60, 26)], fill=(120, 74, 42, 255), outline=(78, 44, 24, 255), width=1)
# Inner lighter wood inlay
d_conf.rectangle([(5, 5), (57, 23)], fill=(142, 88, 50, 255))
# Center cable pass-through channel & speakerphone
d_conf.rectangle([(26, 12), (36, 16)], fill=(50, 54, 60, 255))
d_conf.ellipse([(30, 13), (32, 15)], fill=(100, 220, 240, 255)) # active conference mic
# Wood grain highlight along top edge
d_conf.line([(3, 3), (59, 3)], fill=(175, 115, 70, 255), width=1)
im_conf.save(p_conf)
print("-> Saved refined limezu_conference_table_long.png")

# 2. Executive Mahogany Desk (48x32)
# Matching Reference A (ref_home_workspace.png)
p_exec = os.path.join(FURN_DIR, "limezu_executive_mahogany_desk.png")
im_exec = Image.new("RGBA", (48, 32), (0, 0, 0, 0))
d_exec = ImageDraw.Draw(im_exec)
# Shadow
d_exec.rectangle([(3, 5), (46, 29)], fill=(20, 16, 12, 120))
# Mahogany top
d_exec.rectangle([(2, 2), (44, 26)], fill=(115, 68, 40, 255), outline=(72, 40, 22, 255), width=1)
# Leather desk pad blotter
d_exec.rectangle([(12, 6), (34, 22)], fill=(44, 40, 42, 255), outline=(32, 28, 30, 255))
# Brass grommets & pens
d_exec.ellipse([(6, 5), (8, 7)], fill=(210, 175, 60, 255))
d_exec.ellipse([(38, 5), (40, 7)], fill=(210, 175, 60, 255))
# Top highlight
d_exec.line([(3, 3), (43, 3)], fill=(160, 100, 60, 255), width=1)
im_exec.save(p_exec)
print("-> Saved refined limezu_executive_mahogany_desk.png")

# 3. Collaborative Circular Pod Desk (48x48)
# Matching Reference A (ref_agent_space.png)
p_pod = os.path.join(FURN_DIR, "desk_circular_pod.png")
im_pod = Image.new("RGBA", (48, 48), (0, 0, 0, 0))
d_pod = ImageDraw.Draw(im_pod)
# Pod shadow
d_pod.ellipse([(4, 6), (44, 46)], fill=(20, 16, 12, 100))
# Circular wood tabletop
d_pod.ellipse([(2, 2), (42, 42)], fill=(185, 135, 92, 255), outline=(120, 80, 50, 255), width=1)
# Center cable hub
d_pod.ellipse([(18, 18), (26, 26)], fill=(60, 65, 75, 255), outline=(40, 45, 55, 255))
d_pod.ellipse([(21, 21), (23, 23)], fill=(100, 200, 255, 255)) # blue status LED
# 4 Terminal positions (NW, NE, SW, SE)
for tx, ty in [(8, 8), (28, 8), (8, 28), (28, 28)]:
    d_pod.rectangle([(tx, ty), (tx + 10, ty + 7)], fill=(32, 34, 42, 255), outline=(80, 90, 110, 255))
    d_pod.rectangle([(tx + 1, ty + 1), (tx + 9, ty + 6)], fill=(20, 140, 210, 220)) # screen glow
im_pod.save(p_pod)
print("-> Saved refined desk_circular_pod.png")

# 4. Office Team Desk (48x32)
# Matching Reference A (ref_office_floor.png)
p_team = os.path.join(FURN_DIR, "desk_team.png")
im_team = Image.new("RGBA", (48, 32), (0, 0, 0, 0))
d_team = ImageDraw.Draw(im_team)
# Shadow
d_team.rectangle([(3, 5), (46, 29)], fill=(20, 16, 12, 100))
# Warm oak desk top
d_team.rectangle([(2, 2), (44, 26)], fill=(195, 145, 100, 255), outline=(130, 90, 60, 255), width=1)
# Monitor on stand
d_team.rectangle([(16, 4), (30, 14)], fill=(30, 32, 40, 255), outline=(70, 80, 100, 255))
d_team.rectangle([(18, 6), (28, 12)], fill=(60, 180, 230, 230)) # active screen
d_team.rectangle([(22, 14), (24, 17)], fill=(80, 85, 95, 255)) # stand
# Keyboard & mouse
d_team.rectangle([(17, 19), (29, 23)], fill=(50, 54, 62, 255))
d_team.ellipse([(32, 20), (34, 22)], fill=(80, 85, 95, 255))
im_team.save(p_team)
print("-> Saved refined desk_team.png")
