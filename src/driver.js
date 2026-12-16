// The driver in each cockpit: helmet, collar, shoulders, arms and gloves on the wheel. The car models come with an
// empty seat, so this is fitted to each one from where its belts and steering wheel are. Helmet colours follow
// what each driver wears; the patterns are our own simple ones. Local frame as the cars: +X forward, +Y up.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

// Shell, bands, accent, and the tint of the visor's mirror.
const HELMETS = {
  3: ['#f2f2f0', '#d3122a', '#1a2c6b', '#b9862d'], 6: ['#16224f', '#e8b21a', '#d3122a', '#3a5fa8'], 81: ['#f27a12', '#1663c7', '#f4f4f2', '#3f6fd0'], 1: ['#d7f03a', '#1c2a5e', '#f2f2f0', '#39b6c9'],
  44: ['#f5d90a', '#c8102e', '#191919', '#8a3fc2'], 16: ['#c8102e', '#f4f4f2', '#191919', '#b9862d'], 63: ['#122a6e', '#35c3d6', '#e02030', '#3aa4d8'], 12: ['#e9eef2', '#1aa6a0', '#1d6fd0', '#36b8b0'],
  14: ['#1c63c9', '#f4d21a', '#c8102e', '#3f9ad6'], 18: ['#0f5a4e', '#d7f03a', '#101010', '#2aa58a'], 55: ['#17275e', '#e5352b', '#f4d21a', '#c98a2c'], 23: ['#f4f4f2', '#c8102e', '#1b2d6b', '#b9862d'],
  10: ['#f4f4f2', '#1d4fd0', '#e84a9a', '#b44fc2'], 43: ['#7cc7ee', '#f4f4f2', '#f4c21a', '#3f9ad6'], 27: ['#141414', '#46e05a', '#f2f2f0', '#46b85a'], 5: ['#f2d21a', '#12934a', '#1a3f9c', '#b9962d'],
  31: ['#e94f93', '#1a2b66', '#f4f4f2', '#7a4fd0'], 87: ['#12255e', '#f2d21a', '#f4f4f2', '#3f6fd0'], 30: ['#f4f4f2', '#1d4fd0', '#d3122a', '#b9862d'], 41: ['#17275e', '#d3122a', '#f4c21a', '#b9862d'],
  11: ['#f4f4f2', '#0f8a4a', '#c8102e', '#b9862d'], 77: ['#e8ecef', '#1f6fd6', '#141414', '#3f9ad6'],
};
// Suit and sleeve colour by team.
export const SUITS = {
  McLaren: ['#e8640f', '#17181b'], 'Red Bull Racing': ['#141d45', '#101735'], Audi: ['#b9bcc0', '#17181b'], Mercedes: ['#17191c', '#d8dcde'], Ferrari: ['#b3101f', '#a30d1b'], Cadillac: ['#e6e6e4', '#17181b'],
  'Haas F1 Team': ['#e8e8e6', '#17181b'], 'Aston Martin': ['#0c5a4e', '#0a4a40'], Williams: ['#12306f', '#0f2758'], Alpine: ['#1558b8', '#e86aa8'], 'Racing Bulls': ['#e9ebef', '#1f3fc0'],
};

// A helmet is a sphere pulled into shape: longer than it is wide, a chin bar forward, cut off at the neck.
let shell = null;
function helmetGeometry() {
  if (shell) return shell;
  const g = new THREE.SphereGeometry(1, 40, 30), p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    let x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const chin = Math.max(0, -y) * Math.max(0, x), back = Math.max(0, -x);
    x = x * (0.137 + 0.012 * back) + chin * 0.034; z *= 0.117 - 0.012 * Math.max(0, -y) * (0.4 + Math.max(0, x));
    y = y > 0 ? y * 0.128 : Math.max(y * 0.15, -0.118 + 0.02 * Math.max(0, -x / 0.137));
    p.setXYZ(i, x, y, z);
  }
  g.computeVertexNormals(); return (shell = g);
}

