// Race cars: a stand-in built from primitives in team colours, used until (or if) the real model loads. Local frame: +X forward, +Y up, origin on the ground at the car centre.
import * as THREE from 'three';

const TYRE = { SOFT: 0xe10600, MEDIUM: 0xffd400, HARD: 0xf0f0f0, INTERMEDIATE: 0x3ab54a, WET: 0x0067ad };
const WHEEL_R = 0.36;

function numberTexture(num, color) {
  const c = document.createElement('canvas'); c.width = 128; c.height = 64;
  const g = c.getContext('2d'); g.fillStyle = color; g.fillRect(0, 0, 128, 64);
  g.fillStyle = '#fff'; g.font = 'bold 48px system-ui, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(String(num), 64, 34);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}

export function makeStandInCar(driver) {
  const car = new THREE.Group();
  const paint = new THREE.MeshPhysicalMaterial({ color: driver.color, metalness: 0.4, roughness: 0.28, clearcoat: 1, clearcoatRoughness: 0.08 });
  const carbon = new THREE.MeshStandardMaterial({ color: 0x15161a, metalness: 0.3, roughness: 0.45 });
  const add = (geo, mat, x, y, z, rx = 0, ry = 0, rz = 0) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.rotation.set(rx, ry, rz); m.castShadow = true; car.add(m); return m; };

  add(new THREE.BoxGeometry(4.2, 0.06, 1.0), carbon, 0.1, 0.06, 0);
  add(new THREE.BoxGeometry(3.4, 0.05, 1.6), carbon, -0.2, 0.08, 0);
  const tub = new THREE.CylinderGeometry(0.28, 0.42, 3.2, 8, 1); tub.rotateZ(Math.PI / 2); tub.scale(1, 0.85, 1.1);
  add(tub, paint, 0.9, 0.42, 0);
  const nose = new THREE.ConeGeometry(0.28, 1.3, 8); nose.rotateZ(-Math.PI / 2); nose.scale(1, 0.55, 1);
  add(nose, paint, 2.95, 0.3, 0);
  for (const s of [1, -1]) add(new THREE.BoxGeometry(1.7, 0.42, 0.42), paint, -0.25, 0.34, s * 0.55);
  const cover = new THREE.CylinderGeometry(0.12, 0.34, 1.9, 8); cover.rotateZ(Math.PI / 2); cover.scale(1, 1.6, 0.9);
  add(cover, paint, -1.05, 0.62, 0);
  add(new THREE.BoxGeometry(0.5, 0.3, 0.26), carbon, -0.05, 0.98, 0);
  add(new THREE.SphereGeometry(0.15, 12, 10), new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.3 }), 0.35, 0.74, 0);
  const halo = new THREE.TorusGeometry(0.32, 0.035, 6, 16, Math.PI); halo.rotateX(Math.PI / 2); halo.rotateY(Math.PI / 2);
  add(halo, carbon, 0.45, 0.86, 0);
  add(new THREE.CylinderGeometry(0.03, 0.03, 0.3, 6), carbon, 0.77, 0.73, 0, 0, 0, -0.5);
  add(new THREE.BoxGeometry(0.55, 0.04, 1.95), paint, 3.35, 0.14, 0);
  add(new THREE.BoxGeometry(0.35, 0.04, 1.9), carbon, 3.25, 0.24, 0, 0, 0, 0.2);
  for (const s of [1, -1]) add(new THREE.BoxGeometry(0.7, 0.32, 0.03), paint, 3.3, 0.2, s * 0.98);
  add(new THREE.BoxGeometry(0.5, 0.05, 1.05), paint, -2.35, 0.95, 0, 0, 0, 0.12);
  add(new THREE.BoxGeometry(0.4, 0.04, 1.05), carbon, -2.25, 0.82, 0, 0, 0, 0.08);
  for (const s of [1, -1]) add(new THREE.BoxGeometry(0.8, 0.75, 0.03), paint, -2.3, 0.62, s * 0.53);
  const num = new THREE.Mesh(new THREE.PlaneGeometry(0.5, 0.25), new THREE.MeshStandardMaterial({ map: numberTexture(driver.number, driver.color), roughness: 0.4 }));
  num.rotation.set(-Math.PI / 2, 0, -Math.PI / 2); num.position.set(2.4, 0.47, 0); car.add(num);

  const tyreGeo = new THREE.CylinderGeometry(WHEEL_R, WHEEL_R, 0.38, 24); tyreGeo.rotateX(Math.PI / 2);
  const rearGeo = new THREE.CylinderGeometry(WHEEL_R, WHEEL_R, 0.42, 24); rearGeo.rotateX(Math.PI / 2);
  const tyreMat = new THREE.MeshStandardMaterial({ color: 0x111111, roughness: 0.85 });
  const stripeMat = new THREE.MeshStandardMaterial({ color: TYRE.MEDIUM, roughness: 0.6 });
  const rimMat = new THREE.MeshStandardMaterial({ color: 0x2a2a2a, metalness: 0.8, roughness: 0.3 });
  const discMat = new THREE.MeshStandardMaterial({ color: 0x331a10, emissive: 0xff4a10, emissiveIntensity: 0 });
  const wheels = [], steer = [];
  for (const [x, s, geo] of [[2.0, 1, tyreGeo], [2.0, -1, tyreGeo], [-1.6, 1, rearGeo], [-1.6, -1, rearGeo]]) {
    const pivot = new THREE.Group(); pivot.position.set(x, WHEEL_R, s * 0.8); car.add(pivot);
    const wheel = new THREE.Group(); pivot.add(wheel);
    const tyre = new THREE.Mesh(geo, tyreMat); tyre.castShadow = true; wheel.add(tyre);
    const stripe = new THREE.Mesh(new THREE.TorusGeometry(WHEEL_R * 0.78, 0.015, 4, 24), stripeMat); stripe.position.z = s * 0.2; wheel.add(stripe);
    const rim = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.22, 0.02, 12), rimMat); rim.rotation.x = Math.PI / 2; rim.position.z = s * 0.2; wheel.add(rim);
    const spoke = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.05, 0.03), rimMat); spoke.position.z = s * 0.205; wheel.add(spoke);
    const disc = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.16, 0.03, 12), discMat); disc.rotation.x = Math.PI / 2; disc.position.z = s * 0.1; pivot.add(disc);
    wheels.push(wheel); if (x > 0) steer.push(pivot);
  }
  car.userData = { wheels, steer, stripeMat, discMat, paint, rearLight: addRearLights(car, -2.62, 0.95) };
  return car;
}

