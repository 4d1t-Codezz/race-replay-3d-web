"""Finds what stands around the circuit in the satellite photo (public/geo/sat-near.jpg): trees, the roads that carry
street lamps, the boats in the marina and the car parks. Writes public/data/surroundings.json in race-data metres.
    python scripts/surroundings.py [overlay.jpg]     needs numpy, opencv-python and scikit-image
"""
import json, sys
import cv2, numpy as np
from skimage.morphology import skeletonize

world = json.load(open('public/data/world.json', encoding='utf-8')); corners = np.float32(world['sat']['near']['corners'])
img = cv2.imread('public/geo/sat-near.jpg'); H, W = img.shape[:2]
to_m = cv2.getPerspectiveTransform(np.float32([[0, 0], [W, 0], [W, H], [0, H]]), corners); to_px = np.linalg.inv(to_m)
M = np.linalg.norm(corners[1] - corners[0]) / W  # metres per pixel
metres = lambda p: cv2.perspectiveTransform(np.float32(p).reshape(-1, 1, 2), to_m).reshape(-1, 2)
pixels = lambda p: cv2.perspectiveTransform(np.float32(p).reshape(-1, 1, 2), to_px).reshape(-1, 2)
B, G, R = [c.astype(np.float32) for c in cv2.split(img)]; lum = 0.3 * R + 0.59 * G + 0.11 * B
hsv = cv2.cvtColor(img, cv2.COLOR_BGR2HSV); sat = hsv[..., 1].astype(np.float32)
blur = lambda a, s: cv2.GaussianBlur(a, (0, 0), s)

built = np.zeros((H, W), np.uint8)
for b in world['buildings']:
    q = pixels(np.array(b['p']).reshape(-1, 2))
    if (q > -50).all() and (q[:, 0] < W + 50).all(): cv2.fillPoly(built, [q.astype(np.int32)], 255)

# Open water: dark, smooth and in large pieces. The marina is the water between the hotel and the harbour mouth.
sd = np.sqrt(np.maximum(0, blur(lum ** 2, 3) - blur(lum, 3) ** 2))
wet = ((blur(lum, 2) < 40) & (sd < 4) & (blur(R, 2) < blur(G, 2) * 0.95)).astype(np.uint8)
wet = cv2.morphologyEx(wet, cv2.MORPH_OPEN, np.ones((9, 9), np.uint8)); n, lab, st, _ = cv2.connectedComponentsWithStats(wet)
sea = np.isin(lab, [i for i in range(1, n) if st[i, 4] * M * M > 9000]).astype(np.uint8)
harbour = cv2.morphologyEx(sea, cv2.MORPH_CLOSE, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (151, 151)))

# Trees: small dark green tufts that stand out from what is round them (turf is green too, but even).
green = (G > R * 1.12) & (G > B * 1.05) & (sat > 45) & (lum < 95)
tuft = blur(lum, 5.5) - blur(lum, 1.6); rough = sd > 5.5
peak = (tuft == cv2.dilate(tuft, np.ones((9, 9)))) & (tuft > 3.5) & (blur(green.astype(np.float32), 2) > 0.55) & rough & (built == 0) & (cv2.dilate(sea, np.ones((13, 13), np.uint8)) == 0)
basins = np.zeros((H, W), np.uint8); cv2.fillPoly(basins, [(np.float32(q) * W / 1100).astype(np.int32) for q in [[[508, 966], [680, 944], [740, 1012], [740, 1060], [660, 1060], [520, 1040]], [[560, 1140], [645, 1060], [780, 1066], [784, 1200], [716, 1245], [625, 1250], [560, 1190]]]], 1); peak &= basins == 0
trees = np.argwhere(peak)[:, ::-1]; size = np.clip(tuft[peak] / 14, 0.45, 1.25)

# Roads: smooth dark grey strips, 6 to 22 m wide. Lamps every 34 m along the middle of them.
soft = blur(sat, 2); tone = blur(lum, 1.5)
grey = (soft < 75) & (tone > 22) & (tone < 100) & (np.abs(blur(R, 2) - blur(B, 2)) < 24) & (built == 0) & (harbour == 0)
road = cv2.morphologyEx(grey.astype(np.uint8), cv2.MORPH_OPEN, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (9, 9)))
far = cv2.distanceTransform(road, cv2.DIST_L2, 5) * M; bone = skeletonize(road > 0) & (far > 2.4) & (far < 12)
n, lab, st, _ = cv2.connectedComponentsWithStats(bone.astype(np.uint8), connectivity=8)
bone &= np.isin(lab, [i for i in range(1, n) if max(st[i, 2], st[i, 3]) * M > 60])
lamps = []; taken = np.zeros((H, W), bool); reach = int(34 / M)
for y, x in np.argwhere(bone):
    if taken[y, x]: continue
    cv2_mask = (slice(max(0, y - reach), y + reach), slice(max(0, x - reach), x + reach)); yy, xx = np.mgrid[cv2_mask[0].start:min(H, cv2_mask[0].stop), cv2_mask[1].start:min(W, cv2_mask[1].stop)]
    taken[cv2_mask] |= (yy - y) ** 2 + (xx - x) ** 2 < reach ** 2
    near = np.argwhere(bone[max(0, y - 14):y + 15, max(0, x - 14):x + 15]).astype(np.float32); d = np.linalg.svd(near - near.mean(0))[2][0]  # which way the road runs
    lamps.append((x, y, d[1], d[0], far[y, x]))