const VISOR = { u0: 0.315, u1: 0.685, v0: 0.395, v1: 0.565 }; // on the helmet's picture: straight ahead is the middle
function helmetPictures([base, band, accent, mirror], number) {
  const W = 1024, H = 512, make = (draw) => { const c = document.createElement('canvas'); c.width = W; c.height = H; draw(c.getContext('2d')); return new THREE.CanvasTexture(c); };
  const visorPath = (g, grow = 0) => {
    const x0 = VISOR.u0 * W - grow, x1 = VISOR.u1 * W + grow, y0 = VISOR.v0 * H - grow, y1 = VISOR.v1 * H + grow;
    g.beginPath(); g.moveTo(x0, y0 + 26); g.quadraticCurveTo(x0 + 8, y0, x0 + 60, y0); g.lineTo(x1 - 60, y0); g.quadraticCurveTo(x1 - 8, y0, x1, y0 + 26); g.lineTo(x1 - 22, y1 - 10); g.quadraticCurveTo(W / 2, y1 + 20, x0 + 22, y1 - 10); g.closePath();
  };
  const map = make((g) => {
    g.fillStyle = base; g.fillRect(0, 0, W, H);
    // Crown: rays running back over the top, the part the onboard camera looks down on.
    for (let k = 0; k < 8; k++) { const x = (k + 0.5) * W / 8; g.fillStyle = k % 2 ? band : accent; g.beginPath(); g.moveTo(x - 10, 0); g.lineTo(x + 10, 0); g.lineTo(x + (k % 2 ? 34 : 18), 128); g.lineTo(x, 168); g.lineTo(x - (k % 2 ? 34 : 18), 128); g.fill(); }
    // Sides: two swept bands that rise towards the back, and a solid band round the base.
    for (const d of [-1, 1]) {
      const X = (u) => W / 2 + d * u * W;
      g.fillStyle = band; g.beginPath(); g.moveTo(X(0.2), 300); g.bezierCurveTo(X(0.3), 250, X(0.4), 190, X(0.5), 170); g.lineTo(X(0.5), 236); g.bezierCurveTo(X(0.4), 250, X(0.32), 300, X(0.22), 336); g.fill();
      g.fillStyle = accent; g.beginPath(); g.moveTo(X(0.22), 346); g.bezierCurveTo(X(0.32), 312, X(0.4), 268, X(0.5), 252); g.lineTo(X(0.5), 278); g.bezierCurveTo(X(0.4), 292, X(0.33), 340, X(0.25), 362); g.fill();
      g.fillStyle = /^#[ef]/.test(base) ? '#15161a' : '#f4f4f2'; g.font = '800 46px Arial, sans-serif'; g.textAlign = 'center'; g.fillText(String(number), X(0.33), 392);
    }
    g.fillStyle = band; g.fillRect(0, 412, W, 100); g.fillStyle = accent; g.fillRect(0, 404, W, 8);
    g.fillStyle = '#101114'; visorPath(g, 9); g.fill(); // the rubber seal
    const m = g.createLinearGradient(0, VISOR.v0 * H, 0, VISOR.v1 * H); m.addColorStop(0, '#0c0d10'); m.addColorStop(0.3, mirror); m.addColorStop(1, '#14151a');
    g.fillStyle = m; visorPath(g); g.fill();
    g.save(); visorPath(g); g.clip(); g.fillStyle = band; g.fillRect(0, VISOR.v0 * H, W, 17); g.restore(); // sun strip
    g.fillStyle = 'rgba(10,10,12,0.85)'; for (const x of [W / 2 - 40, W / 2 + 12]) g.fillRect(x, 342, 28, 9); // chin vents
  });
  map.colorSpace = THREE.SRGBColorSpace; map.anisotropy = 8;
  const surface = make((g) => { g.fillStyle = 'rgb(0,74,0)'; g.fillRect(0, 0, W, H); g.fillStyle = 'rgb(0,20,190)'; visorPath(g); g.fill(); });
  return { map, surface };
}