// 2026 rear lights: one on the crash structure and one on each rear-wing end plate. They flash fast while
// the car harvests energy (off the throttle or braking at speed) to warn whoever is following.
export function addRearLights(car, rearX, wingTopY) {
  const mat = new THREE.MeshStandardMaterial({ color: 0x220000, emissive: 0xff1208, emissiveIntensity: 0 });
  const light = (w, h, d, y, z) => { const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat); m.position.set(rearX, y, z); car.add(m); };
  light(0.03, 0.07, 0.16, 0.45, 0);
  for (const s of [1, -1]) light(0.03, 0.22, 0.025, wingTopY - 0.2, s * 0.53);
  return mat;
}
const harvesting = (speedKmh, throttle, brake) => speedKmh > 60 && (throttle < 15 || brake > 50);

// Wheel spin, steering, brake glow, rear lights and tyre compound for the current frame.
export function updateCar(car, speedKmh, brake, dtSeconds, yawRate, compound, throttle = 100, time = 0) {
  const u = car.userData, v = speedKmh / 3.6;
  for (const w of u.wheels) w.rotation.z -= (v / WHEEL_R) * dtSeconds;
  const steerAngle = Math.max(-0.4, Math.min(0.4, (yawRate * 3.6) / Math.max(5, v))); // bicycle model, 3.6 m wheelbase
  // Hands on a wheel move smoothly; the quarter-second data does not.
  u.steerNow = (u.steerNow ?? 0) + (steerAngle - (u.steerNow ?? 0)) * (1 - Math.exp(-dtSeconds / 0.12));
  for (const p of u.steer) p.rotation.y = u.steerNow;
  u.discMat.emissiveIntensity += ((brake > 50 ? 2.5 : 0) - u.discMat.emissiveIntensity) * Math.min(1, dtSeconds * 3);
  if (u.rearLight) u.rearLight.emissiveIntensity = harvesting(speedKmh, throttle, brake) && (time * 8) % 1 < 0.5 ? 6 : 0;
  if (u.stripeMat && compound && TYRE[compound] !== undefined) u.stripeMat.color.setHex(TYRE[compound]);
}
