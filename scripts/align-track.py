"""Fits the track to the satellite photo.

The centre line built from the car positions cuts the corners (its length is 5,205 m; the real lap is 5,281 m) and
gives the road one width all the way round. The photo shows the real white lines, so this finds the left and right
edge of the road at every station, moves the centre line, width, pit lane and every car's recorded position onto
it, and works out how far the paved run-off reaches on each side.

    python scripts/align-track.py            needs numpy, scipy and Pillow; run once, after refine-motion.mjs
"""
import json, math, sys
import numpy as np
from PIL import Image
from scipy.ndimage import map_coordinates, gaussian_filter1d, gaussian_filter
Image.MAX_IMAGE_PIXELS = None

meta = json.load(open('public/data/race.json')); world = json.load(open('public/data/world.json'))['sat']['near']
T = meta['track']
if T.get('fitted'): sys.exit('already fitted to the photo')
im = np.asarray(Image.open('public/' + world['img']).convert('RGB')).astype(np.float32)
H, Wd = im.shape[:2]
tl, tr, br, bl = world['corners']; ux, uy = tr[0]-tl[0], tr[1]-tl[1]; vx, vy = bl[0]-tl[0], bl[1]-tl[1]; det = ux*vy-uy*vx
def px(x, y):
    dx, dy = x-tl[0], y-tl[1]
    return (dx*vy-dy*vx)/det*Wd-0.5, (ux*dy-uy*dx)/det*H-0.5
lum = im @ np.array([0.3, 0.59, 0.11], np.float32)
blue = np.clip(im[..., 2]-im[..., 0], 0, 255)
def sample(a, x, y, order=1): cx, cy = px(x, y); return map_coordinates(a, [cy, cx], order=order, mode='nearest')

def normals(x, y, span=2):
    tx = np.roll(x, -span)-np.roll(x, span); ty = np.roll(y, -span)-np.roll(y, span); l = np.hypot(tx, ty); return tx/l, ty/l
per = lambda a, s: gaussian_filter1d(a, s, mode='wrap')

x, y = np.array(T['x']), np.array(T['y']); n = len(x)
STEP = 0.25
T5 = (36, 1032) # middle of the lettering in the turn 5 run-off
def trace(x, y, reach, wlo, whi, prior):
    """Best centre offset and half width at every station, found together round the whole lap."""
    tx, ty = normals(x, y, 4); tx, ty = per(tx, 3), per(ty, 3); l = np.hypot(tx, ty); tx, ty = tx/l, ty/l
    o = np.arange(-reach-whi-4, reach+whi+4+1e-6, STEP); X = x[:, None]-ty[:, None]*o; Y = y[:, None]+tx[:, None]*o
    P = sample(lum, X, Y); B = sample(blue, X, Y)
    P = gaussian_filter(P, (1.2, 0.0), mode=('wrap', 'nearest')); B = gaussian_filter(B, (1.2, 0), mode=('wrap', 'nearest'))
    k = lambda m: int(round(m/STEP))
    inner = lambda m: np.roll(P, k(m), 1)
    # A road edge: dark asphalt, then a bright line and paint.
    up = np.clip(np.maximum(np.roll(P, -k(0.5), 1), np.roll(P, -k(1.0), 1))-np.roll(P, k(0.9), 1), -10, 70) + 0.3*np.clip(np.roll(B, -k(1.5), 1)-np.roll(B, k(1), 1), 0, 60)
    dn = np.clip(np.maximum(np.roll(P, k(0.5), 1), np.roll(P, k(1.0), 1))-np.roll(P, -k(0.9), 1), -10, 70) + 0.3*np.clip(np.roll(B, k(1.5), 1)-np.roll(B, -k(1), 1), 0, 60)
    bad = np.clip(P-70, 0, 60)+0.8*np.clip(B-30, 0, 60); C = np.cumsum(bad, 1)
    cs = np.arange(-reach, reach+1e-6, 0.5); ws = np.arange(wlo, whi+1e-6, 0.25); S = np.zeros((n, len(cs), len(ws)), np.float32)
    at = lambda m: np.clip(np.round((m-o[0])/STEP).astype(int), 0, len(o)-1)
    for a, c in enumerate(cs):
        for b, w in enumerate(ws):
            i0, i1 = at(c-w+1), at(c+w-1)
            S[:, a, b] = up[:, at(c+w)]+dn[:, at(c-w)]-1.6*(C[:, i1]-C[:, i0])/(i1-i0)-prior*abs(c)
    def step(V):
        best = V.copy()
        for da, db, cost in [(1, 0, 8), (-1, 0, 8), (0, 1, 10), (0, -1, 10), (1, 1, 14), (-1, 1, 14), (1, -1, 14), (-1, -1, 14)]:
            M = np.full_like(V, -1e9); s = lambda d, N: (slice(max(0, d), N+min(0, d)), slice(max(0, -d), N+min(0, -d)))
            (ta, fa), (tb, fb) = s(da, V.shape[0]), s(db, V.shape[1]); M[ta, tb] = V[fa, fb]-cost; best = np.maximum(best, M)
        return best
    # Twice round so the loop closes.
    order = list(range(n))*2; V = np.zeros(S.shape[1:], np.float32); keep = []
    for i in order: keep.append(V); V = step(V)+S[i]
    a, b = np.unravel_index(V.argmax(), V.shape); out = np.zeros((n, 2))
    for q in range(len(order)-1, -1, -1):
        if q < n+n//2 and q >= n//2: out[order[q]] = cs[a], ws[b]
        if q == 0: break
        Vp = keep[q]; best = -1e18; na, nb = a, b
        for da in (-1, 0, 1):
            for db in (-1, 0, 1):
                A, Bb = a+da, b+db
                if 0 <= A < Vp.shape[0] and 0 <= Bb < Vp.shape[1]:
                    c = Vp[A, Bb]-[0, 8, 14][abs(da)+abs(db)]-(2 if da == 0 and db else 0)
                    if c > best: best = c; na, nb = A, Bb
        a, b = na, nb
    c, w = per(out[:, 0], 3), per(out[:, 1], 5)
    return x-ty*c, y+tx*c, w, c