# Boats in the marina, read off the photo by eye (they lie too close together to find by colour): stern x, y, bow x, y
# and beam, on a copy of the corner at pixel (1512, 2843) enlarged half as big again.
BOATS = [290,175,290,215,22, 335,172,335,205,12, 366,172,366,200,12, 399,160,401,202,22, 465,160,465,182,14, 504,145,506,183,16, 553,137,555,172,12, 570,135,572,165,12, 586,133,588,168,12, 617,137,619,177,20, 662,82,664,110,14, 685,80,687,114,16,
  742,180,744,220,22, 789,180,792,212,20, 746,270,748,235,16, 780,274,782,238,18, 813,276,815,232,12, 95,268,136,264,12, 106,314,142,312,12, 157,415,157,380,20, 257,404,257,362,18, 339,382,341,336,22, 444,362,446,315,20, 493,357,495,305,24, 573,345,574,288,30, 1052,432,1052,380,14,
  625,407,640,402,10, 640,437,654,433,10, 672,522,690,518,10, 685,575,705,573,12, 698,633,718,631,12, 698,658,718,657,10, 698,688,718,688,10, 698,715,718,714,12, 695,750,717,748,14, 693,785,717,784,18,
  310,972,400,968,24, 328,1036,366,1036,16, 356,1056,416,1052,26, 324,1106,358,1106,16, 332,1140,398,1136,28, 430,1195,462,1152,24, 456,1280,500,1212,28, 492,1296,544,1205,30, 538,1325,590,1245,20, 766,1362,740,1200,38, 872,1355,850,1245,36, 898,1322,898,1262,26, 566,940,568,990,18, 586,925,588,955,12, 648,935,650,982,24,
  1024,668,1028,716,22, 1050,668,1052,700,14, 1095,655,1095,710,14, 1141,650,1145,700,12, 1190,735,1190,700,12, 1195,808,1198,762,16, 1040,638,1088,638,14, 1015,905,1015,850,16, 1034,908,1034,872,12, 1057,892,1057,852,16, 1077,890,1077,860,12, 1105,885,1108,835,14, 1130,878,1130,828,20, 1160,880,1160,835,12, 1177,885,1177,852,10,
  1018,910,1022,972,20, 1042,932,1046,990,18, 1088,920,1092,965,14, 1121,920,1123,958,14, 1168,905,1168,948,18, 1184,918,1186,945,10, 1146,1155,1150,1095,14, 1203,1140,1203,1085,12, 1245,1130,1245,1105,12, 985,1165,985,1125,12, 1003,1305,1003,1270,14, 1040,1155,1040,1120,12]
q = np.float32(BOATS).reshape(-1, 5); q[:, :4] = q[:, :4] / 1.5 + [1512, 2843, 1512, 2843]; run = q[:, 2:4] - q[:, :2]; length = np.linalg.norm(run, axis=1)
boats = [(*(b[:2] + r / 2), *(r / l), l * M, b[4] / 1.5 * M) for b, r, l in zip(q, run, length)]

P = W / 1100  # the numbers below were read off a copy 1100 pixels wide
# Car parks: marked on the photo by hand [corner, corner, corner, corner], rows run along the first side.
LOTS = [[[432, 786], [652, 779], [654, 839], [434, 846]], [[300, 1350], [340, 1290], [452, 1350], [412, 1420]], [[778, 352], [985, 318], [992, 352], [784, 400]], [[1020, 205], [1080, 195], [1084, 285], [1026, 296]], [[655, 582], [724, 578], [726, 622], [657, 626]], [[256, 336], [320, 336], [320, 378], [256, 378]]]
cars = []; rng = np.random.default_rng(4)
for lot in LOTS:
    a, b, c, d = [metres(np.float32(q) * P)[0] for q in lot]; along, across = b - a, d - a; L, D = np.linalg.norm(along), np.linalg.norm(across); along, across = along / L, across / D
    k = 2.6; row = 0
    while k < D - 2.5:
        for s in np.arange(1.4, L - 1.2, 2.7):
            p = a + along * (s + (d - a + c - b)[0] * 0) + across * k
            if rng.random() < 0.8: cars.append((p[0], p[1], np.arctan2(across[1], across[0]) + (np.pi if rng.random() < 0.4 else 0) + rng.normal(0, 0.03)))
        k += 5.2 if row % 2 == 0 else 11.5; row += 1