const tube = (points, r0, r1, seg = 10) => {
  const curve = new THREE.CatmullRomCurve3(points.map((p) => new THREE.Vector3(...p))), g = new THREE.TubeGeometry(curve, seg, 1, 9), p = g.attributes.position, c = new THREE.Vector3(), q = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) { const f = Math.floor(i / 10) / seg; curve.getPointAt(f, c); q.fromBufferAttribute(p, i).sub(c).multiplyScalar(r0 + (r1 - r0) * f).add(c); p.setXYZ(i, q.x, q.y, q.z); }
  g.computeVertexNormals(); return g;
};
const blob = (x, y, z, a, b, c, n = 14) => { const g = new THREE.SphereGeometry(1, n, Math.round(n * 0.7)); g.scale(a, b, c); g.translate(x, y, z); return g; };

// `seat` (from the car model): x0 the back of the belts, wheel {x, y} the middle of the steering wheel.
export function makeDriver(driver, seat) {
  const group = new THREE.Group(), colors = HELMETS[driver.number] || ['#f2f2f0', driver.color, '#15161a', '#b9862d'], [suit, sleeve] = SUITS[driver.team] || [driver.color, '#17181b'];
  const hx = seat.x0 + 0.3, hy = 0.775, { map, surface } = helmetPictures(colors, driver.number);
  const helmet = new THREE.Mesh(helmetGeometry(), new THREE.MeshPhysicalMaterial({ map, roughnessMap: surface, metalnessMap: surface, roughness: 1, metalness: 1, clearcoat: 0.8, clearcoatRoughness: 0.06 }));
  helmet.position.set(hx, hy, 0); helmet.rotation.z = -0.07; helmet.name = 'helmet'; group.add(helmet);
  const parts = [], add = (g, col) => { const n = g.attributes.position.count, a = new Float32Array(n * 3), c = new THREE.Color(col); for (let k = 0; k < n; k++) c.toArray(a, k * 3); g.setAttribute('color', new THREE.BufferAttribute(a, 3)); g.deleteAttribute('uv'); parts.push(g.index ? g.toNonIndexed() : g); };
  add(blob(hx - 0.02, 0.5, 0, 0.15, 0.115, 0.2, 20), suit); // chest and shoulders
  add(blob(hx - 0.01, 0.625, 0, 0.1, 0.07, 0.1), '#0e0f11'); // neck, in its fireproof hood
  { const g = new THREE.TorusGeometry(0.125, 0.03, 8, 20, Math.PI * 1.2); g.rotateX(Math.PI / 2); g.rotateY(Math.PI * 0.6 + Math.PI / 2); g.scale(1, 0.8, 1.15); g.translate(hx - 0.03, 0.635, 0); add(g, '#17181b'); } // head and neck restraint
  for (const s of [1, -1]) {
    add(tube([[hx - 0.04, 0.535, s * 0.16], [hx + 0.1, 0.5, s * 0.2], [hx + 0.24, 0.505, s * 0.19], [seat.wheel.x - 0.06, seat.wheel.y - 0.01, s * 0.14]], 0.062, 0.036), sleeve);
    add(blob(seat.wheel.x - 0.035, seat.wheel.y + 0.005, s * 0.137, 0.042, 0.05, 0.034, 10), '#131417'); // gloves round the grips
    add(tube([[hx - 0.04, 0.6, s * 0.085], [hx + 0.08, 0.585, s * 0.08], [hx + 0.14, 0.5, s * 0.05]], 0.021, 0.021, 6), '#c9a21c'); // shoulder belts
  }
  const body = new THREE.Mesh(mergeGeometries(parts), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.82 }));
  body.name = 'driver'; group.add(body); group.userData.helmet = helmet;
  return group;
}