def even(x, y, *more):
    """Evens out the spacing without changing the number of stations; returns the old station of each new one too."""
    d = np.hypot(np.roll(x, -1)-x, np.roll(y, -1)-y); cum = np.concatenate([[0], np.cumsum(d)]); s = np.arange(n)*cum[-1]/n
    f = lambda a: np.interp(s, cum, np.append(a, a[0])); return f(x), f(y), *[f(a) for a in more], np.interp(s, cum, np.arange(n+1)), cum[-1]

old = np.arange(n, dtype=float); X, Y = x, y
for reach, lo, hi, prior in [(16, 5.5, 8.5, 0.5), (5, 5.5, 9, 0.6), (3, 5.5, 9, 0.6)]:
    X, Y, w, c = trace(X, Y, reach, lo, hi, prior); X, Y = per(X, 2.5), per(Y, 2.5); X, Y, w, o2, L = even(X, Y, w); old = np.interp(o2, np.arange(n+1), np.append(old, n+old[0])); print('moved', np.abs(c).max().round(1), 'mean', np.abs(c).mean().round(2), 'length', round(L, 1), 'width', (2*w.min()).round(1), (2*w.max()).round(1))

# ---- what the photo shows beside the road ----
tx, ty = normals(X, Y, 2)
sat = np.clip(im, 0, 255); mx, mn = sat.max(2), sat.min(2)
teal = gaussian_filter(np.clip((sat[..., 2]-sat[..., 0]-18)/60, 0, 1), 0.6)
grass = gaussian_filter(np.clip((sat[..., 1]-np.maximum(sat[..., 0], sat[..., 2])-6)/18, 0, 1)*(lum < 110), 0.8)
pale = gaussian_filter(np.clip((lum-95)/40, 0, 1)*(1-teal), 0.5)
REACH = 90; o = np.arange(0.5, REACH, 0.5)
def beside(side):
    XX = X[:, None]-ty[:, None]*side*(w[:, None]+o); YY = Y[:, None]+tx[:, None]*side*(w[:, None]+o)
    tl_, gr, pl = (sample(a, XX, YY) for a in (teal, grass, pale))
    # Kerbs and painted bands: the two metres outside the white line.
    # The band outside the white line is either teal, framed in white, or a kerb: blocks of red and white, so
    # the brightness along it goes up and down every couple of metres.
    near = (o > 0.4) & (o < 1.8); along = sample(lum, XX[:, near], YY[:, near]).mean(1); red = sample(sat[..., 0]-sat[..., 2], XX[:, near], YY[:, near]).mean(1)
    wave = per(np.abs(along-per(along, 2.5)), 5); kerb = (wave > 8.5) & (per(along, 4) > 78) & (per(red, 4) > 4)
    band = (per(tl_[:, (o > 0.4) & (o < 3.2)].max(1), 2) > 0.2) | (per(red, 3) < -4)
    # Outwards until something that is not paved: pale concrete or sand more than 2.5 m wide, or 7 m of grass.
    ext = np.zeros(n)
    for i in range(n):
        p = g = 0.0; stop = REACH
        for j, d in enumerate(o):
            if d < 2.5: continue
            p = p+0.5 if pl[i, j] > 0.5 else 0; g = g+0.5 if gr[i, j] > 0.5 else g
            if p > 2.5: stop = d-p; break
            if g > 7: stop = d; break
        ext[i] = max(2.0, stop)
    med = np.array([np.median(np.take(ext, range(i-4, i+5), mode='wrap')) for i in range(n)])
    for _ in range(2): # the line of a barrier bends, it does not jump
        for i in range(2*n): med[i % n] = min(med[i % n], med[(i-1) % n]+2.6)
        for i in range(2*n, 0, -1): med[i % n] = min(med[i % n], med[(i+1) % n]+2.6)
    return per(med, 1.5), kerb, band