def turned(x, y, dx, dy): a, b = metres([[x, y], [x + dx * 20, y + dy * 20]]); v = (b - a) / np.linalg.norm(b - a); return a, v
r1 = lambda v: round(float(v), 1); r2 = lambda v: round(float(v), 2)
out = {'trees': [], 'lamps': [], 'boats': [], 'cars': [v for p in cars for v in (r1(p[0]), r1(p[1]), r2(p[2]))]}
for p, s in zip(metres(trees), size): out['trees'] += [r1(p[0]), r1(p[1]), r2(s)]
for x, y, dx, dy, w in lamps: p, v = turned(x, y, dx, dy); out['lamps'] += [r1(p[0]), r1(p[1]), r2(np.arctan2(v[1], v[0])), r1(w)]
for x, y, dx, dy, l, w in boats: p, v = turned(x, y, dx, dy); out['boats'] += [r1(p[0]), r1(p[1]), r2(np.arctan2(v[1], v[0])), r1(l), r1(w)]
json.dump(out, open('public/data/surroundings.json', 'w'), separators=(',', ':'))
print('trees', len(trees), 'lamps', len(lamps), 'boats', len(boats), 'parked cars', len(cars))

if len(sys.argv) > 1:
    o = img.copy()
    for x, y in trees: cv2.circle(o, (int(x), int(y)), 4, (0, 255, 0), 1)
    for x, y, dx, dy, w in lamps: cv2.circle(o, (x, y), 7, (0, 200, 255), -1)
    for x, y, dx, dy, l, w in boats: cv2.line(o, (int(x - dx * l / 2 / M), int(y - dy * l / 2 / M)), (int(x + dx * l / 2 / M), int(y + dy * l / 2 / M)), (0, 0, 255), 4)
    for q in pixels([c[:2] for c in cars]): cv2.circle(o, (int(q[0]), int(q[1])), 3, (255, 0, 255), -1)
    cv2.imwrite(sys.argv[1], o)

# Where the water is: dark or teal, smooth, and joined to one of the open waters. The marina is traced by hand
# along its quays, since its boats and jetties hide half of it. Written as a soft mask, half the photo's size.
MARINA = [146,190, 300,176, 312,196, 660,152, 660,118, 850,95, 880,425, 1120,395, 1143,540, 1515,490, 1600,480, 1600,640, 1480,635, 1240,665, 1310,1185, 1048,1225, 1068,1365, 800,1418, 640,1408, 370,1215, 345,995, 700,945, 740,850, 745,650, 700,500, 620,400, 160,462]
small = cv2.resize(img, None, fx=0.5, fy=0.5, interpolation=cv2.INTER_AREA).astype(np.float32); B, G, R = cv2.split(cv2.GaussianBlur(small, (0, 0), 2)); L = 0.3 * R + 0.59 * G + 0.11 * B
flat = cv2.GaussianBlur((small.mean(2) - cv2.GaussianBlur(small.mean(2), (0, 0), 3)) ** 2, (0, 0), 3) ** 0.5
wet = (((L < 24) | ((G > R * 1.7) & (B > G * 0.6) & (B < G * 1.02) & (L < 110))) & (flat < 5)).astype(np.uint8); wet = cv2.morphologyEx(wet, cv2.MORPH_OPEN, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (15, 15)))
_, label = cv2.connectedComponents(wet); k = img.shape[1] / 1400 / 2
wet = np.isin(label, [label[int(y * k), int(x * k)] for x, y in [(100, 500), (1050, 800), (1150, 1600), (760, 2050), (780, 1270), (880, 1480)] if label[int(y * k), int(x * k)]]).astype(np.uint8)
wet = cv2.morphologyEx(wet, cv2.MORPH_CLOSE, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (13, 13)))
wet = cv2.dilate(wet, np.ones((5, 5), np.uint8)); n, lab, st, _ = cv2.connectedComponentsWithStats(1 - wet)  # and the boats out on the water
for j in range(1, n):
    if st[j, 4] < 2500: wet[lab == j] = 1
cv2.fillPoly(wet, [((np.float32(MARINA).reshape(-1, 2) / 1.5 + [1480, 2820]) / 2).astype(np.int32)], 1)
cv2.imwrite('public/geo/water-near.png', (cv2.GaussianBlur(wet.astype(np.float32), (0, 0), 1.6) * 255).astype(np.uint8))
if len(sys.argv) > 1: view = small.copy(); view[..., 2] = np.maximum(view[..., 2], wet * 200.0); cv2.imwrite(sys.argv[1].replace('.jpg', '-water.jpg'), cv2.resize(view, None, fx=0.6, fy=0.6, interpolation=cv2.INTER_AREA))