def runs(flag, least):
    """Stretches of True as [first, last] station pairs, closing gaps and dropping scraps shorter than `least`."""
    f = flag.copy()
    for want in (False, True):
        i = 0
        while i < n:
            j = i
            while j < n and f[j] == f[i]: j += 1
            if f[i] == want and j-i < least and i > 0 and j < n: f[i:j] = not want
            i = j
    e = np.flatnonzero(np.diff(np.concatenate([[0], f.astype(int), [0]]))); return [[int(a), int(b-1)] for a, b in zip(e[::2], e[1::2])]
side = {}
for name, sg in (('left', 1), ('right', -1)):
    e, k, b = beside(sg); side[name] = dict(paved=e, kerb=runs(k, 8), band=runs(b & ~k, 8)); print(name, 'paved', np.percentile(e, [5, 50, 95]).round(1), 'kerbs', len(side[name]['kerb']), 'bands', len(side[name]['band']))

if '--check' in sys.argv:
    import pickle; pickle.dump(dict(x=X, y=Y, w=w, old=old, L=L, side=side), open(sys.argv[sys.argv.index('--check')+1], 'wb')); sys.exit()

# ---- move everything that is stored along or across the old line onto the new one ----
from scipy.sparse.linalg import spsolve
from scipy.ndimage import maximum_filter1d
from scipy.sparse import diags, vstack, eye
ox, oy, oz, orl = x, y, np.array(T['z']), np.array(T['racingLine']); ohw = np.array(T['halfWidth'])
cumO = np.concatenate([[0], np.cumsum(np.hypot(np.roll(ox, -1)-ox, np.roll(oy, -1)-oy))]); Lo = cumO[-1]
cumN = np.concatenate([[0], np.cumsum(np.hypot(np.roll(X, -1)-X, np.roll(Y, -1)-Y))]); Ln = cumN[-1]
un = old.copy()
for i in range(1, n):
    while un[i] < un[i-1]-n/2: un[i] += n
un = np.maximum.accumulate(un); un = np.append(un, un[0]+n)          # old station number at each new station, unwrapped
oldS = np.interp(un, np.arange(-n, 2*n+1), np.concatenate([cumO[:-1]-Lo, cumO[:-1], cumO+Lo]))   # old distance there
grid_o = np.concatenate([oldS[:-1]-Lo, oldS[:-1], oldS+Lo]); grid_n = np.concatenate([cumN[:-1]-Ln, cumN[:-1], cumN+Ln])
def new_s(s): lap = np.floor(s/Lo); return np.interp(s-lap*Lo, grid_o, grid_n)+lap*Ln
ring = lambda a, idx: np.interp(np.mod(idx, n), np.arange(n+1), np.append(a, a[0]))
Z = per(ring(oz, un[:-1]), 1.5)
# The line that bends least between the edges of the real road: what every driver is aiming for.
tx, ty = normals(X, Y, 1); D2 = diags([1, -2, 1, 1, 1], [0, 1, 2, -(n-1), -(n-2)], shape=(n, n)).tolil()
for i in range(n): D2[i, :] = 0; D2[i, i] = 1; D2[i, (i+1) % n] = -2; D2[i, (i+2) % n] = 1
D2 = D2.tocsr(); A = vstack([D2 @ diags([-ty], [0]), D2 @ diags([tx], [0]), 0.0004*eye(n)]).tocsr(); b = -np.concatenate([D2 @ X, D2 @ Y, np.zeros(n)]); lim = w-1.35
HH, g, pen, rl = (A.T @ A).tocsc(), A.T @ b, np.zeros(n), np.zeros(n)
for _ in range(60): # where the line would leave the road, a spring that gets stiffer holds it at the edge
    rl = spsolve(HH+diags([pen], [0], format='csc'), g+pen*np.clip(rl, -lim, lim)); pen = np.where(np.abs(rl) > lim, pen*2+1e-4, pen*0.97)
rl = per(np.clip(rl, -lim, lim), 3); print('racing line reaches', np.abs(rl).max().round(2), 'was', np.abs(orl).max())
# Turn 9 is banked five degrees (the only banked corner); it comes in over about 60 m.
k = np.arange(n)*Ln/n; bank = np.zeros(n)
h = np.unwrap(np.arctan2(ty, tx)); curv = per(np.gradient(h), 4)/(Ln/n); t9 = (k > 3540) & (k < 3880); bank[t9] = math.tan(math.radians(5)); bank = per(bank*np.clip(curv/0.012, 0, 1), 9)

pit = meta['pitLane']; m = len(pit['x']); su = pit['from']+np.linspace(0, pit['to']-pit['from'], m)
f0, f1 = float(new_s(np.array([pit['from']]))[0]), float(new_s(np.array([pit['to']]))[0])
at_n = lambda a, s: np.interp(np.mod(s, Ln), cumN, np.append(a, a[0])); at_o = lambda a, s: np.interp(np.mod(s, Lo), cumO, np.append(a, a[0]))
sn = new_s(su); dx, dy = at_n(X, sn)-at_o(ox, su), at_n(Y, sn)-at_o(oy, su)
ends = lambda a: (lambda g: np.where(np.arange(m) < 8, a, np.where(np.arange(m) > m-9, a, g)))(gaussian_filter1d(a, 6, mode='nearest'))
pit['x'] = [round(float(v), 3) for v in np.array(pit['x'])+ends(dx)]; pit['y'] = [round(float(v), 3) for v in np.array(pit['y'])+ends(dy)]
span0 = pit['to']-pit['from']; p0 = pit['from']; pit['from'], pit['to'] = round(f0, 4), round(f1, 4); grow = (f1-f0)/span0
for b_ in pit['boxes']: b_['u'] = round(b_['u']*grow, 2)
pit['boxZone'] = [round(v*grow, 1) for v in pit['boxZone']]; pit['length'] = float(np.hypot(np.diff(pit['x']), np.diff(pit['y'])).sum())
print('pit lane moved', np.hypot(dx, dy).max().round(1))

# The cars: each keeps its distance from the racing line, on the racing line of the real road.
raw = bytearray(open('public/data/race.bin', 'rb').read()); lay, F = meta['layout'], meta['frames']; shift = at_n(rl, new_s(cumO[:-1]))-orl; scale = at_n(w, new_s(cumO[:-1]))/ohw
NS, ND, OD, PIT = [], [], [], []
for c in range(len(meta['drivers'])):
    S = np.frombuffer(raw, '<i4', F, lay['s']['offset']+c*F*4); D = np.frombuffer(raw, '<i2', F, lay['d']['offset']+c*F*2); P = np.frombuffer(raw, 'u1', F, lay['pit']['offset']+c*F)
    s, d, t = S*0.001, D*0.001, np.arange(F)*meta['dt']; sm = np.mod(s, Lo)
    ns = new_s(s); u = np.mod(s-p0, Lo); lap = s-u; inpit = P > 0
    ns = np.where(inpit, new_s(lap)+u/span0*(f1-f0), ns)
    sh = np.interp(sm, cumO, np.append(shift, shift[0])); free = np.clip((t-meta['raceStart']-8)/8, 0, 1)
    edge = np.interp(sm, cumO, np.append(at_n(w, new_s(cumO[:-1])), w[0]))-1.0
    nd = free*(d+sh)+(1-free)*d*np.interp(sm, cumO, np.append(scale, scale[0])); nd = np.clip(nd, -np.maximum(edge, np.abs(d)), np.maximum(edge, np.abs(d)))
    fade = np.clip(np.maximum(1-u/40, 1-(span0-u)/40), 0, 1); nd = np.where(inpit, d+(nd-d)*fade, nd)
    NS.append(np.maximum.accumulate(ns)); ND.append(nd); OD.append(d); PIT.append(inpit)
NS, ND, OD, PIT = map(np.array, (NS, ND, OD, PIT))
# The real road is narrower in places, so cars that ran side by side may now touch: ease them apart again.
start = int((meta['raceStart']-5)/meta['dt']); C = len(NS); lim_at = np.interp(np.mod(NS, Ln), cumN, np.append(w, w[0]))-0.95
# When two cars are within a length of each other: who is on the left (as driven before), and the room they need.
def contact(i, j):
    ds = np.abs(np.mod(NS[i]-NS[j]+Ln/2, Ln)-Ln/2); at = np.where((ds < 8) & ~PIT[i] & ~PIT[j])[0]; core = np.where(ds < 5.6)[0]
    if not len(at) or not len(core): return None
    q = np.clip(np.searchsorted(core, at), 1, len(core)-1) if len(core) > 1 else np.zeros(len(at), int); q = np.where(np.abs(core[q-1]-at) < np.abs(core[q]-at), q-1, q) if len(core) > 1 else q
    c = core[q]; close = np.abs(c-at) < 12; want = np.sign(OD[i][c]-OD[j][c]); want[want == 0] = 1
    return at[close], want[close], (2.3*np.clip((8-ds[at])/2.2, 0, 1))[close]
def spread(at, v): out = np.zeros(F); out[at] = v; return out
pairs = {}
for _ in range(40):
    push = np.zeros_like(ND)
    for i in range(C):
        for j in range(i+1, C):
            if (i, j) not in pairs: pairs[i, j] = contact(i, j)
            if pairs[i, j] is None: continue
            at, want, gap = pairs[i, j]; lack = np.zeros(F); lack[at] = np.clip(gap-(ND[i][at]-ND[j][at])*want, 0, 3); want = np.where(lack > 0, spread(at, want), 0)
            if lack.max() <= 0: continue
            push[i] += want*lack*0.5; push[j] -= want*lack*0.5
    push[:, :0] = 0; big = np.abs(push).max()
    if big < 0.08: break
    wide = gaussian_filter1d(push, 1.6, axis=1, mode='nearest'); ND = np.clip(ND+np.where(np.abs(wide) > np.abs(push)*0.75, wide, push*0.75), np.minimum(-lim_at, ND), np.maximum(lim_at, ND))
# Nose to tail on the inside of a tight corner the same distance along the centre line is a shorter one on the
# road, so the car behind ran into the one ahead: give them a car's length there.
kap = lambda s: np.interp(np.mod(s, Ln), cumN, np.append(curv, curv[0]))
for _ in range(10):
    slide = np.zeros_like(NS)
    for i in range(C):
        for j in range(i+1, C):
            ds = np.mod(NS[i]-NS[j]+Ln/2, Ln)-Ln/2; at = np.where((np.abs(ds) < 16) & ~PIT[i] & ~PIT[j] & (np.arange(F) > start+60))[0]
            if not len(at): continue
            mid = (ND[i][at]+ND[j][at])/2; kk = kap((NS[i][at]+NS[j][at])/2); real = np.abs(ds[at])*np.clip(1-kk*mid, 0.3, 1.5)-np.clip((np.abs(kk)-0.015)*40, 0, 0.9)
            lack = np.where(np.abs(ND[i][at]-ND[j][at]) < 2.25, np.clip(6.5-real, 0, 3), 0); lack = np.where(np.abs(ds[at]) < 5, 0, lack)
            if lack.max() <= 0: continue
            v = spread(at, lack*np.sign(ds[at])); slide[i] += v*0.6; slide[j] -= v*0.6
    if np.abs(slide).max() < 0.1: break
    up, dn = maximum_filter1d(np.maximum(slide, 0), 7, axis=1), maximum_filter1d(np.maximum(-slide, 0), 7, axis=1)
    NS = NS+gaussian_filter1d(up-dn, 4, axis=1, mode='nearest')
NS = np.maximum.accumulate(NS, axis=1)
print('largest push left', big.round(2))
for c in range(C):
    S = np.frombuffer(raw, '<i4', F, lay['s']['offset']+c*F*4); D = np.frombuffer(raw, '<i2', F, lay['d']['offset']+c*F*2)
    nd = np.where(PIT[c], ND[c], gaussian_filter1d(ND[c], 0.5)); S[:] = np.round(NS[c]*1000).astype('<i4'); D[:] = np.round(np.clip(nd, -32, 32)*1000).astype('<i2')
open('public/data/race.bin', 'wb').write(raw)

r3 = lambda a, q=3: [round(float(v), q) for v in a]
T.update(x=r3(X), y=r3(Y), z=r3(Z), halfWidth=r3(w, 2), racingLine=r3(rl, 2), bank=r3(bank, 4), length=float(Ln), sLine=float(new_s(np.array([T['sLine']]))[0]), step=float(Ln/n), fitted=True,
         paved={a: r3(side[a]['paved'], 1) for a in side}, kerbs={a: side[a]['kerb'] for a in side}, bands={a: side[a]['band'] for a in side})
json.dump(meta, open('public/data/race.json', 'w'), separators=(',', ':'), ensure_ascii=False)
# Paint, grass and pale ground as three smooth channels: the shader cuts them at one half, which gives clean edges close up.
# The lettering in the run-off at turn 5 changes every year and is drawn by the game, so it is painted over here; so are
# the kerbs and lines along the road itself.
from PIL import ImageDraw
from scipy.ndimage import grey_closing
hh, ww = teal.shape; cx, cy = px(np.array([T5[0]]), np.array([T5[1]])); cx, cy, rr = int(cx[0]), int(cy[0]), 75
box = (slice(cy-rr, cy+rr), slice(cx-rr, cx+rr)); yy, xx = np.mgrid[-rr:rr, -rr:rr]; closed = grey_closing(teal[box], 37)
teal[box] = np.where(np.hypot(yy, xx) < rr-6, np.maximum(teal[box], np.where(closed > 0.35, 1, 0)*(grass[box] < 0.4)), teal[box])
road = Image.new('L', (ww, hh)); dr = ImageDraw.Draw(road); tx, ty = normals(X, Y, 1)
for i in range(n):
    j = (i+1) % n; P = []
    for q, o in ((i, w[i]+2.6), (j, w[j]+2.6), (j, -w[j]-2.6), (i, -w[i]-2.6)): u_, v_ = px(X[q]-ty[q]*o, Y[q]+tx[q]*o); P.append((float(u_), float(v_)))
    dr.polygon(P, fill=255)
white = gaussian_filter(np.clip((lum-125)/50, 0, 1)*(1-np.clip(teal*2, 0, 1))*(np.asarray(road) == 0), 0.45)
Image.fromarray((np.dstack([gaussian_filter(teal, 0.5), grass, white])*255).round().clip(0, 255).astype(np.uint8)).save('public/geo/paint.jpg', quality=80, subsampling=0)
