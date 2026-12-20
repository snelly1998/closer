/*
 * CLOSER — 3D ballpark renderer (Three.js).
 *
 * Units are feet. Home plate's front edge sits at z = 0, the pitcher's rubber at z = -60,
 * +x is the first-base side (the catcher's right), +y is up. The camera sits behind the plate.
 *
 * ui.js owns the game; every frame it hands this module a plain state object and we draw it.
 * If WebGL is missing or anything here fails, Field3D.ready stays false and ui.js says why over the field.
 */
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

const C = window.CLOSER;
const V3 = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const ease = (t) => t * t * (3 - 2 * t);
const lerp = (a, b, t) => a + (b - a) * t;

const PLATE_HALF = 0.708; // half of a 17-inch plate
// the average hitter's zone; each hitter's is scaled by his size (s.zoneH) every frame
const ZONE_MID0 = 2.55, ZONE_HALF_H0 = 0.95;
let ZONE_MID = ZONE_MID0, ZONE_HALF_H = ZONE_HALF_H0;
const RUBBER_Z = -60;
const MOUND_H = 0.83;
const DELIVERY_MS = 420;
// phones and tablets get lighter textures, shadows and effects so the GPU doesn't run out of memory
/*
 * Graphics tiers. 'high' is the full PC look. 'light' is for phones: no shadows,
 * no bump maps, no antialiasing, smaller textures, a thinner crowd. The player can
 * pick a tier on the title screen; 'auto' picks by device and steps down to light
 * by itself if the last start crashed the GPU.
 */
const store = {
  get: (k) => { try { return localStorage.getItem(k); } catch (e) { return null; } },
  set: (k, v) => { try { if (v == null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch (e) { /* blocked */ } },
};
const TIERS = ['high', 'light']; // light is the floor: there is no 2D view to fall back to
const IS_PHONE = (window.matchMedia && matchMedia('(pointer: coarse)').matches) || Math.min(screen.width, screen.height) < 820;
const GFX_PREF = store.get('closer.gfx') || 'auto';
let TIER = GFX_PREF !== 'auto' ? GFX_PREF : store.get('closer.gfx.auto') || (IS_PHONE ? 'light' : 'high');
if (!TIERS.includes(TIER)) TIER = IS_PHONE ? 'light' : 'high';
// a start that never finished means the GPU fell over: go one step lighter. That goes for
// a hand-picked Full 3D too: another crash would get the site's 3D blocked by Chrome.
if (store.get('closer.gfx.boot')) {
  TIER = TIERS[Math.min(TIERS.length - 1, TIERS.indexOf(TIER) + 1)];
  if (GFX_PREF === 'auto') store.set('closer.gfx.auto', TIER);
  else store.set('closer.gfx', TIER);
}
const LOW = TIER !== 'high';
// Full 3D on a phone keeps the look but not the desktop-sized buffers that run a phone GPU out of memory
const PHONE_HIGH = !LOW && IS_PHONE;

const zoneToWorld = (x, y, z = 0) => V3(x * PLATE_HALF, ZONE_MID + y * ZONE_HALF_H, z);
// the outfield wall: this game's ballpark (C.Parks), or a plain 330-375-400 park until one is set
let PARK = null;
const DEG = 180 / Math.PI;
const wallR = (theta) => (PARK && C.Parks ? C.Parks.wallDist(PARK, theta * DEG) : 330 + 70 * Math.cos(2 * theta));
const wallH = (theta) => (PARK && C.Parks ? C.Parks.wallHeight(PARK, theta * DEG) : 10);
// the stands sit higher behind a tall wall (smoothed so the rows don't jump)
const liftAt = (theta) => {
  let sum = 0;
  for (let k = -4; k <= 4; k++) sum += Math.max(0, wallH(clamp(theta + k * 0.035, -Math.PI / 4, Math.PI / 4)) - 10);
  return sum / 9;
};
const BASES = { first: V3(63.6, 0, -63.6), second: V3(0, 0, -127.3), third: V3(-63.6, 0, -63.6) };

/* ---------------- textures ---------------- */

function makeCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

function tex(canvas, { srgb = true, repeat = null, aniso = 8 } = {}) {
  const t = new THREE.CanvasTexture(canvas);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = aniso;
  if (repeat) {
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(repeat[0], repeat[1]);
  }
  return t;
}

// value noise for grass blades / dirt grain, tileable
function noiseCanvas(size, { base = 128, amp = 60, blobs = 0, seed = 1 } = {}) {
  const rng = C.makeRng(seed);
  const c = makeCanvas(size, size);
  const g = c.getContext('2d');
  const img = g.createImageData(size, size);
  for (let i = 0; i < size * size; i++) {
    const v = clamp(base + (rng() - 0.5) * 2 * amp, 0, 255);
    img.data[i * 4] = img.data[i * 4 + 1] = img.data[i * 4 + 2] = v;
    img.data[i * 4 + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  for (let i = 0; i < blobs; i++) {
    const x = rng() * size;
    const y = rng() * size;
    const r = 1 + rng() * 4;
    g.fillStyle = `rgba(${rng() < 0.5 ? '0,0,0' : '255,255,255'},${0.08 + rng() * 0.15})`;
    for (const dx of [-size, 0, size]) for (const dy of [-size, 0, size]) {
      g.beginPath();
      g.arc(x + dx, y + dy, r, 0, Math.PI * 2);
      g.fill();
    }
  }
  return c;
}

// the whole playing field painted top-down: x -450..450, z -600..50
const FIELD_X0 = -450, FIELD_W = 900, FIELD_Z0 = -600, FIELD_D = 650;

function fieldCanvas() {
  const CW = LOW ? 1024 : PHONE_HIGH ? 2048 : 4096, CH = Math.round((CW * FIELD_D) / FIELD_W);
  const c = makeCanvas(CW, CH);
  const g = c.getContext('2d');
  const sx = CW / FIELD_W, sz = CH / FIELD_D;
  g.setTransform(sx, 0, 0, sz, -FIELD_X0 * sx, -FIELD_Z0 * sz);
  const rng = C.makeRng(11);

  // grass with mowing bands that run across the view, and a faint diagonal crosscut
  g.fillStyle = '#3b7a2e';
  g.fillRect(FIELD_X0, FIELD_Z0, FIELD_W, FIELD_D);
  for (let z = 50, i = 0; z > FIELD_Z0; z -= 16, i++) {
    g.fillStyle = i % 2 ? 'rgba(255,255,230,.07)' : 'rgba(0,20,0,.08)';
    g.fillRect(FIELD_X0, z - 16, FIELD_W, 16);
  }
  g.save();
  g.rotate(Math.PI / 4);
  for (let x = -900, i = 0; x < 900; x += 22, i++) {
    g.fillStyle = i % 2 ? 'rgba(255,255,255,.025)' : 'rgba(0,0,0,.025)';
    g.fillRect(x, -900, 22, 1800);
  }
  g.restore();

  const DIRT = '#9a6a43';
  const dirtNoise = () => {
    for (let i = 0; i < 14000; i++) {
      g.fillStyle = rng() < 0.5 ? 'rgba(60,35,18,.18)' : 'rgba(255,225,190,.12)';
      g.fillRect(FIELD_X0 + rng() * FIELD_W, FIELD_Z0 + rng() * FIELD_D, 0.6 + rng() * 1.2, 0.6 + rng() * 1.2);
    }
  };

  // warning track inside the wall
  g.save();
  g.beginPath();
  for (let a = -50; a <= 50; a += 1) {
    const t = (a * Math.PI) / 180;
    const r = wallR(clamp(t, -Math.PI / 4, Math.PI / 4)) + 2;
    g.lineTo(r * Math.sin(t), -r * Math.cos(t));
  }
  for (let a = 50; a >= -50; a -= 1) {
    const t = (a * Math.PI) / 180;
    const r = wallR(clamp(t, -Math.PI / 4, Math.PI / 4)) - 15;
    g.lineTo(r * Math.sin(t), -r * Math.cos(t));
  }
  g.closePath();
  g.fillStyle = '#7d5638';
  g.fill();
  g.clip();
  dirtNoise();
  g.restore();

  // infield dirt: the 95-foot arc around the rubber, inside fair territory and a little beyond
  g.save();
  g.beginPath();
  g.moveTo(0, 6);
  g.lineTo(-80, -74);
  g.arc(0, RUBBER_Z, 95, Math.PI + 0.28, -0.28 + Math.PI * 2, false);
  g.lineTo(80, -74);
  g.closePath();
  g.fillStyle = DIRT;
  g.fill();
  g.clip();
  dirtNoise();
  g.restore();

  // infield grass: the diamond inside the base paths
  const inset = 5.5;
  g.beginPath();
  g.moveTo(0, -inset * 1.6);
  g.lineTo(63.6 - inset * 1.4, -63.6);
  g.lineTo(0, -127.3 + inset * 1.6);
  g.lineTo(-63.6 + inset * 1.4, -63.6);
  g.closePath();
  g.fillStyle = '#3e7f30';
  g.fill();
  g.save();
  g.clip();
  for (let z = 0, i = 0; z > -130; z -= 8, i++) {
    g.fillStyle = i % 2 ? 'rgba(255,255,230,.07)' : 'rgba(0,20,0,.07)';
    g.fillRect(-70, z - 8, 140, 8);
  }
  g.restore();

  // cutouts around home, the mound and the bases
  const dirtCircle = (x, z, r) => {
    g.beginPath();
    g.arc(x, z, r, 0, Math.PI * 2);
    g.fillStyle = DIRT;
    g.fill();
  };
  dirtCircle(0, -0.5, 13);
  dirtCircle(0, -59, 9);
  dirtCircle(63.6, -63.6, 7);
  dirtCircle(-63.6, -63.6, 7);
  dirtCircle(0, -127.3, 6);
  // home to first and third paths are dirt in this park
  g.strokeStyle = DIRT;
  g.lineWidth = 6;
  g.beginPath();
  g.moveTo(0, 0); g.lineTo(63.6, -63.6);
  g.moveTo(0, 0); g.lineTo(-63.6, -63.6);
  g.stroke();

  // chalk foul lines
  g.strokeStyle = 'rgba(250,250,245,.95)';
  g.lineWidth = 0.4;
  g.beginPath();
  g.moveTo(1, -1); g.lineTo(240, -240);
  g.moveTo(-1, -1); g.lineTo(-240, -240);
  g.stroke();
  // coaches' boxes
  g.lineWidth = 0.3;
  g.strokeRect(78, -50, 6, 20);
  g.strokeRect(-84, -50, 6, 20);
  // on-deck circles
  g.fillStyle = 'rgba(30,60,30,.9)';
  g.beginPath(); g.arc(-38, 12, 2.6, 0, Math.PI * 2); g.fill();
  g.beginPath(); g.arc(38, 12, 2.6, 0, Math.PI * 2); g.fill();
  return c;
}

// high-resolution dirt and chalk right around home plate (30 x 30 ft)
function homeDecalCanvas() {
  const S = LOW ? 512 : 2048;
  const c = makeCanvas(S, S);
  const g = c.getContext('2d');
  const k = S / 30;
  g.setTransform(k, 0, 0, k, 15 * k, 15 * k); // centre at (0, 0)
  const rng = C.makeRng(5);
  const grad = g.createRadialGradient(0, 0.5, 9, 0, 0.5, 13.2);
  grad.addColorStop(0, '#9a6a43');
  grad.addColorStop(0.97, '#93653f');
  grad.addColorStop(1, 'rgba(147,101,63,0)');
  g.fillStyle = grad;
  g.beginPath();
  g.arc(0, 0.5, 13.2, 0, Math.PI * 2);
  g.fill();
  g.save();
  g.beginPath();
  g.arc(0, 0.5, 12.9, 0, Math.PI * 2);
  g.clip();
  for (let i = 0; i < 60000; i++) {
    g.fillStyle = rng() < 0.55 ? `rgba(60,35,18,${0.08 + rng() * 0.2})` : `rgba(255,228,195,${0.05 + rng() * 0.12})`;
    const s = 0.02 + rng() * 0.07;
    g.fillRect(-13 + rng() * 26, -12.5 + rng() * 26, s, s);
  }
  // scuffed dirt where hitters dig in
  for (const side of [-1, 1]) {
    for (let i = 0; i < 40; i++) {
      g.fillStyle = `rgba(70,40,20,${0.05 + rng() * 0.08})`;
      g.beginPath();
      g.ellipse(side * (2.9 + (rng() - 0.5) * 1.2), 0.5 + (rng() - 0.5) * 3, 0.3 + rng() * 0.5, 0.2 + rng() * 0.4, rng() * 3, 0, Math.PI * 2);
      g.fill();
    }
  }
  g.restore();
  // batter's boxes: 4 x 6 ft, 6 inches off the plate
  g.strokeStyle = 'rgba(248,248,242,.92)';
  g.lineWidth = 0.28;
  const zc = 0.7;
  g.strokeRect(PLATE_HALF + 0.5, zc - 3, 4, 6);
  g.strokeRect(-PLATE_HALF - 0.5 - 4, zc - 3, 4, 6);
  // catcher's box
  g.beginPath();
  g.moveTo(-1.79, zc + 3); g.lineTo(-1.79, zc + 3 + 8); g.lineTo(1.79, zc + 3 + 8); g.lineTo(1.79, zc + 3);
  g.stroke();
  // foul lines meet the boxes
  g.beginPath();
  g.moveTo(PLATE_HALF + 4.5, zc - 3); g.lineTo(12, -9.6);
  g.moveTo(-PLATE_HALF - 4.5, zc - 3); g.lineTo(-12, -9.6);
  g.stroke();
  return c;
}

function wallCanvas() {
  const c = makeCanvas(LOW ? 2048 : 4096, 128);
  const g = c.getContext('2d');
  g.fillStyle = '#0f3a2b';
  g.fillRect(0, 0, 4096, 128);
  for (let x = 0; x < 4096; x += 64) {
    g.fillStyle = 'rgba(0,0,0,.18)';
    g.fillRect(x, 0, 2, 128);
  }
  g.fillStyle = '#f2c230';
  g.fillRect(0, 0, 4096, 10);
  g.fillStyle = 'rgba(255,255,255,.92)';
  g.font = 'bold 72px Arial, sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  // u runs left field to right field; the distances painted on the wall are this park's
  const W = c.width;
  g.setTransform(W / 4096, 0, 0, 1, 0, 0);
  const d = PARK ? PARK.dist : [330, 375, 400, 375, 330];
  const marks = [[0.035, d[0]], [0.25, d[1]], [0.75, d[3]], [0.965, d[4]]];
  if (PARK && PARK.deep) marks.push([(PARK.deep[0] + 45) / 90, PARK.deep[1]]);
  marks.forEach(([u, n]) => g.fillText(String(n), u * 4096, 72));
  // batter's eye in dead centre
  g.fillStyle = '#081a14';
  g.fillRect(4096 * 0.46, 10, 4096 * 0.08, 118);
  g.fillStyle = 'rgba(255,255,255,.92)';
  g.fillText(String(d[2]), 4096 * 0.5, 72);
  return c;
}

function skyMaterial() {
  return new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: {},
    vertexShader: 'varying vec3 vP; void main(){ vP = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
    fragmentShader:
      'varying vec3 vP; void main(){ float h = clamp(vP.y, 0.0, 1.0);' +
      ' vec3 top = vec3(0.004,0.008,0.025); vec3 glow = vec3(0.10,0.13,0.20);' +
      ' vec3 col = mix(glow, top, pow(h, 0.35)); gl_FragColor = vec4(col, 1.0); }',
  });
}

/* ---------------- players ---------------- */

const SKIN = ['#e0b394', '#c99572', '#a8734f', '#7d5137', '#5b3a28'];

function makeFigure({ jersey, accent, helmet = false, glove = false, skin }) {
  const root = new THREE.Group();
  const mats = {
    jersey: new THREE.MeshStandardMaterial({ color: jersey, roughness: 0.82 }),
    accent: new THREE.MeshStandardMaterial({ color: accent, roughness: 0.7 }),
    skin: new THREE.MeshStandardMaterial({ color: skin, roughness: 0.55 }),
    shoe: new THREE.MeshStandardMaterial({ color: '#111318', roughness: 0.35 }),
    cap: helmet && !LOW
      ? new THREE.MeshPhysicalMaterial({ color: accent, roughness: 0.25, clearcoat: 1, clearcoatRoughness: 0.15 })
      : new THREE.MeshStandardMaterial({ color: accent, roughness: 0.8 }),
    leather: new THREE.MeshStandardMaterial({ color: '#7a4620', roughness: 0.5 }),
  };
  const add = (geo, mat, parent = root) => {
    const m = new THREE.Mesh(geo, mat);
    m.castShadow = true;
    m.receiveShadow = true;
    parent.add(m);
    return m;
  };

  // torso hangs off the pelvis; head rides on the torso
  const torso = new THREE.Group();
  torso.rotation.order = 'YXZ';
  root.add(torso);
  const chest = add(new THREE.CapsuleGeometry(0.5, 0.85, 8, 20), mats.jersey, torso);
  chest.scale.set(1.12, 1, 0.68);
  chest.position.y = 1.05;
  // the hips turn on their own, so the belt rides with them, not with the chest (hip-shoulder separation)
  const hips = new THREE.Group();
  hips.rotation.order = 'YXZ';
  root.add(hips);
  const belt = add(new THREE.CylinderGeometry(0.5, 0.5, 0.14, 20), mats.accent, hips);
  belt.scale.set(1.08, 1, 0.72);
  belt.position.y = 0.32;
  const neck = add(new THREE.CylinderGeometry(0.15, 0.17, 0.3, 12), mats.skin, torso);
  neck.position.y = 1.95;
  const head = new THREE.Group();
  head.position.y = 2.32;
  torso.add(head);
  add(new THREE.SphereGeometry(0.36, 24, 18), mats.skin, head).scale.set(0.92, 1.05, 1);
  const cap = add(new THREE.SphereGeometry(helmet ? 0.42 : 0.38, 24, 12, 0, Math.PI * 2, 0, Math.PI / 2), mats.cap, head);
  cap.position.y = 0.06;
  const brim = add(new THREE.CylinderGeometry(0.26, 0.26, 0.03, 20, 1, false, -Math.PI / 2, Math.PI), mats.cap, head);
  brim.position.set(0, 0.07, 0.3);
  if (helmet) {
    const flap = add(new THREE.SphereGeometry(0.2, 12, 10), mats.cap, head);
    flap.scale.set(0.5, 1, 1);
    flap.position.set(0.33, -0.05, 0);
  }
  const pelvis = add(new THREE.SphereGeometry(0.47, 20, 14), mats.jersey, hips);
  pelvis.scale.set(1.08, 0.7, 0.78);

  // limbs are two fixed-length capsules each, aimed with two-bone IK every frame
  const seg = (r, len, mat) => {
    const m = add(new THREE.CapsuleGeometry(r, Math.max(0.01, len - 2 * r), 6, 14), mat);
    return { mesh: m, len };
  };
  const limb = (l1, r1, m1, l2, r2, m2) => ({ a: seg(r1, l1, m1), b: seg(r2, l2, m2) });
  const fig = {
    root,
    chest,
    torso,
    head,
    hips,
    pelvis,
    mats,
    armL: limb(1.05, 0.19, mats.jersey, 1.0, 0.15, mats.skin),
    armR: limb(1.05, 0.19, mats.jersey, 1.0, 0.15, mats.skin),
    legL: limb(1.5, 0.27, mats.jersey, 1.5, 0.2, mats.jersey),
    legR: limb(1.5, 0.27, mats.jersey, 1.5, 0.2, mats.jersey),
    handL: add(new THREE.SphereGeometry(0.15, 12, 10), mats.skin),
    handR: add(new THREE.SphereGeometry(0.15, 12, 10), mats.skin),
    footL: add(new THREE.BoxGeometry(0.36, 0.28, 0.95), mats.shoe),
    footR: add(new THREE.BoxGeometry(0.36, 0.28, 0.95), mats.shoe),
    glove: null,
    bat: null,
  };
  fig.socks = [0, 1].map(() => {
    const m = add(new THREE.CylinderGeometry(0.205, 0.19, 0.75, 14), mats.accent);
    return m;
  });
  if (glove) {
    fig.glove = add(new THREE.SphereGeometry(0.36, 16, 12), mats.leather);
    fig.glove.scale.set(0.55, 1, 0.9);
  }
  return fig;
}

function makeBat() {
  const g = new THREE.Group();
  const wood = new THREE.MeshStandardMaterial({ color: '#c9995c', roughness: 0.38 });
  const geo = new THREE.CylinderGeometry(0.11, 0.045, 2.8, 20);
  geo.translate(0, 1.4, 0);
  const m = new THREE.Mesh(geo, wood);
  m.castShadow = true;
  g.add(m);
  const knob = new THREE.Mesh(new THREE.SphereGeometry(0.07, 12, 8), wood);
  g.add(knob);
  const cap = new THREE.Mesh(new THREE.SphereGeometry(0.11, 16, 8, 0, Math.PI * 2, 0, Math.PI / 2), wood);
  cap.position.y = 2.8;
  g.add(cap);
  return g;
}

const _tmpA = V3(), _tmpB = V3(), _tmpD = V3(), _tmpP = V3(), _up = V3(0, 1, 0);

function placeSeg(seg, A, B) {
  seg.mesh.position.copy(A).add(B).multiplyScalar(0.5);
  _tmpD.copy(B).sub(A).normalize();
  seg.mesh.quaternion.setFromUnitVectors(_up, _tmpD);
}

// two-bone IK: from joint A reach toward T, bending toward pole
function solveLimb(limb, A, T, pole) {
  const l1 = limb.a.len, l2 = limb.b.len;
  const d = _tmpD.copy(T).sub(A);
  let dist = d.length();
  const reach = l1 + l2 - 0.02;
  if (dist > reach) { d.setLength(reach); dist = reach; }
  if (dist < 0.15) { d.setLength(0.15); dist = 0.15; }
  const dn = d.clone().normalize();
  const B = A.clone().add(d);
  const a = (l1 * l1 - l2 * l2 + dist * dist) / (2 * dist);
  const h = Math.sqrt(Math.max(0, l1 * l1 - a * a));
  const p = pole.clone().sub(dn.clone().multiplyScalar(pole.dot(dn)));
  if (p.lengthSq() < 1e-6) p.set(0, -1, 0);
  p.normalize();
  const E = A.clone().add(dn.multiplyScalar(a)).add(p.multiplyScalar(h));
  placeSeg(limb.a, A, E);
  placeSeg(limb.b, E, B);
  return B;
}

// pose: P pelvis, yaw (chest heading), hip (pelvis heading), lean, headYaw,
// lh/rh hands, lf/rf feet, all in the figure's own space. Optional:
// tilt (side bend: + drops the left shoulder and lifts the right), le/re (where each elbow points, in the chest's own space),
// heelL/heelR (0 flat .. 1 up on the toe), footL/footR (foot heading), look (a point the eyes follow)
const POSE_DEFAULTS = { tilt: 0, heelL: 0, heelR: 0, le: [0.6, -1, -0.4], re: [-0.6, -1, -0.4] };
const poseVal = (p, k) => (p[k] != null ? p[k] : k === 'footL' || k === 'footR' ? p.hip : POSE_DEFAULTS[k]);
const _q = new THREE.Quaternion(), _e = new THREE.Euler(0, 0, 0, 'YXZ');
function applyPose(fig, pose) {
  const P = V3(...pose.P);
  const tilt = pose.tilt || 0;
  fig.hips.position.copy(P);
  fig.hips.rotation.set((pose.lean || 0) * 0.3, pose.hip, -tilt * 0.3, 'YXZ');
  fig.torso.position.copy(P);
  fig.torso.rotation.set(pose.lean, pose.yaw, -tilt, 'YXZ');
  fig.torso.updateMatrix();
  const m = fig.torso.matrix;
  _q.setFromEuler(_e.set(pose.lean, pose.yaw, -tilt, 'YXZ'));
  // eyes: on a target when there is one (head turns within what a neck can do), else the plain heading
  if (pose.look) {
    const hp = V3(0, 2.32, 0).applyMatrix4(m);
    const d = V3(...pose.look).sub(hp).applyQuaternion(_q.clone().invert());
    const yaw = clamp(Math.atan2(d.x, d.z), -1.55, 1.55);
    const pitch = clamp(Math.atan2(-d.y, Math.hypot(d.x, d.z)), -0.5, 0.75);
    fig.head.rotation.set(pitch, yaw, 0, 'YXZ');
  } else fig.head.rotation.set(0, pose.headYaw || 0, 0, 'YXZ');
  const shL = V3(0.62, 1.62, 0).applyMatrix4(m);
  const shR = V3(-0.62, 1.62, 0).applyMatrix4(m);
  const fwd = V3(Math.sin(pose.yaw), 0, Math.cos(pose.yaw));
  const hipFwd = V3(Math.sin(pose.hip), 0, Math.cos(pose.hip));
  const hipSide = V3(Math.cos(pose.hip), 0, -Math.sin(pose.hip)); // figure's left
  const hipL = P.clone().add(hipSide.clone().multiplyScalar(0.3));
  const hipR = P.clone().sub(hipSide.clone().multiplyScalar(0.3));
  const elbowPoleL = V3(...(pose.le || POSE_DEFAULTS.le)).applyQuaternion(_q);
  const elbowPoleR = V3(...(pose.re || POSE_DEFAULTS.re)).applyQuaternion(_q);
  const hl = solveLimb(fig.armL, shL, V3(...pose.lh), elbowPoleL);
  const hr = solveLimb(fig.armR, shR, V3(...pose.rh), elbowPoleR);
  fig.handL.position.copy(hl);
  fig.handR.position.copy(hr);
  // feet: the heel comes up off the dirt and the foot rolls onto its toe
  const hL = pose.heelL || 0, hR = pose.heelR || 0;
  const ankle = (f, h) => V3(f[0], Math.max(0, f[1]) + 0.14 + h * 0.42, f[2]);
  const kneePole = hipFwd.clone().add(V3(0, 0.1, 0));
  const fl = solveLimb(fig.legL, hipL, ankle(pose.lf, hL), kneePole.clone().add(hipSide.clone().multiplyScalar(0.25)));
  const fr = solveLimb(fig.legR, hipR, ankle(pose.rf, hR), kneePole.clone().sub(hipSide.clone().multiplyScalar(0.25)));
  const footYL = pose.footL != null ? pose.footL : pose.hip, footYR = pose.footR != null ? pose.footR : pose.hip;
  const placeFoot = (foot, at, yaw, h) => {
    const pitch = Math.asin(clamp(h * 0.42 / 0.62, 0, 0.95));
    foot.rotation.set(pitch, yaw, 0, 'YXZ');
    foot.position.copy(at).add(V3(0, 0, 0.25).applyEuler(foot.rotation));
  };
  placeFoot(fig.footL, fl, footYL, hL);
  placeFoot(fig.footR, fr, footYR, hR);
  if (fig.socks) {
    [[fig.legL, fl], [fig.legR, fr]].forEach(([lg, foot], i) => {
      const knee = lg.b.mesh.position.clone().multiplyScalar(2).sub(foot); // shin centre * 2 - ankle
      const sock = fig.socks[i];
      sock.position.copy(foot).lerp(knee, 0.3);
      sock.quaternion.copy(lg.b.mesh.quaternion);
    });
  }
  if (fig.glove) {
    fig.glove.position.copy(hl).add(fwd.clone().multiplyScalar(0.12));
    fig.glove.rotation.y = pose.yaw;
  }
}

// keys either pose leaves out fall back to their defaults, so nothing pops between poses that differ in detail
const poseKeys = (list) => { const ks = new Set(); list.forEach((p) => { for (const k in p) ks.add(k); }); return ks; };
function blendPose(a, b, t) {
  const out = {};
  for (const k of poseKeys([a, b])) {
    const va = poseVal(a, k), vb = poseVal(b, k);
    if (va == null || vb == null) { out[k] = Array.isArray(va || vb) ? (va || vb).slice() : va != null ? va : vb; continue; }
    if (Array.isArray(va)) out[k] = va.map((v, i) => lerp(v, vb[i], t));
    else if (typeof va === 'number') out[k] = lerp(va, vb, t);
  }
  return out;
}

// keyframes through a Catmull-Rom spline: keeps its speed through every key (a swing shouldn't stop at each one)
function spline(keys, t) {
  if (t <= keys[0][0]) return blendPose(keys[0][1], keys[0][1], 0);
  const n = keys.length;
  if (t >= keys[n - 1][0]) return blendPose(keys[n - 1][1], keys[n - 1][1], 0);
  let i = 1;
  while (t > keys[i][0]) i++;
  const p0 = keys[Math.max(0, i - 2)][1], p1 = keys[i - 1][1], p2 = keys[i][1], p3 = keys[Math.min(n - 1, i + 1)][1];
  const u = (t - keys[i - 1][0]) / (keys[i][0] - keys[i - 1][0]);
  // uneven key spacing: scale the neighbour tangents so a short segment next to a long one doesn't overshoot
  const t0 = keys[Math.max(0, i - 2)][0], t1 = keys[i - 1][0], t2 = keys[i][0], t3 = keys[Math.min(n - 1, i + 1)][0];
  const h = t2 - t1, k1 = i - 2 >= 0 ? h / (t2 - t0) * 2 : 1, k2 = i + 1 < n ? h / (t3 - t1) * 2 : 1;
  const herm = (a, b, c, d) => {
    const m1 = 0.5 * (c - a) * k1, m2 = 0.5 * (d - b) * k2;
    const u2 = u * u, u3 = u2 * u;
    return (2 * u3 - 3 * u2 + 1) * b + (u3 - 2 * u2 + u) * m1 + (-2 * u3 + 3 * u2) * c + (u3 - u2) * m2;
  };
  const out = {};
  for (const k of poseKeys([p1, p2])) {
    const a = poseVal(p0, k), b = poseVal(p1, k), c = poseVal(p2, k), d = poseVal(p3, k);
    if (b == null || c == null) { out[k] = b != null ? b : c; continue; }
    const same = Array.isArray(b) ? b.every((v, j) => v === c[j]) : b === c;
    // a value that holds between two keys (a planted foot) stays put instead of drifting with the curve
    if (same) out[k] = Array.isArray(b) ? b.slice() : b;
    else if (Array.isArray(b)) out[k] = b.map((v, j) => herm(a[j], v, c[j], d[j]));
    else if (typeof b === 'number') out[k] = herm(a, b, c, d);
  }
  return out;
}

// keyframes: [[time, pose], ...] with smoothstep between them
function track(keys, t) {
  if (t <= keys[0][0]) return blendPose(keys[0][1], keys[0][1], 0);
  for (let i = 1; i < keys.length; i++) {
    if (t <= keys[i][0]) {
      const [t0, p0] = keys[i - 1];
      const [t1, p1] = keys[i];
      return blendPose(p0, p1, ease((t - t0) / (t1 - t0)));
    }
  }
  const last = keys[keys.length - 1][1];
  return blendPose(last, last, 0);
}

/* Strikeout celebrations. Each key has a calm version and a huge one; the pressure
   of the moment (amt 0..1) blends between them. Throwing hand is rh, glove is lh. */
const CB = (o) => Object.assign({ P: [0, 3.0, 0], yaw: 0, hip: 0, lean: 0.05, headYaw: 0, lh: [0.75, 3.3, 0.35], rh: [-0.75, 3.3, 0.35], lf: [0.55, 0, 0.1], rf: [-0.55, 0, -0.1] }, o);
const CBX = (o) => CB(Object.assign({ P: [0, 2.4, -0.1], lean: 0.6, lf: [1.3, 0, 0.4], rf: [-1.3, 0, -0.3], lh: [1.1, 2.9, 1.3], rh: [-1.1, 2.9, 1.3] }, o));
const CELEBS = {
  fist: [
    [0, CB({}), CBX({})],
    [0.22, CB({ rh: [-0.85, 5.2, 0.8] }), CBX({ rh: [-1.15, 5.5, 1.7], headYaw: 0.2 })],
    [0.38, CB({ rh: [-0.7, 3.9, 0.55], lean: 0.12 }), CBX({ rh: [-0.55, 2.3, 1.9], lean: 0.75, P: [0, 2.3, -0.1] })],
    [0.52, CB({ rh: [-0.75, 4.1, 0.6] }), CBX({ rh: [-1.1, 5.3, 1.6], lean: 0.5 })],
    [0.66, CB({ rh: [-0.72, 3.95, 0.55], lean: 0.1 }), CBX({ rh: [-0.55, 2.3, 1.9], lean: 0.8, P: [0, 2.25, -0.1] })],
    [1, CB({}), CBX({ lean: 0.4, P: [0, 2.6, -0.1] })],
  ],
  roar: [
    [0, CB({}), CBX({})],
    [0.25, CB({ lh: [1.7, 4.9, 0.4], rh: [-1.7, 4.9, 0.4], lean: -0.05 }), CBX({ lh: [1.5, 3.9, 1.5], rh: [-1.5, 3.9, 1.5], lean: 0.55 })],
    [0.5, CB({ lh: [1.8, 5.2, 0.3], rh: [-1.8, 5.2, 0.3], lean: -0.1 }), CBX({ lh: [1.2, 4.6, 1.2], rh: [-1.2, 4.6, 1.2], lean: 0.35, P: [0, 2.55, -0.1] })],
    [0.75, CB({ lh: [1.7, 5.0, 0.35], rh: [-1.7, 5.0, 0.35], lean: -0.08 }), CBX({ lh: [1.5, 3.8, 1.5], rh: [-1.5, 3.8, 1.5], lean: 0.6 })],
    [1, CB({}), CBX({ lean: 0.3, P: [0, 2.7, -0.1] })],
  ],
  point: [
    [0, CB({}), CB({})],
    [0.25, CB({ rh: [-0.55, 6.5, 0.4] }), CB({ rh: [-0.45, 6.6, 0.2], lh: [0.45, 6.6, 0.2], lean: -0.2, P: [0, 3.0, 0] })],
    [0.45, CB({ rh: [-0.5, 6.55, 0.35] }), CB({ rh: [-0.45, 6.6, 0.2], lh: [0.45, 6.6, 0.2], lean: -0.25, P: [0, 3.35, 0], lf: [0.5, 0.35, 0.1], rf: [-0.5, 0.35, -0.1] })],
    [0.6, CB({ rh: [-0.55, 6.5, 0.4] }), CB({ rh: [-0.45, 6.6, 0.2], lh: [0.45, 6.6, 0.2], lean: -0.2, P: [0, 3.0, 0] })],
    [0.78, CB({ rh: [-0.6, 6.4, 0.45] }), CB({ rh: [-0.45, 6.6, 0.2], lh: [0.45, 6.6, 0.2], lean: -0.25, P: [0, 3.35, 0], lf: [0.5, 0.35, 0.1], rf: [-0.5, 0.35, -0.1] })],
    [1, CB({}), CB({ lean: -0.05 })],
  ],
  glove: [
    [0, CB({ lh: [0.25, 4.3, 0.9] }), CBX({ lh: [0.3, 3.6, 1.8] })],
    [0.2, CB({ lh: [0.25, 4.3, 0.9], rh: [-1.0, 4.5, 0.1] }), CBX({ lh: [0.3, 3.6, 1.8], rh: [-1.3, 4.4, 0.4] })],
    [0.32, CB({ lh: [0.25, 4.3, 0.9], rh: [0.05, 4.3, 0.95] }), CBX({ lh: [0.3, 3.6, 1.8], rh: [0.05, 3.6, 1.85] })],
    [0.46, CB({ lh: [0.25, 4.3, 0.9], rh: [-0.8, 4.4, 0.4] }), CBX({ lh: [0.3, 3.6, 1.8], rh: [-1.3, 4.4, 0.4] })],
    [0.58, CB({ lh: [0.25, 4.3, 0.9], rh: [0.05, 4.3, 0.95] }), CBX({ lh: [0.3, 3.6, 1.8], rh: [0.05, 3.6, 1.85] })],
    [0.72, CB({ lh: [0.25, 4.3, 0.9], rh: [-0.75, 3.4, 0.3] }), CBX({ lh: [0.3, 3.6, 1.8], rh: [-1.3, 4.4, 0.4] })],
    [0.84, CB({ lh: [0.25, 4.3, 0.9], rh: [-0.75, 3.3, 0.3] }), CBX({ lh: [0.3, 3.6, 1.8], rh: [0.05, 3.6, 1.85] })],
    [1, CB({}), CBX({ lean: 0.35, P: [0, 2.65, -0.1] })],
  ],
};
function celebPose(style, amt, t) {
  const K = CELEBS[style] || CELEBS.fist;
  return track(K.map(([k, lo, hi]) => [k, blendPose(lo, hi, amt)]), t);
}
// a plain walk (or jog) for anyone crossing the field; ph is the stride phase in radians
function walkPose(ph, jog) {
  const s = Math.sin(ph), c = Math.cos(ph);
  const st = jog ? 1.1 : 0.75;
  return { P: [0, 2.95 + Math.abs(c) * (jog ? 0.12 : 0.06), 0], yaw: 0, hip: s * 0.12, lean: jog ? 0.18 : 0.06, headYaw: 0,
    lh: [0.75, 3.3 + (jog ? 0.5 : 0), -s * st * 0.6], rh: [-0.75, 3.3 + (jog ? 0.5 : 0), s * st * 0.6],
    lf: [0.32, Math.max(0, c) * (jog ? 0.7 : 0.35), s * st], rf: [-0.32, Math.max(0, -c) * (jog ? 0.7 : 0.35), -s * st] };
}
const moundY = (x, z) => {
  const r = Math.hypot(x, z + 59);
  return r < 2.6 ? MOUND_H : r > 9 ? 0 : MOUND_H * Math.pow(Math.cos(((r - 2.6) / 6.4) * (Math.PI / 2)), 1.4);
};
// the manager's route: in from the first-base side to just in front of the pitcher
const VISIT = { from: V3(26, 0, -36), stop: V3(1.4, 0, -57.6), walkOff: V3(30, 0, -40), jogMs: 2200, talkMs: 1900, backMs: 1700, handMs: 1100, offMs: 2600 };

/* Right-handed pitcher, working from the stretch. +z is toward the plate.
   The delivery runs lift > hands > stride > plant (foot strike) > cock (full layback) > release > thru > finish.
   tilt + drops the glove shoulder; re/le aim the elbows (chest space: +x his left, +y up, +z his front). */
const PITCH = {
  set: { P: [0, 3.0, 0], yaw: -1.45, hip: -1.5, lean: 0.06, headYaw: 1.35, lh: [-0.75, 4.15, 0.12], rh: [-0.78, 4.05, -0.1], lf: [0, 0, 0.75], rf: [0, 0, -0.45] },
  // balance point: knee up, hips coiled a touch away from the plate, hands at the chest
  lift: { P: [0, 3.12, -0.1], yaw: -1.7, hip: -1.75, lean: -0.06, tilt: -0.06, headYaw: 1.5, lh: [-0.65, 4.5, 0.0], rh: [-0.72, 4.4, -0.2], lf: [-0.3, 1.95, 0.1], rf: [0, 0, -0.45], footL: -1.9 },
  // the hips lead toward the plate while the knee comes down and the hands start to split
  hands: { P: [0, 2.92, 0.45], yaw: -1.62, hip: -1.6, lean: 0.0, tilt: -0.05, headYaw: 1.45, lh: [-0.5, 4.3, 0.5], rh: [-0.75, 4.05, -0.1], lf: [-0.05, 1.05, 1.55], rf: [0, 0, -0.45], footL: -1.4 },
  // long stride, still closed: glove arm reaches for the plate, ball hand swings down and back
  stride: { P: [0, 2.6, 1.4], yaw: -1.5, hip: -1.15, lean: 0.02, tilt: -0.05, headYaw: 1.4, lh: [0.1, 4.45, 2.65], rh: [-0.45, 3.15, -0.55], re: [-0.7, 0.4, -0.6], le: [0.9, 0.2, 0.2], lf: [0.25, 0.55, 3.6], rf: [0, 0, -0.42], heelR: 0.15, footL: -0.6 },
  // foot strike: front foot down and closed, hips opening, shoulders still closed, throwing arm up in an L
  plant: { P: [0, 2.6, 1.95], yaw: -1.35, hip: -0.7, lean: 0.06, tilt: -0.05, headYaw: 1.25, lh: [0.4, 4.4, 3.15], rh: [-0.45, 5.2, 0.3], re: [-1, -0.25, -0.35], le: [1, 0.35, 0.2], lf: [0.3, 0, 4.4], rf: [0, 0, -0.3], heelR: 0.45, footL: -0.3 },
  // full layback: the hips are open, the chest whips round, the elbow leads and the ball lags behind the head
  cock: { P: [0, 2.55, 2.35], yaw: -0.8, hip: -0.1, lean: 0.2, tilt: 0.12, headYaw: 0.75, lh: [1.0, 3.9, 3.9], rh: [-0.9, 5.05, 0.75], re: [-1, -0.25, 0.45], le: [0.9, -0.5, 0.2], lf: [0.3, 0, 4.4], rf: [0, 0.05, -0.1], heelR: 0.85, footL: -0.3 },
  // release out front: chest square, trunk bent over a firm front leg, glove shoulder down
  release: { P: [0, 2.52, 2.75], yaw: -0.1, hip: 0.15, lean: 0.55, tilt: 0.3, headYaw: 0.1, lh: [1.1, 3.35, 4.15], rh: [-1.55, 5.0, 4.6], re: [-0.8, -0.6, 0], le: [0.6, -1, 0], lf: [0.3, 0, 4.4], rf: [-0.1, 0.25, 0.55], heelR: 1, footL: -0.3 },
  // the arm runs across the body to the outside of the front knee; the back leg comes up and over
  thru: { P: [0, 2.4, 3.1], yaw: 0.5, hip: 0.45, lean: 1.0, tilt: 0.15, headYaw: -0.2, lh: [0.85, 3.2, 3.3], rh: [0.6, 2.2, 4.4], lf: [0.3, 0, 4.4], rf: [-0.55, 1.4, 1.9], heelR: 0.6, footL: -0.3, footR: 0.6 },
  // back foot lands beside the front one: square to the plate, ready to field
  finish: { P: [0, 2.72, 3.55], yaw: 0.05, hip: 0.05, lean: 0.3, tilt: 0, headYaw: 0, lh: [0.6, 3.55, 4.4], rh: [-0.6, 3.55, 4.35], lf: [0.3, 0, 4.4], rf: [-1.45, 0, 3.85], footL: -0.3, footR: 0.2 },
  // a step back toward the rubber before setting again
  reset: { P: [0, 3.0, 2.0], yaw: -0.9, hip: -0.9, lean: 0.08, headYaw: 0.8, lh: [-0.4, 3.9, 2.4], rh: [-0.9, 3.5, 1.6], lf: [0.15, 0.45, 2.5], rf: [-0.4, 0, 1.4], footR: -1.2 },
  ready: { P: [0, 2.8, 2.9], yaw: 0, hip: 0, lean: 0.25, headYaw: 0, lh: [0.65, 3.6, 3.6], rh: [-0.65, 3.6, 3.6], lf: [0.9, 0, 3.6], rf: [-0.9, 0, 3.0] },
};

/* Delivery styles: changes to the keyframes above, and where the ball comes out (release.rh = rel mirrored).
   plant: the planted front foot; the stride, plant and finish follow it so the foot never slides. */
const DELIVERY = {
  three: { rel: [1.55, 5.0, 4.6], mods: {} },
  // straight over the top: big shoulder tilt, elbow high, finishes over the front knee
  over: { rel: [0.85, 5.75, 4.4], mods: {
    plant: { rh: [-0.35, 5.45, 0.35] },
    cock: { rh: [-0.55, 5.55, 0.8], re: [-0.9, 0.1, 0.45], tilt: 0.3 },
    release: { rh: [-0.85, 5.75, 4.4], lean: 0.6, yaw: -0.05, tilt: 0.6 },
    thru: { rh: [0.35, 2.0, 4.6], lean: 1.1 },
  } },
  // sidearm: flat shoulders, the arm comes round at belt-to-chest height
  side: { rel: [2.4, 3.9, 4.0], mods: {
    stride: { rh: [-0.7, 3.0, -0.5] },
    plant: { rh: [-1.1, 4.4, 0.0], re: [-1, -0.5, -0.4] },
    cock: { rh: [-1.7, 4.2, 0.5], re: [-1, -0.6, 0.3], tilt: -0.05, lean: 0.15 },
    release: { rh: [-2.4, 3.9, 4.0], lean: 0.32, yaw: -0.3, tilt: -0.1, re: [-0.6, -0.9, -0.2] },
    thru: { rh: [1.1, 2.9, 4.1], lean: 0.6, tilt: -0.05 },
  } },
  // submarine: bends deep at the waist, drops the throwing shoulder, knuckles near the dirt
  sub: { rel: [2.3, 1.5, 4.3], plant: [0.35, 0, 4.9], mods: {
    stride: { P: [0, 2.45, 1.5], rh: [-0.6, 2.8, -0.5], lean: 0.25 },
    plant: { P: [0, 2.35, 2.1], rh: [-1.3, 3.3, 0.1], lean: 0.5, tilt: -0.1, re: [-1, -0.6, -0.3] },
    cock: { P: [0, 2.25, 2.4], rh: [-1.9, 2.6, 0.9], lean: 0.75, tilt: -0.25, re: [-0.8, -0.9, 0.1] },
    release: { P: [0, 2.05, 2.9], rh: [-2.3, 1.5, 4.3], lh: [0.85, 2.9, 3.6], lean: 1.05, yaw: -0.45, tilt: -0.3, re: [-0.5, -1, 0] },
    thru: { P: [0, 2.15, 3.3], rh: [1.0, 2.4, 4.4], lean: 1.1, tilt: -0.1 },
  } },
  kick: { rel: [1.55, 5.0, 4.6], ms: 620, mods: {
    lift: { P: [0, 3.3, -0.2], lf: [-0.1, 3.35, 0.45], lh: [-0.5, 5.0, 0.05], rh: [-0.55, 4.9, -0.15], lean: -0.14, tilt: -0.1 },
  } },
  slide: { rel: [1.55, 5.0, 4.6], ms: 400, mods: {
    lift: { P: [0, 3.0, 0.05], lf: [-0.1, 0.65, 0.35], lean: 0.05, yaw: -1.55, hip: -1.6, footL: -1.5 },
    hands: { lf: [0.0, 0.5, 1.6] },
  } },
  // a full stop at the top of the leg lift, then everything fires at once
  hesi: { rel: [1.55, 5.0, 4.6], ms: 820, hold: true, mods: {
    lift: { P: [0, 3.2, -0.15], lf: [-0.25, 2.6, 0.25], lh: [-0.55, 4.8, 0.05], rh: [-0.6, 4.7, -0.2], lean: -0.1 },
  } },
  // sink into the back leg and drive out with a long, low stride
  drop: { rel: [1.55, 4.6, 5.0], ms: 560, plant: [0.3, 0, 5.2], mods: {
    hands: { P: [0, 2.6, 0.5], lf: [-0.1, 0.9, 1.8] },
    stride: { P: [0, 2.3, 1.7] },
    plant: { P: [0, 2.3, 2.3] },
    cock: { P: [0, 2.25, 2.7], rh: [-1.0, 4.75, 1.1] },
    release: { P: [0, 2.22, 3.25], rh: [-1.55, 4.6, 5.0], lean: 0.62 },
    thru: { P: [0, 2.15, 3.6] },
    finish: { P: [0, 2.6, 3.9] },
  } },
  // stay upright, short stride, and come straight over the top with a hard finish
  tall: { rel: [1.0, 5.6, 4.2], ms: 520, plant: [0.3, 0, 3.6], mods: {
    stride: { P: [0, 2.9, 1.1] },
    plant: { P: [0, 2.88, 1.55], rh: [-0.35, 5.5, 0.2] },
    cock: { P: [0, 2.85, 1.85], rh: [-0.6, 5.65, 0.6], re: [-0.9, 0.1, 0.45], tilt: 0.3 },
    release: { P: [0, 2.78, 2.2], rh: [-1.0, 5.6, 4.2], lean: 0.75, yaw: -0.05, tilt: 0.55 },
    thru: { P: [0, 2.6, 2.7], rh: [0.4, 1.9, 4.2], lean: 1.15 },
    finish: { P: [0, 2.85, 2.9] },
  } },
  // step across the body and sling it from a low three-quarter slot
  cross: { rel: [2.0, 4.3, 4.2], ms: 540, plant: [-0.85, 0, 4.2], mods: {
    hands: { lf: [-0.5, 1.1, 1.4] },
    stride: { rh: [-0.55, 3.1, -0.55] },
    plant: { rh: [-0.8, 4.8, 0.1] },
    cock: { rh: [-1.4, 4.6, 0.7], yaw: -1.0, tilt: 0.0 },
    release: { rh: [-2.0, 4.3, 4.2], yaw: -0.35, lean: 0.45, tilt: 0.1 },
    thru: { rh: [0.9, 2.6, 4.2], yaw: 0.6 },
  } },
  // compact, catcher-like arm action: the hand never swings far behind
  short: { rel: [1.45, 5.05, 4.5], ms: 470, mods: {
    hands: { rh: [-0.75, 4.2, -0.2] },
    stride: { rh: [-0.6, 4.5, -0.3], re: [-1, -0.3, -0.2] },
    plant: { rh: [-0.45, 5.15, 0.6] },
    cock: { rh: [-0.85, 5.15, 1.1] },
  } },
};
// when each keyframe hits, as a share of the delivery (release is at 0); after release, in ms
const DELIVERY_KEYS = [[-1, 'lift'], [-0.7, 'hands'], [-0.47, 'stride'], [-0.27, 'plant'], [-0.12, 'cock'], [0, 'release']];
const HOLD_KEYS = [[-1, 'lift'], [-0.5, 'lift'], [-0.37, 'hands'], [-0.26, 'stride'], [-0.15, 'plant'], [-0.065, 'cock'], [0, 'release']];
const AFTER_KEYS = [[150, 'thru'], [430, 'finish']];
function deliveryMs(id) { return (DELIVERY[id] || DELIVERY.three).ms || 520; }
function deliveryPoses(id) {
  const d = DELIVERY[id] || DELIVERY.three;
  const out = {};
  for (const k in PITCH) out[k] = Object.assign({}, PITCH[k], d.mods[k] || {});
  // the front foot lands once and stays planted through the finish
  const pl = d.plant || PITCH.plant.lf;
  ['plant', 'cock', 'release', 'thru', 'finish'].forEach((k) => { out[k].lf = pl.slice(); });
  out.stride.lf = [pl[0] * 0.85, 0.55, pl[2] - 0.8];
  out.finish.rf = [pl[0] - 1.75, 0, pl[2] - 0.55];
  out.release.rh = [-d.rel[0], d.rel[1], d.rel[2]];
  return out;
}
/* Your pitcher's look: skin, hair, facial hair, build, glove and cleats. */
function applyLook(fig, look) {
  look = Object.assign({}, C.DEFAULT_LOOK, look || {});
  const m = fig.mats;
  m.skin.color.set(look.skin);
  m.shoe.color.set(look.cleats);
  m.leather.color.set(look.glove);
  const b = { lean: [1.0, 1, 0.6], average: [1.12, 1, 0.68], big: [1.27, 1.03, 0.82] }[look.build] || [1.12, 1, 0.68];
  fig.chest.scale.set(b[0], b[1], b[2]);
  // jersey number on the back (the broadcast camera sees the pitcher from behind)
  if (fig.numberPlate) { fig.torso.remove(fig.numberPlate); fig.numberPlate.material.map.dispose(); fig.numberPlate.material.dispose(); fig.numberPlate.geometry.dispose(); fig.numberPlate = null; }
  if (look.number != null && look.number !== '') {
    const cv = document.createElement('canvas'); cv.width = 256; cv.height = 192;
    const x = cv.getContext('2d');
    x.font = '900 150px Arial Black, Impact, sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle';
    x.lineWidth = 14; x.strokeStyle = '#ffffff'; x.strokeText(String(look.number), 128, 100);
    x.fillStyle = '#' + fig.mats.accent.color.getHexString(); x.fillText(String(look.number), 128, 100);
    const tex = new THREE.CanvasTexture(cv);
    tex.colorSpace = THREE.SRGBColorSpace;
    const plate = new THREE.Mesh(new THREE.PlaneGeometry(0.62, 0.465), new THREE.MeshStandardMaterial({ map: tex, transparent: true, roughness: 0.85, depthWrite: false }));
    plate.position.set(0, 1.12, -0.5 * b[2] - 0.012);
    plate.rotation.y = Math.PI;
    fig.torso.add(plate);
    fig.numberPlate = plate;
  }
  fig.pelvis.scale.set(b[0] * 0.96, 0.7, b[2] * 1.15);
  if (fig.lookParts) { fig.head.remove(fig.lookParts); fig.lookParts.traverse((o) => o.geometry && o.geometry.dispose()); }
  const g = new THREE.Group();
  const hairMat = new THREE.MeshStandardMaterial({ color: look.hairColor, roughness: 0.9 });
  const add = (geo, mat, x, y, z, sx = 1, sy = 1, sz = 1) => {
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(x, y, z); mesh.scale.set(sx, sy, sz); mesh.castShadow = true; g.add(mesh);
    return mesh;
  };
  // hair shows below the cap at the back and sides (the head faces +z)
  const band = (r, t0, t1) => new THREE.SphereGeometry(r, 20, 8, Math.PI * 0.85, Math.PI * 1.3, Math.PI * t0, Math.PI * t1);
  if (look.hair === 'buzz') add(band(0.372, 0.42, 0.16), hairMat, 0, 0, -0.01);
  if (look.hair === 'short' || look.hair === 'long' || look.hair === 'mullet') add(band(0.385, 0.42, 0.24), hairMat, 0, 0, -0.02);
  if (look.hair === 'long') add(new THREE.CapsuleGeometry(0.2, 0.5, 4, 10), hairMat, 0, -0.42, -0.24, 1.5, 1, 0.6);
  if (look.hair === 'mullet') add(new THREE.CapsuleGeometry(0.17, 0.25, 4, 10), hairMat, 0, -0.38, -0.27, 1.4, 1, 0.55);
  const faceMat = look.facial === 'stubble' ? new THREE.MeshStandardMaterial({ color: look.hairColor, roughness: 1, transparent: true, opacity: 0.35 }) : hairMat;
  if (look.facial === 'beard' || look.facial === 'stubble') {
    add(new THREE.SphereGeometry(0.36, 24, 12, Math.PI * 0.1, Math.PI * 0.8, Math.PI * 0.56, Math.PI * 0.38), faceMat, 0, -0.01, 0.0, 0.96, 1.08, 1.06);
  }
  if (look.facial === 'mustache') add(new THREE.BoxGeometry(0.22, 0.05, 0.06), hairMat, 0, -0.1, 0.355);
  if (look.facial === 'goatee') add(new THREE.SphereGeometry(0.09, 10, 8), hairMat, 0, -0.29, 0.27, 1, 1.3, 0.8);
  fig.head.add(g);
  fig.lookParts = g;
}

/* Right-handed batter. The figure's root sits in the box; +x is toward the plate, -z toward the pitcher.
   Chest space for the elbows: +x his left (toward the pitcher), +z toward the plate. tilt - dips the back shoulder. */
const BAT = {
  // athletic stance: knees bent, feet wide, hands up by the back shoulder, back elbow up, bat at about 45 degrees
  stance: { P: [0, 2.62, 0.02], yaw: 1.5, hip: 1.5, lean: 0.3, tilt: 0.04, headYaw: 1.32, grip: [0.28, 4.75, 0.95], dir: [-0.32, 0.78, 0.54], re: [-0.75, -0.25, -0.55], le: [0.35, -1, 0.35], lf: [0.15, 0, -1.4], rf: [0.1, 0, 1.3], footL: 1.6, footR: 1.45 },
  // load: weight rocks back, hands push back and up, front knee tucks in, the lead heel comes up
  load: { P: [-0.05, 2.64, 0.24], yaw: 1.3, hip: 1.3, lean: 0.33, tilt: 0.06, headYaw: 1.4, grip: [0.15, 4.85, 1.3], dir: [-0.4, 0.74, 0.54], re: [-0.8, -0.1, -0.6], le: [0.4, -1, 0.3], lf: [0.02, 0.32, -1.05], rf: [0.1, 0, 1.3], heelL: 0.6, footL: 1.35, footR: 1.45 },
  // stride: the lead foot lands soft and closed, the hips start to turn but the hands stay back (separation)
  stride: { P: [0, 2.52, -0.1], yaw: 1.35, hip: 1.6, lean: 0.3, tilt: 0.04, headYaw: 1.35, grip: [0.18, 4.75, 1.28], dir: [-0.32, 0.7, 0.64], re: [-0.8, -0.2, -0.55], le: [0.4, -1, 0.3], lf: [0.25, 0, -1.95], rf: [0.1, 0, 1.3], footL: 1.6, footR: 1.5 },
  // launch: hips fire first, the back elbow slots to the hip, the knob leads and the barrel lags flat behind
  launch: { P: [0.04, 2.5, -0.24], yaw: 1.85, hip: 2.35, lean: 0.3, tilt: -0.15, headYaw: 1.0, grip: [0.55, 4.05, 0.7], dir: [0.15, 0.3, 0.94], re: [-0.35, -1, 0.15], le: [0.5, -0.8, 0.3], lf: [0.25, 0, -1.95], rf: [0.12, 0.04, 1.22], heelR: 0.45, footL: 1.65 },
  // contact: front leg firms up, back shoulder dips, back knee drives in on a heel-up back foot, head down on the ball
  contact: { P: [0.08, 2.56, -0.34], yaw: 2.5, hip: 2.95, lean: 0.34, tilt: -0.45, headYaw: 0.5, grip: [0.95, 3.6, -0.1], dir: [1, 0, -0.1], re: [-0.2, -1, 0.3], le: [0.6, -0.8, 0], lf: [0.25, 0, -1.95], rf: [0.18, 0.05, 1.02], heelR: 0.85, footL: 1.85 },
  // extension through the ball, arms long toward the pitcher
  extend: { P: [0.1, 2.6, -0.4], yaw: 3.0, hip: 3.05, lean: 0.22, tilt: -0.25, headYaw: 0.25, grip: [0.7, 3.85, -1.05], dir: [0.25, 0.12, -0.96], re: [-0.3, -1, 0.3], le: [0.6, -1, -0.2], lf: [0.25, 0, -1.95], rf: [0.2, 0.08, 0.92], heelR: 1, footL: 1.9 },
  // finish: bat wrapped over the lead shoulder, chest to the pitcher, back foot pivoted up on its toe
  finish: { P: [0.1, 2.66, -0.45], yaw: 3.6, hip: 3.2, lean: 0.12, tilt: 0.05, headYaw: -0.2, grip: [-0.2, 4.95, -0.6], dir: [-0.62, 0.25, 0.74], re: [-0.2, -0.6, 0.8], le: [0.8, -0.6, 0], lf: [0.25, 0, -1.95], rf: [0.22, 0.12, 0.82], heelR: 1, footL: 1.95, footR: 3.2 },
  // a take: load and stride, then hold up and settle back
  hold: { P: [0, 2.56, -0.08], yaw: 1.42, hip: 1.62, lean: 0.31, tilt: 0.04, headYaw: 1.3, grip: [0.22, 4.72, 1.15], dir: [-0.3, 0.74, 0.6], re: [-0.75, -0.3, -0.55], le: [0.4, -1, 0.3], lf: [0.25, 0, -1.9], rf: [0.1, 0, 1.3], footL: 1.6, footR: 1.5 },
};

const FIELDERS = [
  ['1B', 60, -86], ['2B', 34, -138], ['SS', -36, -136], ['3B', -60, -82],
  ['LF', -138, -248], ['CF', 0, -305], ['RF', 138, -248],
];

/* ---------------- the renderer ---------------- */

const F = {
  ready: false,
  renderer: null, scene: null, camera: null, composer: null, crowds: [],
  // TV broadcast view: a long lens in centre field, a little off-centre so the pitcher doesn't hide the plate
  homeCam: { pos: V3(-7, 17, -190), look: V3(0, 3.1, 0) },
  homeFov: 4.6,
};

// Make the GL context ourselves so a refusal can be retried with gentler
// settings (no MSAA, default GPU, WebGL1) and so we can report Chrome's reason.
function makeContext(canvas) {
  const reasons = [];
  const onErr = (e) => { if (e.statusMessage) reasons.push(e.statusMessage); };
  canvas.addEventListener('webglcontextcreationerror', onErr);
  const tries = [
    ['webgl2', { antialias: !LOW, powerPreference: 'high-performance' }],
    ['webgl2', { antialias: false, powerPreference: 'default' }],
    ['webgl2', { antialias: false, powerPreference: 'low-power', depth: true, stencil: false }],
    ['webgl', { antialias: false, powerPreference: 'default' }],
    ['experimental-webgl', { antialias: false }],
  ];
  let gl = null;
  for (const [type, attrs] of tries) {
    try { gl = canvas.getContext(type, Object.assign({ alpha: false, failIfMajorPerformanceCaveat: false }, attrs)); }
    catch (err) { reasons.push(err.message); }
    if (gl && !gl.isContextLost()) break;
    gl = null;
  }
  canvas.removeEventListener('webglcontextcreationerror', onErr);
  return { gl, reasons };
}

function build(canvas, gl) {
  const renderer = new THREE.WebGLRenderer({ canvas, context: gl, antialias: !LOW });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, LOW ? 1 : PHONE_HIGH ? 1.25 : 1.75));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  renderer.shadowMap.enabled = !LOW;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  F.renderer = renderer;

  const scene = new THREE.Scene();
  scene.fog = new THREE.Fog(0x0b1424, 450, 1600);
  F.scene = scene;

  const camera = new THREE.PerspectiveCamera(F.homeFov, 4 / 3, 0.5, 3000);
  camera.position.copy(F.homeCam.pos);
  camera.lookAt(F.homeCam.look);
  F.camera = camera;
  F.camLook = F.homeCam.look.clone();

  // sky and stars
  const sky = new THREE.Mesh(new THREE.SphereGeometry(2500, 32, 16), skyMaterial());
  scene.add(sky);
  {
    const rng = C.makeRng(3);
    const pts = [];
    for (let i = 0; i < (LOW ? 400 : 1600); i++) {
      const th = rng() * Math.PI * 2;
      const ph = Math.acos(0.15 + rng() * 0.85);
      pts.push(2300 * Math.sin(ph) * Math.cos(th), 2300 * Math.cos(ph), 2300 * Math.sin(ph) * Math.sin(th));
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
    scene.add(new THREE.Points(g, new THREE.PointsMaterial({ color: 0xcfd8ff, size: 2.2, sizeAttenuation: false, fog: false, transparent: true, opacity: 0.7 })));
  }

  // lights: banks behind home plate throw the key light out over the field
  scene.add(new THREE.HemisphereLight(0x9fb4dc, 0x22301c, 0.55));
  const key = new THREE.DirectionalLight(0xfff1dc, 2.6);
  key.position.set(70, 190, 170);
  key.target.position.set(0, 0, -45);
  key.castShadow = !LOW;
  key.shadow.mapSize.set(PHONE_HIGH ? 2048 : 4096, PHONE_HIGH ? 2048 : 4096);
  Object.assign(key.shadow.camera, { left: -120, right: 120, top: 120, bottom: -120, near: 60, far: 520 });
  key.shadow.bias = -0.0003;
  key.shadow.normalBias = 0.03;
  scene.add(key, key.target);
  const fill = new THREE.DirectionalLight(0xdfe8ff, 0.9);
  fill.position.set(-160, 160, -260);
  scene.add(fill);
  const rim = new THREE.DirectionalLight(0xfff4e0, 0.6);
  rim.position.set(-120, 120, 160);
  scene.add(rim);

  // ground
  const grassBump = tex(noiseCanvas(256, { base: 128, amp: 90, seed: 2 }), { srgb: false, repeat: [180, 130] });
  const fieldMat = new THREE.MeshStandardMaterial({ map: tex(fieldCanvas(), { aniso: LOW ? 4 : 16 }), roughness: 0.95, bumpMap: LOW ? null : grassBump, bumpScale: 0.6 });
  F.fieldMat = fieldMat;
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(FIELD_W, FIELD_D), fieldMat);
  ground.rotation.x = -Math.PI / 2;
  ground.position.set(FIELD_X0 + FIELD_W / 2, 0, FIELD_Z0 + FIELD_D / 2);
  ground.receiveShadow = true;
  scene.add(ground);
  const outer = new THREE.Mesh(new THREE.PlaneGeometry(4000, 4000), new THREE.MeshStandardMaterial({ color: 0x0c1410, roughness: 1 }));
  outer.rotation.x = -Math.PI / 2;
  outer.position.y = -0.2;
  scene.add(outer);

  const decal = new THREE.Mesh(
    new THREE.PlaneGeometry(30, 30),
    new THREE.MeshStandardMaterial({ map: tex(homeDecalCanvas(), { aniso: LOW ? 4 : 16 }), transparent: true, roughness: 0.97, depthWrite: false })
  );
  decal.rotation.x = -Math.PI / 2;
  decal.position.set(0, 0.03, 0);
  decal.receiveShadow = true;
  decal.renderOrder = 1;
  scene.add(decal);

  // home plate
  const white = new THREE.MeshStandardMaterial({ color: 0xf4f4ef, roughness: 0.6 });
  {
    const s = new THREE.Shape();
    s.moveTo(-PLATE_HALF, 0); s.lineTo(PLATE_HALF, 0); s.lineTo(PLATE_HALF, -0.708); s.lineTo(0, -1.416); s.lineTo(-PLATE_HALF, -0.708); s.closePath();
    const plate = new THREE.Mesh(new THREE.ExtrudeGeometry(s, { depth: 0.06, bevelEnabled: false }), white);
    plate.rotation.x = Math.PI / 2; // shape's -y becomes +z (toward the catcher)
    plate.position.y = 0.07;
    plate.receiveShadow = true;
    scene.add(plate);
  }

  // mound and rubber
  const dirtMat = new THREE.MeshStandardMaterial({ color: 0x9a6a43, roughness: 1, bumpMap: LOW ? null : tex(noiseCanvas(256, { amp: 70, blobs: 300, seed: 9 }), { srgb: false, repeat: [8, 8] }), bumpScale: 0.8 });
  {
    const prof = [];
    for (let i = 0; i <= 24; i++) {
      const r = (i / 24) * 9;
      const h = r < 2.6 ? MOUND_H : MOUND_H * Math.pow(Math.cos(((r - 2.6) / 6.4) * (Math.PI / 2)), 1.4);
      prof.push(new THREE.Vector2(r, h));
    }
    prof.reverse();
    const mound = new THREE.Mesh(new THREE.LatheGeometry(prof, 48), dirtMat);
    mound.position.set(0, 0.02, -59);
    mound.receiveShadow = true;
    scene.add(mound);
    const rubber = new THREE.Mesh(new THREE.BoxGeometry(2, 0.12, 0.5), white);
    rubber.position.set(0, MOUND_H + 0.04, RUBBER_Z);
    scene.add(rubber);
  }
  // bases
  for (const k in BASES) {
    const b = new THREE.Mesh(new THREE.BoxGeometry(1.25, 0.25, 1.25), white);
    b.position.copy(BASES[k]).setY(0.13);
    b.rotation.y = Math.PI / 4;
    b.castShadow = b.receiveShadow = true;
    scene.add(b);
  }

  F.parkGroup = new THREE.Group();
  scene.add(F.parkGroup);
  buildPark(F.parkGroup);
  buildBackstop(scene);

  // figures
  const us = C.PLAYER_TEAM.color;
  F.pitcher = makeFigure({ jersey: '#f3f3ee', accent: us, glove: true, skin: SKIN[1] });
  scene.add(F.pitcher.root);
  // the rosin bag lies on the back of the mound until you pick it up
  F.rosin = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.14, 0.26), new THREE.MeshStandardMaterial({ color: '#f1efe6', roughness: 0.95 }));
  F.rosin.castShadow = true;
  F.rosinRest = V3(-1.6, MOUND_H + 0.07, RUBBER_Z - 3.2);
  F.rosin.position.copy(F.rosinRest);
  scene.add(F.rosin);
  F.batter = makeFigure({ jersey: '#b4bac4', accent: '#888', helmet: true, skin: SKIN[2] });
  F.bat = makeBat();
  F.batter.root.add(F.bat);
  scene.add(F.batter.root);
  F.catcher = makeFigure({ jersey: '#f3f3ee', accent: us, helmet: true, glove: true, skin: SKIN[3] });
  F.catcher.glove.scale.set(0.95, 1.25, 1.05); // a real catcher's mitt
  F.catcher.mats.leather.color.set('#5a2f12');
  F.catcher.root.position.set(0, 0, 2.9);
  F.catcher.root.rotation.y = Math.PI;
  scene.add(F.catcher.root);
  F.ump = makeFigure({ jersey: '#1d2433', accent: '#0d1018', helmet: true, skin: SKIN[0] });
  F.ump.root.position.set(0, 0, 5.4);
  F.ump.root.rotation.y = Math.PI;
  applyPose(F.ump, { P: [0, 2.35, 0], yaw: 0, hip: 0, lean: 0.55, headYaw: 0, lh: [0.75, 2.2, 0.9], rh: [-0.75, 2.2, 0.9], lf: [1.05, 0, -0.1], rf: [-1.05, 0, -0.1] });
  scene.add(F.ump.root);
  // the manager: team pullover, no glove
  F.manager = makeFigure({ jersey: '#1f2838', accent: us, skin: SKIN[0] });
  F.manager.root.visible = false;
  scene.add(F.manager.root);

  F.fielders = FIELDERS.map(([pos, x, z], i) => {
    const f = makeFigure({ jersey: '#f3f3ee', accent: us, glove: true, skin: SKIN[(i * 2 + 1) % SKIN.length] });
    f.pos = pos;
    f.home = V3(x, 0, z);
    f.root.position.copy(f.home);
    f.root.rotation.y = Math.atan2(-x, -z);
    applyPose(f, PITCH.ready);
    scene.add(f.root);
    return f;
  });
  F.runners = [0, 1, 2, 3].map((i) => {
    const f = makeFigure({ jersey: '#b4bac4', accent: '#888', helmet: true, skin: SKIN[(i + 3) % SKIN.length] });
    f.root.visible = false;
    applyPose(f, { P: [0, 2.8, 0], yaw: 0, hip: 0, lean: 0.35, headYaw: 0, lh: [0.7, 3.3, 0.6], rh: [-0.7, 3.3, 0.6], lf: [1.1, 0, 0], rf: [-1.1, 0, 0] });
    scene.add(f.root);
    return f;
  });

  // the ball, its trail and the catcher's mitt
  const seamCanvas = makeCanvas(256, 128);
  {
    const g = seamCanvas.getContext('2d');
    g.fillStyle = '#f7f6f0';
    g.fillRect(0, 0, 256, 128);
    g.strokeStyle = '#c4212b';
    g.lineWidth = 5;
    g.beginPath();
    for (let x = 0; x <= 256; x += 2) g.lineTo(x, 64 + Math.sin((x / 256) * Math.PI * 4) * 34);
    g.stroke();
  }
  F.ballMat = new THREE.MeshStandardMaterial({ map: tex(seamCanvas), roughness: 0.45 });
  F.ball = new THREE.Mesh(new THREE.SphereGeometry(0.121, 24, 16), F.ballMat);
  F.ball.castShadow = true;
  F.ball.visible = false;
  scene.add(F.ball);
  F.trail = [];
  for (let i = 0; i < 10; i++) {
    const m = new THREE.Mesh(new THREE.SphereGeometry(0.1, 12, 8), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending }));
    m.visible = false;
    scene.add(m);
    F.trail.push(m);
  }
  const mitt = new THREE.Group();
  const leather = new THREE.MeshStandardMaterial({ color: 0x6b3b1a, roughness: 0.5, transparent: true, opacity: 0.6 });
  const pocket = new THREE.MeshStandardMaterial({ color: 0x3e1f0c, roughness: 0.7, transparent: true, opacity: 0.6 });
  const mm = new THREE.Mesh(new THREE.SphereGeometry(0.3, 24, 16), leather);
  mm.scale.set(1, 1.05, 0.45);
  const mp = new THREE.Mesh(new THREE.SphereGeometry(0.18, 20, 12), pocket);
  mp.scale.set(1, 1, 0.3);
  mp.position.z = -0.12;
  mitt.add(mm, mp);
  mitt.visible = false;
  scene.add(mitt);
  F.mitt = mitt;

  // strike zone outline and grid
  {
    const pts = [];
    const x0 = -PLATE_HALF, x1 = PLATE_HALF, y0 = ZONE_MID - ZONE_HALF_H, y1 = ZONE_MID + ZONE_HALF_H;
    pts.push(x0, y0, 0, x1, y0, 0, x1, y0, 0, x1, y1, 0, x1, y1, 0, x0, y1, 0, x0, y1, 0, x0, y0, 0);
    const outline = new THREE.BufferGeometry();
    outline.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
    F.zone = new THREE.LineSegments(outline, new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.75, depthTest: false }));
    F.zone.renderOrder = 10;
    const gpts = [];
    for (let i = 1; i < 3; i++) {
      const x = lerp(x0, x1, i / 3), y = lerp(y0, y1, i / 3);
      gpts.push(x, y0, 0, x, y1, 0, x0, y, 0, x1, y, 0);
    }
    const grid = new THREE.BufferGeometry();
    grid.setAttribute('position', new THREE.Float32BufferAttribute(gpts, 3));
    const gl = new THREE.LineSegments(grid, new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.22, depthTest: false }));
    gl.renderOrder = 10;
    F.zone.add(gl);
    scene.add(F.zone);
  }
  F.reticle = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex(reticleCanvas()), depthTest: false, transparent: true }));
  F.reticle.scale.set(0.5, 0.5, 1);
  F.reticle.renderOrder = 12;
  F.reticle.visible = false;
  scene.add(F.reticle);
  // release timing on the target: a ring that closes in, and the dashed green window it has to land in
  const ringCanvas = (dashed) => {
    const c = makeCanvas(256, 256);
    const g = c.getContext('2d');
    g.strokeStyle = '#fff'; g.lineWidth = dashed ? 12 : 14;
    if (dashed) g.setLineDash([16, 14]);
    g.beginPath(); g.arc(128, 128, 112, 0, Math.PI * 2); g.stroke();
    return c;
  };
  F.pulse = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex(ringCanvas(false)), depthTest: false, transparent: true }));
  F.pulseWin = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex(ringCanvas(true)), depthTest: false, transparent: true, color: 0x51cf66, opacity: 1 }));
  F.pulseFill = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex((() => { const c = makeCanvas(64, 64); const g = c.getContext('2d'); g.fillStyle = '#fff'; g.beginPath(); g.arc(32, 32, 28, 0, Math.PI * 2); g.fill(); return c; })()), depthTest: false, transparent: true, color: 0x51cf66, opacity: 0.3 }));
  [F.pulse, F.pulseWin, F.pulseFill].forEach((sp, i) => { sp.renderOrder = 13 + i; sp.visible = false; scene.add(sp); });
  {
    const g = new THREE.BufferGeometry().setFromPoints([V3(), V3()]);
    F.preview = new THREE.Line(g, new THREE.LineDashedMaterial({ color: 0xffffff, dashSize: 0.08, gapSize: 0.07, transparent: true, opacity: 0.55, depthTest: false }));
    F.preview.renderOrder = 11;
    F.preview.visible = false;
    scene.add(F.preview);
  }
  F.markGroup = new THREE.Group();
  scene.add(F.markGroup);
  F.markKey = '';
  F.markTex = {};

  // post-processing: bloom for the light banks and scoreboard, then tone mapping
  if (!LOW) {
    const rt = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, samples: 4 });
    const composer = new EffectComposer(renderer, rt);
    composer.addPass(new RenderPass(scene, camera));
    F.bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.55, 0.6, 0.92);
    composer.addPass(F.bloom);
    composer.addPass(new OutputPass());
    F.composer = composer;
  }
}

function reticleCanvas() {
  const c = makeCanvas(128, 128);
  const g = c.getContext('2d');
  g.strokeStyle = '#fff';
  g.lineWidth = 6;
  g.beginPath();
  g.arc(64, 64, 34, 0, Math.PI * 2);
  g.moveTo(64, 6); g.lineTo(64, 24); g.moveTo(64, 104); g.lineTo(64, 122);
  g.moveTo(6, 64); g.lineTo(24, 64); g.moveTo(104, 64); g.lineTo(122, 64);
  g.stroke();
  return c;
}

function markTexture(n, color) {
  const key = n + color;
  if (F.markTex[key]) return F.markTex[key];
  const c = makeCanvas(64, 64);
  const g = c.getContext('2d');
  g.fillStyle = color;
  g.beginPath();
  g.arc(32, 32, 28, 0, Math.PI * 2);
  g.fill();
  g.lineWidth = 3;
  g.strokeStyle = 'rgba(0,0,0,.55)';
  g.stroke();
  g.fillStyle = '#071018';
  g.font = 'bold 32px Arial, sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(String(n), 32, 34);
  return (F.markTex[key] = tex(c));
}

// A new ballpark: rebuild the wall, the stands behind it and the warning track for its shape.
function setPark(park) {
  const key = park ? park.key : '';
  if (key === (F.parkKey || '')) return;
  F.parkKey = key;
  PARK = park || null;
  if (F.parkGroup) {
    F.scene.remove(F.parkGroup);
    F.parkGroup.traverse((o) => {
      if (o.geometry) o.geometry.dispose();
      const mats = o.material ? (Array.isArray(o.material) ? o.material : [o.material]) : [];
      mats.forEach((m) => { if (m.map) m.map.dispose(); m.dispose(); });
    });
  }
  F.crowds = F.crowds.filter((c) => !c.park);
  F.parkGroup = new THREE.Group();
  F.scene.add(F.parkGroup);
  buildPark(F.parkGroup);
  if (F.fieldMat) {
    const old = F.fieldMat.map;
    F.fieldMat.map = tex(fieldCanvas(), { aniso: LOW ? 4 : 16 });
    F.fieldMat.needsUpdate = true;
    if (old) old.dispose();
  }
}

function buildPark(scene) {
  const A0 = -Math.PI / 4, A1 = Math.PI / 4;
  // outfield wall
  {
    const N = 180;
    const pos = [], uv = [], idx = [];
    for (let i = 0; i <= N; i++) {
      const t = lerp(A0, A1, i / N);
      const r = wallR(t), H = wallH(t);
      const x = r * Math.sin(t), z = -r * Math.cos(t);
      pos.push(x, 0, z, x, H, z);
      // the painted band is ten feet tall: a short wall squeezes it, a tall one shows plain padding below
      uv.push(i / N, H <= 10 ? 0 : 1 - H / 10, i / N, 1);
      if (i < N) idx.push(i * 2, i * 2 + 2, i * 2 + 1, i * 2 + 1, i * 2 + 2, i * 2 + 3);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex(idx);
    g.computeVertexNormals();
    const wallTex = tex(wallCanvas());
    wallTex.wrapT = THREE.ClampToEdgeWrapping;
    const wall = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ map: wallTex, roughness: 0.9, side: THREE.DoubleSide }));
    wall.receiveShadow = true;
    scene.add(wall);
    // foul poles
    const pole = new THREE.MeshStandardMaterial({ color: 0xf2c230, emissive: 0x3a2c00, roughness: 0.4 });
    for (const s of [-1, 1]) {
      const t = s * Math.PI / 4, r = wallR(t);
      const m = new THREE.Mesh(new THREE.CylinderGeometry(0.4, 0.4, 80, 8), pole);
      m.position.set(r * Math.sin(t), 40, -r * Math.cos(t));
      scene.add(m);
    }
  }

  // grandstand: stepped rows of seats from foul pole to foul pole
  const ROWS = 20, B0 = -0.86, B1 = 0.86;
  const stepPos = [], stepIdx = [];
  const lift = [];
  for (let i = 0; i <= 90; i++) lift.push(liftAt(clamp(lerp(B0, B1, i / 90), A0, A1)));
  const liftT = (t) => lift[Math.round(clamp((t - B0) / (B1 - B0), 0, 1) * 90)];
  const rowGeo = (rIn, rOut, y, yTop) => {
    const N = 90, base = stepPos.length / 3;
    for (let i = 0; i <= N; i++) {
      const t = lerp(B0, B1, i / N);
      const w = wallR(clamp(t, A0, A1));
      const ri = w + rIn, ro = w + rOut, L = lift[i];
      const s = Math.sin(t), c = -Math.cos(t);
      stepPos.push(ri * s, y + L, ri * c, ro * s, y + L, ro * c, ro * s, yTop + L, ro * c);
      if (i < N) {
        const a = base + i * 3, b = a + 3;
        stepIdx.push(a, b, a + 1, a + 1, b, b + 1, a + 1, b + 1, a + 2, a + 2, b + 1, b + 2);
      }
    }
  };
  const seats = [];
  for (let r = 0; r < ROWS; r++) {
    const rIn = 14 + r * 3.3, y = 11 + r * 1.7;
    rowGeo(rIn, rIn + 3.3, y, y + 1.7);
    seats.push({ rIn, y });
  }
  // the front of the stands, from the ground up to the first row
  {
    const N = 90, base = stepPos.length / 3;
    for (let i = 0; i <= N; i++) {
      const t = lerp(B0, B1, i / N), r = wallR(clamp(t, A0, A1)) + 14;
      const s = Math.sin(t), c = -Math.cos(t);
      stepPos.push(r * s, 0, r * c, r * s, 11 + lift[i], r * c, r * s, 11 + lift[i], r * c);
      if (i < N) { const a = base + i * 3, b = a + 3; stepIdx.push(a, b, a + 1, a + 1, b, b + 1); }
    }
  }
  {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(stepPos, 3));
    g.setIndex(stepIdx);
    g.computeVertexNormals();
    scene.add(new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color: 0x2b313d, roughness: 0.95, side: THREE.DoubleSide })));
  }
  // fans
  {
    const rng = C.makeRng(21);
    const tones = ['#e8e4dc', '#1f2a44', '#3bc9db', '#c0392b', '#2d2d2d', '#f1c40f', '#7f8c8d', '#2e86de', '#ffffff', '#145a32', '#6c3483', '#d35400'];
    const items = [];
    for (const row of seats) {
      for (let t = B0 + 0.004; t < B1; ) {
        const w = wallR(clamp(t, A0, A1));
        const r = w + row.rIn + 1.6;
        const step = 2.1 / r;
        if (rng() > (LOW ? 0.7 : 0.12)) items.push([t, r, row.y + liftT(t)]);
        t += step;
      }
    }
    const body = new THREE.BoxGeometry(1.5, 2.3, 1.1);
    body.translate(0, 1.15, 0);
    const mesh = new THREE.InstancedMesh(body, new THREE.MeshStandardMaterial({ roughness: 1 }), items.length);
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), col = new THREE.Color();
    items.forEach(([t, r, y], i) => {
      q.setFromAxisAngle(_up, -t);
      const sc = 0.8 + rng() * 0.35;
      m4.compose(V3(r * Math.sin(t), y, -r * Math.cos(t)), q, V3(sc, sc * (0.85 + rng() * 0.3), sc));
      mesh.setMatrixAt(i, m4);
      col.set(tones[Math.floor(rng() * tones.length)]).multiplyScalar(0.55 + rng() * 0.45);
      mesh.setColorAt(i, col);
    });
    F.crowds.push({ mesh, base: items.map(([t, r, y]) => [t, r, y]), park: true });
    scene.add(mesh);
  }
  // upper facade with a lit ribbon board and light towers
  const topR = 14 + ROWS * 3.3, topY = 11 + ROWS * 1.7;
  {
    const N = 90, pos = [], idx = [], uv = [];
    for (let i = 0; i <= N; i++) {
      const t = lerp(B0, B1, i / N), r = wallR(clamp(t, A0, A1)) + topR, L = lift[i];
      const x = r * Math.sin(t), z = -r * Math.cos(t);
      pos.push(x, topY + L, z, x, topY + 9 + L, z);
      uv.push(i / N, 0, i / N, 1);
      if (i < N) idx.push(i * 2, i * 2 + 2, i * 2 + 1, i * 2 + 1, i * 2 + 2, i * 2 + 3);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex(idx);
    const rc = makeCanvas(2048, 64);
    const rg = rc.getContext('2d');
    rg.fillStyle = '#05080f';
    rg.fillRect(0, 0, 2048, 64);
    rg.fillStyle = '#0e5e6b';
    rg.fillRect(0, 14, 2048, 36);
    rg.fillStyle = '#d9fbff';
    rg.font = 'bold 30px Arial, sans-serif';
    rg.textBaseline = 'middle';
    for (let x = 30; x < 2048; x += 680) rg.fillText('SAVE SITUATION  \u00b7  CLOSER  \u00b7  LAST INNING', x, 33);
    scene.add(new THREE.Mesh(g, new THREE.MeshBasicMaterial({ map: tex(rc), side: THREE.DoubleSide, color: 0xbbbbbb })));
  }
  const towerMat = new THREE.MeshStandardMaterial({ color: 0x1b2230, roughness: 0.6, metalness: 0.4 });
  const lampMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(6, 5.6, 4.6) });
  for (const t of [-0.7, -0.3, 0.3, 0.7]) {
    const r = wallR(clamp(t, A0, A1)) + topR + 8, L = liftT(t);
    const x = r * Math.sin(t), z = -r * Math.cos(t);
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(1.2, 1.8, 76 + L, 8), towerMat);
    pole.position.set(x, (76 + L) / 2, z);
    scene.add(pole);
    const bank = new THREE.Group();
    bank.position.set(x, 80 + L, z);
    bank.rotation.y = -t;
    const frame = new THREE.Mesh(new THREE.BoxGeometry(34, 14, 1.5), towerMat);
    bank.add(frame);
    for (let i = 0; i < 6; i++) for (let j = 0; j < 3; j++) {
      const lamp = new THREE.Mesh(new THREE.PlaneGeometry(4, 3), lampMat);
      lamp.position.set(-13.5 + i * 5.4, -4 + j * 4.2, 0.8);
      bank.add(lamp);
    }
    bank.lookAt(0, 0, 0);
    scene.add(bank);
  }
  // scoreboard in right-centre
  {
    const t = 0.15, r = wallR(clamp(t, A0, A1)) + topR - 10;
    const sb = new THREE.Group();
    sb.position.set(r * Math.sin(t), topY + 15 + liftT(t), -r * Math.cos(t));
    sb.scale.setScalar(0.62);
    sb.lookAt(0, 20, 0);
    const back = new THREE.Mesh(new THREE.BoxGeometry(96, 50, 3), towerMat);
    back.position.z = -1.6;
    sb.add(back);
    F.boardCanvas = makeCanvas(1024, 512);
    F.boardTex = tex(F.boardCanvas);
    const screen = new THREE.Mesh(new THREE.PlaneGeometry(92, 46), new THREE.MeshBasicMaterial({ map: F.boardTex, color: new THREE.Color(1.6, 1.6, 1.6) }));
    sb.add(screen);
    const legs = new THREE.Mesh(new THREE.BoxGeometry(6, 40, 3), towerMat);
    legs.position.y = -45;
    sb.add(legs);
    scene.add(sb);
    F.boardKey = '';
  }
}

// behind home plate: padded backstop wall with ads, then rows of seats full of fans.
// The broadcast camera looks straight at this, so it is the backdrop of every pitch.
function buildBackstop(scene) {
  const R0 = 58, A = 1.25; // radius from home, half-angle either side of straight back
  const at = (r, a, y) => [r * Math.sin(a), y, r * Math.cos(a)];
  // dirt and grass behind the plate, past the field texture
  const apron = new THREE.Mesh(new THREE.CircleGeometry(R0 + 2, 64, Math.PI / 2 - A, 2 * A), new THREE.MeshStandardMaterial({ color: 0x6f8f3a, roughness: 1 }));
  apron.rotation.x = -Math.PI / 2;
  apron.position.y = -0.05;
  scene.add(apron);
  // the wall
  {
    const N = 80, H = 9, pos = [], uv = [], idx = [];
    for (let i = 0; i <= N; i++) {
      const a = lerp(A, -A, i / N);
      pos.push(...at(R0, a, 0), ...at(R0, a, H));
      uv.push(i / N, 0, i / N, 1);
      if (i < N) idx.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex(idx);
    g.computeVertexNormals();
    const c = makeCanvas(4096, 128);
    const x = c.getContext('2d');
    x.fillStyle = '#123a5c'; x.fillRect(0, 0, 4096, 128);
    const ads = ['CLOSER', 'BULLPEN BREWING', 'NINTH INNING', 'SAVE CITY', 'FASTBALL FUEL', 'STRIKE ZONE'];
    x.font = 'bold 50px Arial, sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle';
    for (let i = 0; i < 8; i++) {
      x.fillStyle = i % 2 ? '#0d2c47' : '#164a73';
      x.fillRect(i * 512, 14, 512, 100);
      x.fillStyle = i % 3 === 0 ? '#ffd43b' : '#f1f3f5';
      x.fillText(ads[i % ads.length], i * 512 + 256, 66, 470);
    }
    x.fillStyle = '#e8e8e0'; x.fillRect(0, 0, 4096, 8);
    const wall = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ map: tex(x.canvas), roughness: 0.75, side: THREE.DoubleSide, emissive: 0x0b1a26 }));
    wall.receiveShadow = true;
    scene.add(wall);
  }
  // seating bowl
  const ROWS = 26, pos = [], idx = [], seats = [];
  for (let r = 0; r < ROWS; r++) {
    const rIn = R0 + 2 + r * 3, rOut = rIn + 3, y = 9 + r * 1.6, yT = y + 1.6;
    const N = 70, base = pos.length / 3;
    for (let i = 0; i <= N; i++) {
      const a = lerp(-A, A, i / N);
      pos.push(...at(rIn, a, y), ...at(rOut, a, y), ...at(rOut, a, yT));
      if (i < N) { const p = base + i * 3, q = p + 3; idx.push(p, q, p + 1, p + 1, q, q + 1, p + 1, q + 1, p + 2, p + 2, q + 1, q + 2); }
    }
    seats.push({ r: rIn + 1.4, y });
  }
  {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setIndex(idx);
    g.computeVertexNormals();
    scene.add(new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color: 0x2b313d, roughness: 0.95, side: THREE.DoubleSide })));
  }
  // press box / upper facade across the top
  {
    const rT = R0 + 2 + ROWS * 3, yT = 9 + ROWS * 1.6;
    const g = new THREE.CylinderGeometry(rT, rT, 14, 64, 1, true, -A, 2 * A);
    const m = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color: 0x1b2230, roughness: 0.7, side: THREE.DoubleSide, emissive: 0x111822 }));
    m.position.y = yT + 7;
    scene.add(m);
  }
  // fans
  const rng = C.makeRng(77);
  const tones = ['#e8e4dc', '#1f2a44', '#3bc9db', '#c0392b', '#2d2d2d', '#f1c40f', '#7f8c8d', '#2e86de', '#ffffff', '#145a32'];
  const items = [];
  for (const row of seats) for (let a = -A + 0.01; a < A; a += 2.1 / row.r) if (rng() > (LOW ? 0.75 : 0.1)) items.push([a, row.r, row.y]);
  const body = new THREE.CapsuleGeometry(0.62, 1.0, 3, 8);
  body.scale(1.1, 1, 0.75);
  body.translate(0, 1.15, 0);
  const headG = new THREE.SphereGeometry(0.36, 10, 8);
  const mesh = new THREE.InstancedMesh(body, new THREE.MeshStandardMaterial({ roughness: 1 }), items.length);
  const heads = new THREE.InstancedMesh(headG, new THREE.MeshStandardMaterial({ roughness: 0.8 }), items.length);
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), col = new THREE.Color();
  const headBase = [];
  items.forEach(([a, r, y], i) => {
    q.setFromAxisAngle(_up, a);
    const sc = 0.85 + rng() * 0.25, h = sc * (0.9 + rng() * 0.2);
    const p = V3(...at(r, a, y));
    m4.compose(p, q, V3(sc, h, sc));
    mesh.setMatrixAt(i, m4);
    col.set(tones[Math.floor(rng() * tones.length)]).multiplyScalar(0.55 + rng() * 0.45);
    mesh.setColorAt(i, col);
    const hy = y + 2.45 * h;
    m4.compose(p.setY(hy), q, V3(sc, sc, sc));
    heads.setMatrixAt(i, m4);
    heads.setColorAt(i, col.set(SKIN[Math.floor(rng() * SKIN.length)]));
    headBase.push([a, r, hy]);
  });
  scene.add(mesh, heads);
  F.crowds.push({ mesh, base: items }, { mesh: heads, base: headBase });
}

function drawBoard(b) {
  const key = JSON.stringify(b);
  if (key === F.boardKey) return;
  F.boardKey = key;
  const g = F.boardCanvas.getContext('2d');
  g.fillStyle = '#04070d';
  g.fillRect(0, 0, 1024, 512);
  g.font = 'bold 34px Arial, sans-serif';
  g.textBaseline = 'middle';
  g.fillStyle = '#7f8aa3';
  const inn = b.innings || 9;
  const colX = (i) => 250 + i * Math.min(82, 600 / inn);
  for (let i = 0; i < inn; i++) { g.textAlign = 'center'; g.fillText(String(i + 1), colX(i), 50); }
  g.fillText('R', 900, 50);
  const row = (team, arr, ninth, y) => {
    g.textAlign = 'left';
    g.fillStyle = team.color;
    g.font = 'bold 52px Arial, sans-serif';
    g.fillText(team.abbr, 40, y);
    g.font = 'bold 44px Arial, sans-serif';
    g.textAlign = 'center';
    g.fillStyle = '#f5f2e3';
    arr.forEach((r, i) => g.fillText(String(r), colX(i), y));
    g.fillStyle = '#ffd43b';
    g.fillText(String(ninth), colX(inn - 1), y);
    g.fillText(String(team.runs), 900, y);
  };
  row(b.them, b.lsThem, b.them9, 130);
  row(b.us, b.lsUs, b.us9, 210);
  g.fillStyle = '#1a2335';
  g.fillRect(30, 260, 964, 4);
  g.font = 'bold 40px Arial, sans-serif';
  g.textAlign = 'left';
  const dots = (label, n, max, color, x) => {
    g.fillStyle = '#9aa6bf';
    g.fillText(label, x, 330);
    for (let i = 0; i < max; i++) {
      g.fillStyle = i < n ? color : '#1f293d';
      g.beginPath();
      g.arc(x + 70 + i * 50, 330, 18, 0, Math.PI * 2);
      g.fill();
    }
  };
  dots('B', b.balls, 3, '#51cf66', 40);
  dots('S', b.strikes, 2, '#ffd43b', 300);
  dots('O', b.outs, 2, '#ff6b6b', 520);
  g.textAlign = 'right';
  g.fillStyle = '#f5f2e3';
  g.font = 'bold 76px Arial, sans-serif';
  g.fillText(b.speed ? b.speed + '' : '--', 920, 335);
  g.font = 'bold 30px Arial, sans-serif';
  g.fillStyle = '#9aa6bf';
  g.fillText('MPH', 990, 350);
  g.textAlign = 'left';
  g.font = 'bold 40px Arial, sans-serif';
  g.fillStyle = '#d9fbff';
  g.fillText(b.batter, 40, 430);
  g.fillStyle = '#9aa6bf';
  g.font = '32px Arial, sans-serif';
  g.fillText(b.batterLine, 40, 475);
  F.boardTex.needsUpdate = true;
}

/* ---------- per-frame helpers ---------- */

function releasePoint(hand) {
  const r = (DELIVERY[F.delivery] || DELIVERY.three).rel;
  return V3(-hand * r[0], MOUND_H + r[1], RUBBER_Z + r[2]);
}

// the point where the pitch reaches the catcher's mitt, a little past the zone
const MITT_Z = 1.1;
function catchT(f, hand) {
  const a = pitchPos(f, 0, hand).z, b = pitchPos(f, 1, hand).z;
  return Math.abs(b - a) < 1e-6 ? 1 : (MITT_Z - a) / (b - a);
}
// Real flight: gravity plus a steady push from spin (the pitch's movement), so the path is the
// arc a ball really takes, and it still lands on the spot the engine chose. The grade adds snap:
// a sharp pitch holds its line longer, then the spin part of the bend comes late. Gravity is
// always a plain arc.
const GRAV = 32.17; // ft/s^2
const TRACER_SEGS = 60, TRACER_SIDES = 6; // pitch tracer tube
function flightSecs(p, R, E) {
  const mph = p.speed || 90;
  return Math.hypot(E.x - R.x, E.y - R.y, E.z - R.z) / (mph * 1.4667 * 0.95); // about 8% slower at the plate
}
function pitchPos(f, t, hand, out) {
  const p = f.pitch;
  const R = releasePoint(hand);
  if (p.rel) { R.x += p.rel.dx * hand; R.y += p.rel.dy; } // a tired arm drops and wanders
  const E = zoneToWorld(p.loc.x, p.loc.y);
  const T = flightSecs(p, R, E);
  const gy = -0.5 * GRAV * T * T;                                   // gravity's drop over the flight
  const sp = p.spin || p.brk;
  const sx = sp.x * PLATE_HALF, sy = sp.y * ZONE_HALF_H;            // spin's push (real movement)
  const k = 2 + (p.late == null ? 0.5 : p.late) * 1.6;              // 2 = plain physics; up to 3.6 = late snap
  const s = Math.pow(t, k), g = t * t;
  out = out || V3();
  out.set(
    R.x + (E.x - sx - R.x) * t + sx * s,
    R.y + (E.y - sy - gy - R.y) * t + sy * s + gy * g,
    R.z + (E.z - R.z) * t
  );
  return out;
}

// project a point on the zone plane toward the camera so the mitt covers it on screen
function towardCamera(p, z) {
  const cam = F.homeCam.pos;
  const s = (z - cam.z) / (p.z - cam.z);
  return V3(cam.x + (p.x - cam.x) * s, cam.y + (p.y - cam.y) * s, z);
}

const SPRAY = { left: -30, center: 0, right: 30, third: -38, short: -14, second: 14, first: 38, pitcher: 2, catcher: 0 };

function startBattedBall(pitch, now) {
  const o = pitch.outcome;
  const kind = pitch.call === 'foul' ? 'foul' : o ? o.kind : 'single';
  const text = (o && o.text) || '';
  let phi = 0;
  for (const k in SPRAY) if (new RegExp('\\b' + k + '\\b').test(text)) phi = SPRAY[k];
  if (/down the line/.test(text)) phi = phi < 0 ? -43 : 43;
  phi += (Math.random() - 0.5) * 10;
  const p0 = zoneToWorld(pitch.loc.x, pitch.loc.y);
  const g = 32.2;
  const fly = (D, deg) => {
    const th = (deg * Math.PI) / 180;
    const v = Math.sqrt((D * g) / Math.sin(2 * th));
    const ph = (phi * Math.PI) / 180;
    return V3(v * Math.cos(th) * Math.sin(ph), v * Math.sin(th), -v * Math.cos(th) * Math.cos(ph));
  };
  let v;
  if (kind === 'foul') {
    const s = Math.random() < 0.5 ? -1 : 1;
    v = Math.random() < 0.55 ? V3(s * (10 + Math.random() * 25), 45 + Math.random() * 25, 55 + Math.random() * 30) : V3(s * (60 + Math.random() * 30), 20 + Math.random() * 30, -40 - Math.random() * 40);
  } else if (o && o.bb === 'ground') {
    const ph = (phi * Math.PI) / 180, sp = kind === 'groundout' ? 85 : 110;
    v = V3(sp * Math.sin(ph), -6 + Math.random() * 10, -sp * Math.cos(ph));
  } else if (kind === 'homer') v = fly(420 + Math.random() * 40, 27);
  else if (kind === 'popout') v = fly(70 + Math.random() * 60, 68);
  else if (kind === 'lineout') v = fly(/left|center|right/.test(text) ? 250 : 125, 11);
  else if (kind === 'flyout') {
    const of = FIELDERS.find((f) => f[0] === (phi < -15 ? 'LF' : phi > 15 ? 'RF' : 'CF'));
    v = fly(Math.hypot(of[1], of[2]) * 0.97, 32);
  }
  else if (kind === 'triple') v = fly(380, 22);
  else if (kind === 'double') v = fly(320, 20);
  else v = fly(200, 12); // single or line drive hit
  F.hit = { pos: p0, vel: v, start: now, last: now, kind, caught: /out/.test(kind) && kind !== 'groundout' ? true : false, foul: kind === 'foul', dur: kind === 'foul' ? 1600 : kind === 'homer' ? 4200 : 3000, follow: kind !== 'foul' };
  // the nearest fielder chases the ball
  if (!F.hit.foul && kind !== 'homer') {
    const land = predictLanding(p0, v);
    let best = null, bd = 1e9;
    for (const f of F.fielders) {
      const d = f.home.distanceTo(land);
      if (d < bd) { bd = d; best = f; }
    }
    F.hit.chaser = best;
    F.hit.land = land;
  }
}

function predictLanding(p, v) {
  const g = 32.2;
  const t = (v.y + Math.sqrt(v.y * v.y + 2 * g * Math.max(0, p.y))) / g;
  const tt = v.y < 0 ? Math.min(t, 1.2) : t;
  return V3(p.x + v.x * tt, 0, p.z + v.z * tt);
}

function stepHit(now) {
  const h = F.hit;
  const dt = Math.min(0.05, (now - h.last) / 1000);
  h.last = now;
  h.vel.y -= 32.2 * dt;
  h.pos.addScaledVector(h.vel, dt);
  if (h.pos.y < 0.12) {
    h.pos.y = 0.12;
    h.vel.y = Math.abs(h.vel.y) * 0.35;
    h.vel.x *= 0.72;
    h.vel.z *= 0.72;
  }
  // the wall
  const r = Math.hypot(h.pos.x, h.pos.z), t = Math.atan2(h.pos.x, -h.pos.z);
  if (Math.abs(t) < Math.PI / 4 && r > wallR(t) && h.pos.y < wallH(t) && h.kind !== 'homer') {
    h.vel.x *= -0.4;
    h.vel.z *= -0.4;
  }
  // fielder runs to the ball; on a catch the ball sticks to the glove
  if (h.chaser) {
    const f = h.chaser;
    const target = h.land;
    const d = f.root.position.distanceTo(target);
    if (d > 1.5) {
      const dir = target.clone().sub(f.root.position).setY(0).normalize();
      f.root.position.addScaledVector(dir, Math.min(d, 26 * dt));
      f.root.rotation.y = Math.atan2(dir.x, dir.z);
      const ph = now / 90;
      applyPose(f, {
        P: [0, 2.9 + Math.abs(Math.sin(ph)) * 0.15, 0], yaw: 0, hip: 0, lean: 0.25, headYaw: 0,
        lh: [0.7, 3.8, Math.sin(ph) * 0.9], rh: [-0.7, 3.8, -Math.sin(ph) * 0.9],
        lf: [0.35, Math.max(0, Math.sin(ph)) * 0.8, Math.sin(ph) * 1.6], rf: [-0.35, Math.max(0, -Math.sin(ph)) * 0.8, -Math.sin(ph) * 1.6],
      });
    } else {
      applyPose(f, { P: [0, 2.7, 0], yaw: 0, hip: 0, lean: 0.3, headYaw: 0, lh: [0.4, h.caught ? 5.5 : 2.0, 1.0], rh: [-0.6, 3.4, 0.8], lf: [0.9, 0, 0.2], rf: [-0.9, 0, 0] });
      if (h.caught && h.pos.distanceTo(f.root.position) < 9) h.held = f;
    }
  }
  if (h.held) {
    h.held.handL.getWorldPosition(h.pos);
    h.vel.set(0, 0, 0);
  }
}

/* ---------- balls in play, played out ----------
 * A scripted play: the ball's path, which fielder goes where, throws, and the
 * runners on the bases. The UI waits for the decisive moment (the catch, the
 * throw beating the runner, the runner reaching his base) before it calls the result.
 */
const BASE_PATH = () => [V3(0, 0, 0), BASES.first, BASES.second, BASES.third, V3(0, 0, 0)];
function onPath(d) {
  // d = feet run from home along the base path
  const P = BASE_PATH();
  const seg = Math.min(3, Math.max(0, Math.floor(d / 90)));
  const f = clamp((d - seg * 90) / 90, 0, 1);
  return P[seg].clone().lerp(P[seg + 1], f);
}
const runPose = (ph) => ({
  P: [0, 2.85 + Math.abs(Math.sin(ph)) * 0.15, 0], yaw: 0, hip: 0, lean: 0.3, headYaw: 0,
  lh: [0.7, 3.7, Math.sin(ph) * 0.9], rh: [-0.7, 3.7, -Math.sin(ph) * 0.9],
  lf: [0.35, Math.max(0, Math.sin(ph)) * 0.8, Math.sin(ph) * 1.6], rf: [-0.35, Math.max(0, -Math.sin(ph)) * 0.8, -Math.sin(ph) * 1.6],
});
const standPose = { P: [0, 2.8, 0], yaw: 0, hip: 0, lean: 0.15, headYaw: 0, lh: [0.7, 3.2, 0.5], rh: [-0.7, 3.2, 0.5], lf: [0.6, 0, 0], rf: [-0.6, 0, 0] };

function fielderByName(name) {
  const map = { first: '1B', second: '2B', short: 'SS', third: '3B', left: 'LF', center: 'CF', right: 'RF', 'the pitcher': 'SS', 'the catcher': '3B' };
  return F.fielders.find((f) => f.pos === map[name]);
}
function nearestFielder(p, list) {
  let best = null, bd = 1e9;
  for (const f of list || F.fielders) { const d = f.home.distanceTo(V3(p.x, 0, p.z)); if (d < bd) { bd = d; best = f; } }
  return best;
}

// ballistic helper: initial velocity for distance D at launch angle deg toward phi (degrees, 0 = centre field)
function launch(D, deg, phi, h0) {
  const g = 32.2, th = (deg * Math.PI) / 180, ph = (phi * Math.PI) / 180;
  const v = Math.sqrt((D * g) / Math.sin(2 * th)) * (h0 > 3 ? 0.985 : 1);
  return V3(v * Math.cos(th) * Math.sin(ph), v * Math.sin(th), -v * Math.cos(th) * Math.cos(ph));
}
const ballistic = (p0, v, t) => V3(p0.x + v.x * t, p0.y + v.y * t - 16.1 * t * t, p0.z + v.z * t);
// a ball that reaches the wall bounces back off it, losing most of its pace
function caromWall(p) {
  const t = Math.atan2(p.x, -p.z);
  if (Math.abs(t) >= Math.PI / 4) return p;
  const W = wallR(t) - 1, r = Math.hypot(p.x, p.z);
  if (r <= W) return p;
  const k = (W - (r - W) * 0.45) / r;
  p.x *= k; p.z *= k;
  return p;
}
// time for a ballistic ball to come down to height h
const timeToHeight = (p0, v, h) => (v.y + Math.sqrt(Math.max(0, v.y * v.y + 64.4 * (p0.y - h)))) / 32.2;

function startPlay(src, now) {
  const pitch = src.pitch;
  const o = pitch.outcome || { kind: 'single', text: '' };
  const kind = o.kind, text = o.text || '';
  const p0 = zoneToWorld(pitch.loc.x, pitch.loc.y);
  const named = (text.match(/\b(?:to|at|by|off) (the pitcher|the catcher|first|second|short|third|left|center|right)\b/) || [])[1];
  let phi = 0;
  for (const k in SPRAY) if (new RegExp('\\b' + k + '\\b').test(text)) phi = SPRAY[k];
  if (/down the line/.test(text)) phi = phi < 0 ? -43 : 43;
  phi += (Math.random() - 0.5) * 8;
  // balls in the air carry the engine's spray angle, so they go where the park decided
  if (typeof o.dir === 'number' && o.bb !== 'ground') phi = clamp(o.dir + (Math.random() - 0.5) * 4, -44, 44);

  const P = { kind, start: now, last: now, pos: p0.clone(), follow: true, segs: [], fielderMoves: [], runners: [], tRes: 2, dur: 4, done: false };
  const isOut = /out/.test(kind);
  const caught = kind === 'flyout' || kind === 'popout' || kind === 'lineout';

  // ---- the ball's flight and who fields it
  if (caught) {
    let target = named ? fielderByName(named) : null;
    let v;
    if (kind === 'popout') {
      target = target || nearestFielder(V3(Math.sin(phi / 57.3) * 100, 0, -100), F.fielders.filter((f) => /1B|2B|SS|3B/.test(f.pos)));
      const d = Math.max(40, target.home.length() - 15);
      v = launch(d, 70, Math.atan2(target.home.x, -target.home.z) * 57.3 + (Math.random() - 0.5) * 10, p0.y);
    } else if (kind === 'lineout') {
      target = target || nearestFielder(V3(Math.sin(phi / 57.3) * 140, 0, -140 * Math.cos(phi / 57.3)));
      const ang = Math.atan2(target.home.x, -target.home.z) * 57.3 + (Math.random() - 0.5) * 8;
      v = launch(target.home.length() + 25, 10, ang, p0.y);
    } else {
      target = target && /LF|CF|RF/.test(target.pos) ? target : nearestFielder(V3(Math.sin(phi / 57.3) * 300, 0, -300 * Math.cos(phi / 57.3)), F.fielders.filter((f) => /LF|CF|RF/.test(f.pos)));
      const ang = typeof o.dir === 'number' ? phi : Math.atan2(target.home.x, -target.home.z) * 57.3 + (Math.random() - 0.5) * 14;
      const room = wallR(clamp(ang / DEG, -Math.PI / 4, Math.PI / 4));
      const dist = /track/.test(text) ? room - 9 : Math.min(room - 14, target.home.length() + (Math.random() - 0.4) * 50);
      v = launch(dist, 30 + Math.random() * 8, ang, p0.y);
    }
    const tc = timeToHeight(p0, v, 6);
    const CP = ballistic(p0, v, tc);
    P.segs.push({ t0: 0, t1: tc, at: (t) => ballistic(p0, v, t) });
    P.fielderMoves.push({ f: target, from: target.home.clone(), to: CP.clone().setY(0), t0: 0.25, t1: Math.max(0.6, tc - 0.15), catchAt: tc });
    P.holder = { f: target, t: tc };
    // after the catch he fires it back in to second
    const th0 = tc + 0.7;
    const throwTo = BASES.second.clone().add(V3(0, 5, 8));
    const throwDur = Math.max(0.4, CP.distanceTo(throwTo) / 115);
    P.segs.push({ t0: tc, t1: th0, held: target });
    P.segs.push({ t0: th0, t1: th0 + throwDur, at: (t) => arc(CP, throwTo, (t - th0) / throwDur) });
    P.tRes = tc + 0.1;
    P.dur = th0 + throwDur + 0.6;
  } else if (kind === 'groundout') {
    const f = (named && fielderByName(named)) || nearestFielder(V3(Math.sin(phi / 57.3) * 120, 0, -120), F.fielders.filter((x) => /1B|2B|SS|3B/.test(x.pos)));
    const side = (Math.random() - 0.5) * 22;
    const dir = f.home.clone().setY(0).normalize();
    const perp = V3(-dir.z, 0, dir.x);
    const I = f.home.clone().addScaledVector(dir, -6).addScaledVector(perp, side);
    const gdir = I.clone().normalize();
    const v0 = 88 + Math.random() * 14, a = 16;
    const dI = I.length();
    const tI = (v0 - Math.sqrt(Math.max(1, v0 * v0 - 2 * a * dI))) / a;
    const roll = (t) => {
      const d = v0 * t - 0.5 * a * t * t;
      const hop = 0.12 + Math.abs(Math.sin(t * 9)) * 2.2 * Math.exp(-t * 2.4);
      return gdir.clone().multiplyScalar(d).setY(t < 0.12 ? lerp(p0.y, hop, t / 0.12) : hop);
    };
    P.segs.push({ t0: 0, t1: tI, at: roll });
    P.fielderMoves.push({ f, from: f.home.clone(), to: I.clone(), t0: 0.15, t1: Math.max(0.35, tI - 0.08), catchAt: tI, low: true });
    // first baseman covers the bag
    const first = F.fielders.find((x) => x.pos === '1B');
    const bag = BASES.first.clone().add(V3(0, 0, 1.5));
    let tThrow = tI + 0.45, from = I.clone().setY(3.4), throwDur;
    if (f === first) {
      // he takes it himself to the bag
      P.fielderMoves.push({ f, from: I.clone(), to: bag.clone(), t0: tI + 0.1, t1: tI + 0.1 + I.distanceTo(bag) / 22 });
      P.segs.push({ t0: tI, t1: 99, held: f });
      P.tRes = tI + 0.1 + I.distanceTo(bag) / 22;
    } else {
      P.fielderMoves.push({ f: first, from: first.home.clone(), to: bag.clone(), t0: 0.2, t1: 1.3, stretch: true });
      throwDur = Math.max(0.35, from.distanceTo(bag) / 125);
      P.segs.push({ t0: tI, t1: tThrow, held: f });
      P.segs.push({ t0: tThrow, t1: tThrow + throwDur, at: (t) => arc(from, bag.clone().setY(4.2), (t - tThrow) / throwDur, 0.06) });
      P.segs.push({ t0: tThrow + throwDur, t1: 99, held: first });
      P.tRes = tThrow + throwDur;
    }
    P.dur = P.tRes + 1.6;
  } else {
    // hits: on the ground through the infield, or in the air into the outfield
    const ground = o.bb === 'ground';
    const th = (phi * Math.PI) / 180;
    const room = wallR(clamp(th, -Math.PI / 4, Math.PI / 4)), roomH = wallH(clamp(th, -Math.PI / 4, Math.PI / 4));
    const offWall = !!o.wall && !ground;
    let dist = { single: ground ? 0 : 205 + Math.random() * 40, double: 290 + Math.random() * 40, triple: 350, homer: room + 25 + Math.random() * 35 }[kind] || 220;
    // stay inside this park's wall, unless it's off the wall (it hits and caroms back) or gone
    if (kind !== 'homer') dist = offWall ? room + Math.min(40, 8 + roomH * 1.1) : Math.min(dist, room - 16);
    let dirH = V3(Math.sin(th), 0, -Math.cos(th));
    let landT = 0, land, vH;
    if (ground) {
      const v0 = 112, a = 22;
      landT = 0;
      land = p0.clone().setY(0.12);
      vH = { v0, a };
    } else {
      let deg = kind === 'homer' ? 28 : kind === 'single' ? 13 : 19;
      let v = launch(dist, deg, phi, p0.y);
      // a home run has to clear this park's wall, however tall
      if (kind === 'homer') {
        for (let k = 0; k < 8; k++) {
          const tw = room / Math.hypot(v.x, v.z);
          if (ballistic(p0, v, tw).y > roomH + 4) break;
          deg += 2.5;
          v = launch(dist, deg, phi, p0.y);
        }
      }
      landT = timeToHeight(p0, v, 0.12);
      const carom = offWall ? (q) => caromWall(q) : (q) => q;
      land = carom(ballistic(p0, v, landT));
      P.segs.push({ t0: 0, t1: landT, at: (t) => carom(ballistic(p0, v, t)) });
      if (offWall) dirH = dirH.multiplyScalar(-1); // it comes back off the wall toward the infield
      vH = { v0: Math.hypot(v.x, v.z) * 0.45, a: 34 };
    }
    if (kind === 'homer') {
      P.tRes = Math.min(landT, 3.2);
      P.dur = Math.max(landT + 0.6, 6.5);
      const lf = nearestFielder(land, F.fielders.filter((f) => /LF|CF|RF/.test(f.pos)));
      P.fielderMoves.push({ f: lf, from: lf.home.clone(), to: lf.home.clone().lerp(land.clone().setY(0), 0.35), t0: 0.3, t1: landT * 0.8 });
    } else {
      // roll on from where it landed, stopping short of the wall
      const t0r = landT;
      const maxRoll = offWall ? 25 : Math.max(0, wallR(Math.atan2(land.x, -land.z)) - 8 - land.length());
      const rollD = Math.min(vH.v0 * vH.v0 / (2 * vH.a), maxRoll);
      const tStop = rollD >= maxRoll ? (vH.v0 - Math.sqrt(Math.max(0, vH.v0 * vH.v0 - 2 * vH.a * rollD))) / vH.a : vH.v0 / vH.a;
      const rollAt = (t) => {
        const tt = Math.min(t - t0r, tStop);
        const d = vH.v0 * tt - 0.5 * vH.a * tt * tt;
        const hop = 0.12 + Math.abs(Math.sin(tt * 7)) * (ground ? 1.6 : 2.4) * Math.exp(-tt * 2);
        return land.clone().addScaledVector(dirH, d).setY(hop);
      };
      // the outfielder who gets to it: meet the ball along its path
      const of = nearestFielder(rollAt(t0r + tStop * 0.7), F.fielders.filter((f) => /LF|CF|RF/.test(f.pos)));
      let tP = t0r + 0.4;
      for (; tP < t0r + tStop + 4; tP += 0.05) if (of.home.distanceTo(rollAt(tP)) / 27 + 0.3 <= tP) break;
      const pickup = rollAt(tP);
      P.segs.push({ t0: t0r, t1: tP, at: rollAt });
      P.fielderMoves.push({ f: of, from: of.home.clone(), to: pickup.clone().setY(0), t0: 0.3, t1: tP, catchAt: tP, low: true });
      // a diving infielder who can't get there
      const inf = nearestFielder(ground ? rollAt(0.9) : V3(land.x * 0.4, 0, land.z * 0.4), F.fielders.filter((f) => /1B|2B|SS|3B/.test(f.pos)));
      const reach = inf.home.clone().lerp(ground ? rollAt(0.9).setY(0) : land.clone().setY(0), 0.35);
      P.fielderMoves.push({ f: inf, from: inf.home.clone(), to: reach, t0: 0.15, t1: 0.85 });
      const tThrow = tP + 0.5;
      const cut = BASES.second.clone().lerp(pickup.clone().setY(0), 0.18).setY(5);
      const throwDur = Math.max(0.4, pickup.distanceTo(cut) / 110);
      P.segs.push({ t0: tP, t1: tThrow, held: of });
      P.segs.push({ t0: tThrow, t1: tThrow + throwDur, at: (t) => arc(pickup.clone().setY(5.5), cut, (t - tThrow) / throwDur) });
      P.ballEnd = cut;
      P.tThrowEnd = tThrow + throwDur;
    }
  }

  // ---- runners: who starts where and where they end up
  const before = src.before || [false, false, false];
  const after = src.after || [false, false, false];
  const runs = src.runs || 0;
  const bat = { fig: F.runners[3], from: 0 };
  const reached = { single: 1, double: 2, triple: 3, homer: 4 }[kind];
  const movers = [];
  [2, 1, 0].forEach((i) => { if (before[i]) movers.push({ fig: F.runners[i], from: i + 1 }); });
  if (reached) movers.push(bat);
  const targets = [];
  for (let i = 0; i < runs; i++) targets.push(4);
  [2, 1, 0].forEach((i) => { if (after[i]) targets.push(i + 1); });
  const tagUp = caught;
  movers.forEach((m, i) => {
    let to = targets[i] != null ? targets[i] : Math.min(4, m.from + 1); // no spot left: forced out at the next bag
    if (to < m.from) to = m.from;
    const out = targets[i] == null;
    const speed = kind === 'homer' ? 22 : 27;
    const t0 = tagUp && to > m.from ? P.tRes + 0.15 : m === bat ? 0.45 : 0.2;
    P.runners.push({ fig: m.fig, d0: m.from * 90, d1: to * 90, t0, speed, out, scores: to === 4 });
  });
  if (!reached) {
    // the batter runs it out (or jogs a few steps on a catch)
    const d1 = caught ? 35 : 90;
    P.runners.push({ fig: bat.fig, d0: 0, d1, t0: 0.45, speed: caught ? 16 : 27, out: true });
  }
  if (reached && kind !== 'homer') {
    const r = P.runners.find((x) => x.fig === bat.fig);
    const arrive = r.t0 + (r.d1 - r.d0) / r.speed;
    P.tRes = Math.max(P.tThrowEnd || 0, arrive);
    P.dur = P.tRes + 1.4;
  }
  const lastRunner = Math.max(0, ...P.runners.map((r) => r.t0 + (r.d1 - r.d0) / r.speed));
  P.dur = Math.max(P.dur, Math.min(lastRunner + 0.5, P.tRes + 4));
  P.dur = Math.min(P.dur, 9);
  F.hit = P;
}

// a throw: straight line with a little arc
function arc(A, B, f, lift) {
  f = clamp(f, 0, 1);
  const p = A.clone().lerp(B, f);
  p.y += Math.sin(Math.PI * f) * A.distanceTo(B) * (lift || 0.08);
  return p;
}

function stepPlay(now) {
  const P = F.hit;
  const t = (now - P.start) / 1000;
  // the ball
  let held = null;
  for (const s of P.segs) {
    if (t >= s.t0 && t < s.t1) {
      if (s.held) held = s.held;
      else P.pos.copy(s.at(t));
      break;
    }
  }
  const lastSeg = P.segs[P.segs.length - 1];
  if (lastSeg && t >= lastSeg.t1 && !lastSeg.held && lastSeg.at) P.pos.copy(lastSeg.at(lastSeg.t1));
  // fielders
  const moving = new Set();
  for (const m of P.fielderMoves) {
    if (t < m.t0) continue;
    const f = m.f;
    const k = clamp((t - m.t0) / (m.t1 - m.t0), 0, 1);
    const pos = m.from.clone().lerp(m.to, k);
    const dir = m.to.clone().sub(m.from).setY(0);
    if (t <= m.t1 + 0.02 && k < 1) {
      f.root.position.copy(pos);
      if (dir.lengthSq() > 0.01) f.root.rotation.y = Math.atan2(dir.x, dir.z);
      applyPose(f, runPose(now / 85));
      moving.add(f);
    } else if (!moving.has(f)) {
      f.root.position.copy(m.to);
      // face the ball, glove up for a catch, down for a grounder
      const look = P.pos.clone().sub(f.root.position).setY(0);
      // (not while he's holding it: the ball sits in his own glove, so turning toward it spins him in place)
      if (held !== f && look.lengthSq() > 9) f.root.rotation.y = Math.atan2(look.x, look.z);
      const reachUp = m.catchAt && !m.low && t < m.catchAt + 0.4;
      applyPose(f, m.stretch
        ? { P: [0, 2.6, 0], yaw: 0, hip: 0, lean: 0.4, headYaw: 0, lh: [0.6, 3.4, 2.4], rh: [-0.6, 3.4, 0.4], lf: [0.9, 0, 1.4], rf: [-0.6, 0, -0.6] }
        : reachUp ? { P: [0, 2.8, 0], yaw: 0, hip: 0, lean: 0.05, headYaw: 0, lh: [0.45, 5.6, 0.8], rh: [-0.5, 4.0, 0.6], lf: [0.6, 0, 0.3], rf: [-0.6, 0, -0.2] }
          : m.low && m.catchAt && t < m.catchAt + 0.5 ? { P: [0, 2.0, 0], yaw: 0, hip: 0, lean: 0.9, headYaw: 0, lh: [0.3, 0.6, 1.6], rh: [-0.4, 1.0, 1.4], lf: [1.0, 0, 0.6], rf: [-1.0, 0, -0.3] }
            : standPose);
    }
  }
  if (held) held.handL.getWorldPosition(P.pos);
  // the batter drops the bat and runs
  if (t > 0.4) { F.batter.root.visible = false; F.bat.visible = false; }
  F.runners.forEach((r) => (r.root.visible = false));
  for (const r of P.runners) {
    const d = r.d0 + clamp((t - Math.max(0, r.t0)) * r.speed, 0, r.d1 - r.d0);
    if (r.fig === F.runners[3] && t < 0.4) continue;
    if (r.scores && d >= 359) continue; // crossed the plate
    if (r.out && t > P.tRes + 0.9) continue; // out: back to the dugout
    r.fig.root.visible = true;
    const p = onPath(d);
    r.fig.root.position.copy(p);
    const ahead = onPath(Math.min(360, d + 3)).sub(p);
    const running = t >= r.t0 && d < r.d1 - 0.1;
    if (ahead.lengthSq() > 0.01) r.fig.root.rotation.y = Math.atan2(ahead.x, ahead.z);
    applyPose(r.fig, running ? runPose(now / 80 + r.d0) : standPose);
  }
  // tell the UI when the play is decided
  if (!P.done && t >= P.tRes) { P.done = true; if (C.onPlayResult) C.onPlayResult(); }
  if (t > P.dur) F.hit = null;
}

function resetFielders() {
  for (const f of F.fielders) {
    f.root.position.copy(f.home);
    f.root.rotation.y = Math.atan2(-f.home.x, -f.home.z);
    applyPose(f, PITCH.ready);
  }
  F.batter.root.visible = true;
  F.bat.visible = true;
  if (F.runners[3]) F.runners[3].root.visible = false;
}

/* ---------------- frame ---------------- */

function resize() {
  const c = F.renderer.domElement;
  const w = c.clientWidth, h = c.clientHeight;
  if (!w || !h) return false;
  if (w !== F.w || h !== F.h) {
    F.w = w;
    F.h = h;
    F.renderer.setSize(w, h, false);
    if (F.composer) F.composer.setSize(w, h);
    F.camera.aspect = w / h;
    F.camera.updateProjectionMatrix();
  }
  return true;
}

function render(now, s) {
  if (!resize()) return;
  if (s.park !== undefined && (s.park ? s.park.key : '') !== (F.parkKey || '')) setPark(s.park);
  const hand = s.pitcherHand;

  // pitcher
  F.pitcher.root.position.set(0, MOUND_H, RUBBER_Z);
  F.pitcher.root.scale.x = hand;
  if (s.flight && F.lastFlight !== s.flight) {
    F.lastFlight = s.flight;
    F.pitchT0 = s.flight.start;
  }
  const lookKey = JSON.stringify(s.look || null) + '|' + F.pitcher.mats.accent.color.getHexString();
  if (lookKey !== F.lookKey) { F.lookKey = lookKey; applyLook(F.pitcher, s.look); }
  if (F.pitcher.numberPlate) F.pitcher.numberPlate.scale.x = hand; // the lefty mirror shouldn't flip the digits
  if (!F.poses || s.delivery !== F.delivery) { F.delivery = s.delivery || 'three'; F.poses = deliveryPoses(F.delivery); }
  const PITCH = F.poses;
  let pose;
  if (s.phase === 'meter') pose = blendPose(PITCH.set, PITCH.lift, ease(clamp((now - s.meterStart) / 380, 0, 1)));
  else if (F.pitchT0 && now < F.pitchT0 + 2200) {
    const tt = now - F.pitchT0;
    const D = DELIVERY[F.delivery] || DELIVERY.three, ms = deliveryMs(F.delivery);
    // one continuous spline from the leg lift to the fielding position, then a settle back to the rubber
    const end = AFTER_KEYS[AFTER_KEYS.length - 1][0];
    if (tt < end) {
      const keys = (D.hold ? HOLD_KEYS : DELIVERY_KEYS).map(([k, name]) => [k * ms, PITCH[name]]);
      pose = spline(keys.concat(AFTER_KEYS.map(([k, name]) => [k, PITCH[name]])), tt);
    } else pose = track([[end, PITCH.finish], [1250, PITCH.finish], [1750, PITCH.reset], [2200, PITCH.set]], tt);
  } else pose = PITCH.set;
  // eyes on the catcher's mitt through the delivery (the neck limits how far the head can turn)
  if (!(F.pitchT0 && now > F.pitchT0 + 120 && now < F.pitchT0 + 1300)) pose = Object.assign({}, pose, { look: [0, 2.7 - MOUND_H, -RUBBER_Z] });
  // rosin bag: step back, scoop it up, bounce it in the throwing hand twice, drop it
  const rt = s.rosinAt ? (now - s.rosinAt) / 1700 : 9;
  if (rt >= 0 && rt < 1 && s.phase === 'aim') {
    const scoop = { P: [0, 2.7, -0.5], yaw: -1.2, hip: -1.3, lean: 0.62, headYaw: 0.5, lh: [-0.5, 3.6, 0.4], rh: [-1.0, 1.4, -1.4], lf: [0.3, 0, 0.5], rf: [-0.3, 0, -1.0] };
    const hold = { P: [0, 3.0, -0.2], yaw: -1.35, hip: -1.45, lean: 0.1, headYaw: 0.9, lh: [-0.7, 4.0, 0.15], rh: [-0.95, 4.1, -0.35], lf: [0.1, 0, 0.6], rf: [-0.2, 0, -0.6] };
    pose = track([[0, PITCH.set], [0.2, scoop], [0.38, hold], [0.78, hold], [0.9, scoop], [1, PITCH.set]], rt);
    if (rt > 0.45 && rt < 0.75) pose.rh = [pose.rh[0], pose.rh[1] + Math.abs(Math.sin((rt - 0.45) * Math.PI * 2 / 0.3)) * 0.25, pose.rh[2]];
  }
  // strikeout celebration: steps off toward the plate and lets it out
  const cel = s.celeb;
  if (cel && cel.style && cel.style !== 'none' && s.phase !== 'replay') {
    const ct = (now - cel.at) / cel.dur;
    if (ct >= 0 && ct < 1) {
      const cp = celebPose(cel.style, cel.amt, ct);
      const inT = clamp(ct / 0.1, 0, 1), outT = clamp((1 - ct) / 0.14, 0, 1);
      const k = ease(Math.min(inT, outT));
      pose = blendPose(PITCH.set, cp, k);
      // he spins toward his dugout side, so the centre-field camera sees it side-on
      F.celebTurn = k * 1.25;
    }
  }
  F.pitcher.root.rotation.y = 0;
  if (cel && F.celebTurn && s.phase !== 'replay') {
    const ct = (now - cel.at) / cel.dur;
    if (ct >= 0 && ct < 1) F.pitcher.root.rotation.y = F.celebTurn;
  }
  // the manager comes out: a visit (talks, pats him, jogs back) or the hook (takes the ball)
  const vis = s.visit;
  let vt = vis ? now - vis.at : -1;
  const M = F.manager;
  M.root.visible = false;
  if (vis && vt >= 0) {
    const V = VISIT;
    const pull = vis.kind === 'pull';
    const total = V.jogMs + (pull ? V.handMs + V.offMs : V.talkMs + V.backMs);
    if (vt < total) {
      M.root.visible = true;
      M.mats.accent.color.set(s.usColor || '#3bc9db');
      M.mats.cap.color.set(s.usColor || '#3bc9db');
      const place = (fig, pos, face, walking, ph, jog) => {
        fig.root.position.set(pos.x, moundY(pos.x, pos.z), pos.z);
        fig.root.rotation.y = Math.atan2(face.x, face.z);
        if (walking) applyPose(fig, walkPose(ph, jog));
      };
      const toP = V3(0, 0, RUBBER_Z).sub(V.stop);
      if (vt < V.jogMs) {
        const u = ease(vt / V.jogMs);
        const pos = V.from.clone().lerp(V.stop, u);
        place(M, pos, V.stop.clone().sub(V.from), true, vt / 95, true);
      } else if (!pull && vt < V.jogMs + V.talkMs) {
        const u = (vt - V.jogMs) / V.talkMs;
        place(M, V.stop, toP, false);
        const pat = u > 0.55 && u < 0.8 ? Math.sin((u - 0.55) * Math.PI * 8) * 0.15 : 0;
        applyPose(M, { P: [0, 2.95, 0], yaw: 0, hip: 0, lean: 0.12, headYaw: 0, lh: [0.7, 3.6 + Math.sin(u * 20) * 0.15, 0.9], rh: u > 0.5 ? [-0.3, 4.6 + pat, 1.5] : [-0.7, 3.4, 0.6], lf: [0.5, 0, 0.1], rf: [-0.5, 0, -0.1] });
        // the pitcher turns to listen, nods
        pose = Object.assign(CB({ lh: [0.6, 3.6, 0.5], rh: [-0.7, 3.2, 0.3] }), { lean: 0.08 + Math.max(0, Math.sin(u * 14)) * 0.08 });
        F.pitcher.root.rotation.y = Math.atan2(V.stop.x - 0, V.stop.z - RUBBER_Z);
      } else if (!pull) {
        const u = clamp((vt - V.jogMs - V.talkMs) / V.backMs, 0, 1);
        const pos = V.stop.clone().lerp(V.from, ease(u));
        place(M, pos, V.from.clone().sub(V.stop), true, vt / 110, true);
      } else if (vt < V.jogMs + V.handMs) {
        // the hook: hand out, the pitcher puts the ball in it
        const u = (vt - V.jogMs) / V.handMs;
        place(M, V.stop, toP, false);
        applyPose(M, { P: [0, 2.95, 0], yaw: 0, hip: 0, lean: 0.1, headYaw: 0, lh: [0.6, 3.4, 0.6], rh: [-0.35, 4.0, 1.5 - u * 0.2], lf: [0.5, 0, 0.1], rf: [-0.5, 0, -0.1] });
        F.pitcher.root.rotation.y = Math.atan2(V.stop.x, V.stop.z - RUBBER_Z);
        pose = CB({ rh: [-0.4, 4.0, 1.2 * Math.min(1, u * 2)], lean: 0.18 });
      } else {
        // head down, walking off; the manager waits on the mound for the reliever
        const u = clamp((vt - V.jogMs - V.handMs) / V.offMs, 0, 1);
        place(M, V.stop, V3(0, 0, 1), false);
        applyPose(M, { P: [0, 2.95, 0], yaw: 0, hip: 0, lean: 0.05, headYaw: -0.6, lh: [0.6, 3.3, 0.4], rh: [-0.6, 3.3, 0.4], lf: [0.5, 0, 0.1], rf: [-0.5, 0, -0.1] });
        const start = V3(0, 0, RUBBER_Z);
        const pos = start.clone().lerp(V.walkOff, u);
        F.pitcher.root.position.set(pos.x, moundY(pos.x, pos.z), pos.z);
        F.pitcher.root.rotation.y = Math.atan2(V.walkOff.x, V.walkOff.z - RUBBER_Z);
        pose = walkPose(vt / 140, false);
        pose.lean = 0.25; // head down
      }
    } else if (pull) {
      F.pitcher.root.visible = false; // he's gone
    }
  }
  if (!(vis && vis.kind === 'pull' && vt >= 0)) F.pitcher.root.visible = true;
  applyPose(F.pitcher, pose);
  if (F.rosin) {
    if (rt >= 0.2 && rt < 0.88 && s.phase === 'aim') {
      F.pitcher.handR.getWorldPosition(F.rosin.position);
      if (rt > 0.45 && rt < 0.75) F.rosin.position.y += Math.abs(Math.sin((rt - 0.45) * Math.PI * 2 / 0.3)) * 0.7;
      F.rosin.rotation.y = rt * 6;
      F.rosin.userData.dropped = false;
    } else if (!F.rosin.userData.dropped) {
      F.rosin.position.copy(F.rosinRest);
      F.rosin.rotation.set(0, 0.4, 0);
      F.rosin.userData.dropped = true;
    }
  }

  // batter
  const side = s.batterSide;
  const zh = s.zoneH || 1;
  ZONE_MID = ZONE_MID0 * zh; ZONE_HALF_H = ZONE_HALF_H0 * zh;
  F.zone.scale.y = zh;
  F.batter.root.position.set(side === 'R' ? -2.95 : 2.95, 0, 0.35);
  F.batter.root.scale.set((side === 'R' ? 1 : -1) * zh, zh, zh); // taller hitters stand taller
  if (s.usColor && s.usColor !== F.usColor) {
    F.usColor = s.usColor;
    [F.pitcher, F.catcher].concat(F.fielders).forEach((f) => { f.mats.accent.color.set(s.usColor); f.mats.cap.color.set(s.usColor); });
  }
  if (s.themColor !== F.themColor) {
    F.themColor = s.themColor;
    F.batter.mats.accent.color.set(s.themColor);
    F.batter.mats.cap.color.set(s.themColor);
    F.runners.forEach((r) => { r.mats.accent.color.set(s.themColor); r.mats.cap.color.set(s.themColor); });
  }
  // waiting in the box: the hands circle, the barrel waggles and the weight rocks gently
  const idle = (() => {
    const p = blendPose(BAT.stance, BAT.stance, 0), w = now / 1000;
    const a = Math.sin(w * 2.3), b = Math.cos(w * 2.3), c = Math.sin(w * 1.1);
    p.grip = [p.grip[0] + b * 0.04, p.grip[1] + a * 0.06, p.grip[2] + b * 0.06];
    p.dir = [p.dir[0] + a * 0.05, p.dir[1], p.dir[2] + Math.sin(w * 2.3 + 0.9) * 0.12];
    p.P = [p.P[0], p.P[1] + Math.abs(c) * 0.03, p.P[2] + c * 0.06];
    p.yaw += c * 0.03;
    return p;
  })();
  let bp = idle;
  const lf = s.flight || F.recentFlight;
  let batLook = null;
  if (s.flight) F.recentFlight = s.flight;
  if (lf && s.batterName === lf.pitch.batterName) {
    const t = (now - lf.start) / lf.dur;
    if (t > -0.4) {
      if (lf.pitch.swing) {
        // aim the barrel at the pitch on contact, just under it on a miss
        F.batter.root.updateMatrixWorld();
        const tgt = zoneToWorld(lf.pitch.loc.x, lf.pitch.loc.y);
        if (lf.pitch.call === 'swinging_strike') tgt.y -= 0.4;
        const local = F.batter.root.worldToLocal(tgt.clone());
        const contact = Object.assign({}, BAT.contact);
        const G0 = V3(...BAT.contact.grip);
        // a level swing: the barrel only tilts down a little toward a low pitch, the hands stay above it
        const to = local.clone().sub(G0);
        const dir = V3(to.x, Math.max(-0.45, to.y * 0.35 / Math.max(1, to.length()) * 2), to.z * 0.6).normalize();
        const grip = local.clone().sub(dir.clone().multiplyScalar(2.45));
        contact.grip = [grip.x, grip.y, grip.z];
        contact.dir = [dir.x, dir.y, dir.z];
        // the swing itself is one fluid spline; the recovery afterwards eases back to the stance
        if (t < 1.5) bp = spline([[-0.4, idle], [0.15, BAT.load], [0.62, BAT.stride], [0.86, BAT.launch], [1.0, contact], [1.12, BAT.extend], [1.5, BAT.finish]], t);
        else bp = track([[1.5, BAT.finish], [3.2, BAT.finish], [4.2, idle]], t);
        // eyes ride the ball in and stay down on the contact point through the finish
        if (t > 0.97 && t < 2.6) batLook = tgt;
      } else {
        bp = spline([[-0.4, idle], [0.15, BAT.load], [0.62, BAT.stride], [0.9, BAT.hold], [1.6, BAT.hold], [2.4, idle]], t);
      }
      if (!batLook && t > -0.05 && t < 1.25) batLook = pitchPos(lf, clamp(t, 0, 1), hand);
    }
  }
  // otherwise he watches the pitcher's hand
  if (!batLook) batLook = V3(-hand * 1.4, MOUND_H + 5.2, RUBBER_Z + 2.5);
  F.batter.root.updateMatrixWorld();
  bp.look = F.batter.root.worldToLocal(batLook.clone()).toArray();
  const dirV = V3(...bp.dir).normalize();
  const g = V3(...bp.grip);
  bp.rh = g.clone().addScaledVector(dirV, 0.32).toArray();
  bp.lh = g.toArray();
  applyPose(F.batter, bp);
  F.bat.position.copy(g).addScaledVector(dirV, -0.1);
  F.bat.quaternion.setFromUnitVectors(_up, dirV);

  // runners on base, leading off
  const leads = [[BASES.first, BASES.second], [BASES.second, BASES.third], [BASES.third, V3(0, 0, 0)]];
  s.bases.forEach((on, i) => {
    const r = F.runners[i];
    r.root.visible = !!on;
    if (on) {
      const [a, b] = leads[i];
      const dir = b.clone().sub(a).normalize();
      r.root.position.copy(a).addScaledVector(dir, i === 2 ? 4 : 9);
      r.root.position.x += i === 2 ? -2 : 0;
      r.root.rotation.y = Math.atan2(-r.root.position.x, -r.root.position.z);
    }
  });

  // ball in flight
  const fl = s.flight;
  let ballShown = false;
  if (fl) {
    const t = (now - fl.start) / fl.dur;
    if (t >= 0) {
      // the broadcast view hides the last few feet behind the mitt; the replay angle shows the ball carry into it
      const caught = s.replayCam && !['in_play', 'foul', 'hbp'].includes(fl.pitch.call);
      const tc = Math.min(t, caught ? catchT(fl, hand) : 1);
      pitchPos(fl, tc, hand, F.ball.position);
      F.ball.rotation.x += 0.6;
      F.ball.visible = ballShown = true;
      const col = new THREE.Color(C.PITCH_TYPES[fl.pitch.type].color);
      F.trail.forEach((m, i) => {
        const tt = tc - (i + 1) * 0.028;
        m.visible = tt > 0;
        if (tt > 0) {
          pitchPos(fl, tt, hand, m.position);
          m.material.color.copy(col);
          m.material.opacity = 0.32 * (1 - i / F.trail.length);
          const sc = 1 - i / (F.trail.length + 2);
          m.scale.setScalar(sc);
        }
      });
    }
  }
  if (!fl) F.trail.forEach((m) => (m.visible = false));

  // batted ball
  if (s.hit && F.hitSrc !== s.hit) {
    F.hitSrc = s.hit;
    if (s.hit.pitch.call === 'in_play' && s.hit.pitch.outcome) startPlay(s.hit, now);
    else startBattedBall(s.hit.pitch, now);
  }
  if (F.hit && F.hit.segs && !s.hit) F.hit = null; // the next pitch is coming
  if (F.hit && F.hit.segs) {
    stepPlay(now);
    if (F.hit) { F.ball.position.copy(F.hit.pos); F.ball.visible = ballShown = true; }
  } else if (F.hit) {
    stepHit(now);
    F.ball.position.copy(F.hit.pos);
    F.ball.visible = ballShown = true;
    if (now - F.hit.start > F.hit.dur) F.hit = null;
  }
  if (!F.hit && !s.hit && F.hitSrc) {
    F.hitSrc = null;
    resetFielders();
  }
  if (!ballShown) {
    // after a take or a whiff the ball rests in the mitt for a moment
    const last = s.marks[s.marks.length - 1];
    const ms = deliveryMs(F.delivery);
    // during the windup the ball is in his throwing hand from the hand break to release
    if (F.pitchT0 && now < F.pitchT0 && now > F.pitchT0 - ms * 0.72 && F.pitcher.root.visible) {
      F.pitcher.handR.getWorldPosition(F.ball.position);
      F.ball.visible = true;
    } else if (s.phase === 'result' && last && last.call !== 'in_play' && last.call !== 'foul' && last.call !== 'hbp') {
      F.ball.position.copy(towardCamera(zoneToWorld(last.loc.x, last.loc.y), 1.0));
      F.ball.visible = true;
    } else F.ball.visible = false;
  }

  // catcher's mitt: sets up on the target, reaches for the pitch
  let mittAt = null;
  if ((s.phase === 'aim' || s.phase === 'meter') && s.aim) mittAt = zoneToWorld(s.aim.x, s.aim.y);
  if (fl) {
    const t = clamp((now - fl.start) / fl.dur, 0, 1);
    const a = zoneToWorld(fl.pitch.aim.x, fl.pitch.aim.y);
    const b = zoneToWorld(fl.pitch.loc.x, fl.pitch.loc.y);
    const hitIt = fl.pitch.call === 'in_play' || fl.pitch.call === 'foul';
    mittAt = hitIt ? a : a.lerp(b, clamp((t - 0.5) / 0.5, 0, 1));
  } else if (s.phase === 'result') {
    const last = s.marks[s.marks.length - 1];
    if (last && last.call !== 'in_play' && last.call !== 'foul' && last.call !== 'hbp') mittAt = zoneToWorld(last.loc.x, last.loc.y);
  }
  F.mitt.visible = false;
  // pitch path preview: while you aim, the selected pitch's expected path from the hand to your
  // target (gravity plus its average movement), so you can see how it will break before you throw
  {
    const showPath = s.aim && (s.phase === 'aim' || s.phase === 'meter') && s.preview && !s.flight;
    if (showPath) {
      const pv = s.preview;
      const key = [pv.type, pv.x, pv.y, pv.speed, pv.late, s.aim.x, s.aim.y, hand, F.delivery].join('|');
      if (F.tracerKey !== key) {
        F.tracerKey = key;
        const pf = { pitch: { loc: s.aim, spin: pv, speed: pv.speed, late: pv.late } };
        const pts = [];
        for (let i = 0; i <= 40; i++) pts.push(pitchPos(pf, 0.04 + (i / 40) * 0.96, hand));
        const geo = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), TRACER_SEGS, 0.07, TRACER_SIDES, false);
        if (!F.tracer) {
          F.tracer = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.6, depthWrite: false, blending: THREE.AdditiveBlending }));
          F.tracer.renderOrder = 9;
          F.scene.add(F.tracer);
        } else { F.tracer.geometry.dispose(); F.tracer.geometry = geo; }
        F.tracer.material.color.set(new THREE.Color(s.pitchColor || '#ffffff').multiplyScalar(1.4));
      }
    }
    if (F.tracer) F.tracer.visible = !!showPath;
  }
  {
    // catcher squats behind the plate and reaches his mitt to the target
    const glovePt = mittAt ? towardCamera(mittAt, 1.1) : V3(0.25, 2.3, 1.3);
    if (F.hit) glovePt.set(0.3, 2.9, 1.6);
    // replay angle: the mitt sits where the ball really ends up
    if (s.replayCam && fl && !['in_play', 'foul', 'hbp'].includes(fl.pitch.call)) glovePt.copy(pitchPos(fl, catchT(fl, hand), hand));
    // the mitt pops back as the ball smacks into it
    const lfc = F.recentFlight;
    if (lfc && !F.hit && lfc.pitch.call !== 'in_play' && lfc.pitch.call !== 'foul') {
      const pt = now - (lfc.start + lfc.dur);
      if (pt > 0 && pt < 260) glovePt.z += 0.35 * Math.sin((pt / 260) * Math.PI);
    }
    F.catcher.root.updateMatrixWorld();
    const lh = F.catcher.root.worldToLocal(glovePt.clone());
    const sway = Math.sin(now / 700) * 0.03;
    applyPose(F.catcher, { P: [0, 1.75 + sway, 0.1], yaw: 0, hip: 0, lean: 0.35, headYaw: 0, lh: [lh.x, lh.y, lh.z], rh: [-0.55, 1.6, 0.9], lf: [1.05, 0, 0.25], rf: [-1.05, 0, 0.25], footL: 0.5, footR: -0.5 });
  }

  // reticle and break preview
  const showAim = s.aim && (s.phase === 'aim' || s.phase === 'meter');
  F.reticle.visible = !!showAim;
  F.preview.visible = false; // the break shows on the pitch tracer now, not before the pitch
  const tm = showAim && s.phase === 'meter' && s.timing;
  F.pulse.visible = F.pulseWin.visible = !!tm;
  F.pulseFill.visible = !!tm && tm.d <= tm.sw;
  if (tm) {
    const a = zoneToWorld(s.aim.x, s.aim.y, 0.03);
    const base = 0.42, span = 2.6; // feet across: the ring is base wide dead-centre, grows with the miss
    const inWin = tm.d <= tm.sw;
    const dWin = (base + tm.sw * 2 * span) / 0.875, dNow = (base + tm.d * 2 * span) / 0.875; // the drawn circle fills 87.5% of the sprite
    F.pulseWin.position.copy(a); F.pulseWin.scale.set(dWin, dWin, 1);
    F.pulse.position.copy(a); F.pulse.scale.set(dNow, dNow, 1);
    F.pulse.material.color.set(inWin ? '#51cf66' : tm.d < tm.sw * 2.2 ? '#ffd43b' : '#ff6b6b');
    F.pulseFill.position.copy(a); F.pulseFill.scale.set(dWin * 0.98, dWin * 0.98, 1);
  }
  if (showAim) {
    const a = zoneToWorld(s.aim.x, s.aim.y, 0.02);
    F.reticle.position.copy(a);
    F.reticle.material.color.set(s.pitchColor || '#ffffff');
    if (s.preview) {
      const st = zoneToWorld(s.aim.x - s.preview.x, s.aim.y - s.preview.y, 0.02);
      const arr = F.preview.geometry.attributes.position.array;
      arr.set([st.x, st.y, st.z, a.x, a.y, a.z]);
      F.preview.geometry.attributes.position.needsUpdate = true;
      F.preview.computeLineDistances();
      F.preview.material.color.set(s.pitchColor || '#ffffff');
    }
  }

  // previous pitches of this at-bat
  const key = s.marks.map((p) => p.n + p.call).join('|');
  if (key !== F.markKey) {
    F.markKey = key;
    F.markGroup.clear();
    s.marks.forEach((p, i) => {
      const color = p.call === 'ball' || p.call === 'hbp' ? '#51cf66' : p.call === 'in_play' ? '#4dabf7' : '#ff6b6b';
      const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: markTexture(i + 1, color), depthTest: false, transparent: true, opacity: i === s.marks.length - 1 ? 0.95 : 0.6 }));
      sp.position.copy(zoneToWorld(p.loc.x, p.loc.y, 0.03));
      sp.scale.set(0.26, 0.26, 1);
      sp.renderOrder = 11;
      F.markGroup.add(sp);
    });
  }

  // crowd stands up a little on big moments
  if (F.crowds.length && s.excite != null) {
    const e = s.excite;
    if (Math.abs((F.lastExcite || 0) - e) > 0.01 || e > 0) {
      F.lastExcite = e;
      const m4 = new THREE.Matrix4();
      const q = new THREE.Quaternion();
      const p = V3(), sc = V3();
      for (const cr of F.crowds) {
        for (let i = 0; i < cr.base.length; i += 1) {
          cr.mesh.getMatrixAt(i, m4);
          m4.decompose(p, q, sc);
          p.y = cr.base[i][2] + e * Math.max(0, Math.sin(now / 120 + i * 1.7)) * 0.9;
          m4.compose(p, q, sc);
          cr.mesh.setMatrixAt(i, m4);
        }
        cr.mesh.instanceMatrix.needsUpdate = true;
      }
    }
  }

  drawBoard(s.board);

  // camera: centre-field broadcast shot for the pitch; on a ball in play, cut to a
  // high shot from behind home that follows the ball, then cut back
  const dt = Math.max(0, Math.min(0.05, (now - (F.lastNow || now)) / 1000));
  F.lastNow = now;
  const following = !!(F.hit && F.hit.follow);
  let wantPos = F.homeCam.pos, wantLook = F.homeCam.look, wantFov = F.homeFov;
  if (following) {
    wantPos = V3(F.hit.pos.x * 0.12, 40, 58);
    wantLook = F.hit.pos.clone().lerp(V3(0, 4, -70), 0.35);
    wantFov = 30;
  }
  // replays: a tight shot from behind home plate, looking out at the pitcher
  if (s.replayCam) {
    // from out in front on the open side of the plate: the hitter's chest and the whole swing
    const sd = s.batterSide === 'R' ? -1 : 1;
    wantPos = V3(-sd * 13, 5.2, -9);
    wantLook = V3(sd * 1.2, 3.4, 0.5);
    wantFov = 30;
  }
  // a close shot on the mound for the celebration and the manager's visit
  const visOn = s.visit && vt >= 0 && vt < VISIT.jogMs + (s.visit.kind === 'pull' ? VISIT.handMs + VISIT.offMs : VISIT.talkMs + VISIT.backMs) + 200;
  // (celebrations play from the broadcast view; only the manager's visit cuts in)
  if (!s.replayCam && !following && visOn) { wantPos = V3(-7, 6.5, -41); wantLook = V3(2.5, 3.9, -57); wantFov = 38; }
  const replayKey = s.replayCam ? 'r' + s.batterSide : visOn ? 'v' : '';
  if (replayKey !== (F.wasReplay || '')) {
    F.wasReplay = replayKey;
    F.camera.position.copy(wantPos);
    F.camLook.copy(wantLook);
    F.camera.fov = wantFov;
    F.camera.updateProjectionMatrix();
  }
  if (following !== F.wasFollowing) {
    F.wasFollowing = following;
    F.camera.position.copy(following ? V3(0, 30, 50) : wantPos);
    F.camLook.copy(following ? V3(0, 4, -60) : wantLook);
    F.camera.fov = wantFov;
    F.camera.updateProjectionMatrix();
  }
  const k = 1 - Math.exp(-dt * (following ? 3 : 5));
  F.camera.position.lerp(wantPos, k);
  F.camLook.lerp(wantLook, 1 - Math.exp(-dt * (following ? 6 : 5)));
  F.camera.lookAt(F.camLook);

  if (F.composer) F.composer.render();
  else F.renderer.render(F.scene, F.camera);
  if (!F.checked) {
    F.checked = true;
    if (F.renderer.getContext().isContextLost()) throw new Error('WebGL context lost');
  }
}

/* ---------------- look editor close-ups ---------------- */
// A small studio: your pitcher facing the camera, rendered once per change into two
// 2D canvases (face, and full body down to the cleats). One shared WebGL context.
const PORTRAIT = {};
const PORTRAIT_POSE = { P: [0, 3.0, 0], yaw: 0, hip: 0, lean: 0.04, headYaw: 0, lh: [0.3, 4.0, 0.75], rh: [-0.3, 4.0, 0.7], lf: [0.55, 0, 0.15], rf: [-0.55, 0, 0.05] };
function portrait(faceCv, bodyCv, look, color, number) {
  if (typeof document === 'undefined') return false;
  const P = PORTRAIT;
  if (!P.renderer) {
    P.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
    P.renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    P.renderer.outputColorSpace = THREE.SRGBColorSpace;
    P.scene = new THREE.Scene();
    P.scene.add(new THREE.HemisphereLight(0xdfe9ff, 0x3a4a2a, 1.4));
    const key = new THREE.DirectionalLight(0xffffff, 2.2); key.position.set(4, 8, 10); P.scene.add(key);
    const rim = new THREE.DirectionalLight(0x9fd8ff, 0.8); rim.position.set(-6, 6, -6); P.scene.add(rim);
    const ground = new THREE.Mesh(new THREE.CircleGeometry(2.4, 40), new THREE.MeshStandardMaterial({ color: '#8a5a3a', roughness: 1 }));
    ground.rotation.x = -Math.PI / 2; P.scene.add(ground);
    P.fig = makeFigure({ jersey: '#f3f3ee', accent: color || '#3bc9db', glove: true, skin: look.skin });
    P.scene.add(P.fig.root);
    P.cam = new THREE.PerspectiveCamera(30, 1, 0.1, 100);
  }
  P.fig.mats.accent.color.set(color || '#3bc9db');
  P.fig.mats.cap.color.set(color || '#3bc9db');
  applyLook(P.fig, Object.assign({}, look, { number: null }));
  applyPose(P.fig, PORTRAIT_POSE);
  const shot = (cv, pos, at, fov) => {
    if (!cv) return;
    const w = cv.width, h = cv.height;
    P.renderer.setSize(w, h, false);
    P.cam.fov = fov; P.cam.aspect = w / h; P.cam.position.set(...pos); P.cam.lookAt(...at); P.cam.updateProjectionMatrix();
    P.renderer.render(P.scene, P.cam);
    const g = cv.getContext('2d');
    g.clearRect(0, 0, w, h);
    g.drawImage(P.renderer.domElement, 0, 0, w, h);
  };
  shot(faceCv, [0.8, 5.4, 3.2], [0, 5.2, 0], 26);
  shot(bodyCv, [3.2, 3.6, 13], [0, 2.9, 0], 32);
  return true;
}

/* ---------------- public API ---------------- */

C.Field3D = {
  ready: false,
  tier: TIER,
  deliveryMs: DELIVERY_MS,
  deliveryTime: deliveryMs,
  portrait,
  // a game in a park that isn't built yet (or the first game, before any shaders are compiled)
  needsPrep(park) { return !F.warm || (park ? park.key : '') !== (F.parkKey || ''); },
  // build the park and compile its shaders now, while the loading screen is up, instead of
  // freezing the first frame of the game. Resolves when the GPU has the programs.
  prepare(park) {
    try { setPark(park || null); } catch (e) { console.warn('park build failed', e); }
    const done = () => { F.warm = true; };
    try {
      if (F.renderer.compileAsync) return F.renderer.compileAsync(F.scene, F.camera).then(done, done);
      F.renderer.compile(F.scene, F.camera);
    } catch (e) { console.warn('shader warm-up failed', e); }
    done();
    return Promise.resolve();
  },
  render(now, s) {
    try { render(now, s); } catch (e) {
      console.error('3D view failed', e);
      this.ready = false;
      if (C.field3DFail) C.field3DFail('3D error: ' + (e && e.message));
    }
  },
  // the broadcast camera looks back at the plate, so the zone's +x shows on the left
  mirrorX: true,
  // client coordinates to strike-zone units, using the home camera
  toZone(clientX, clientY) {
    const r = F.renderer.domElement.getBoundingClientRect();
    const ndc = new THREE.Vector2(((clientX - r.left) / r.width) * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1);
    const cam = F.camera.clone();
    cam.position.copy(F.homeCam.pos);
    cam.fov = F.homeFov;
    cam.updateProjectionMatrix();
    cam.lookAt(F.homeCam.look);
    cam.updateMatrixWorld();
    const ray = new THREE.Raycaster();
    ray.setFromCamera(ndc, cam);
    const hit = V3();
    if (!ray.ray.intersectPlane(new THREE.Plane(V3(0, 0, 1), 0), hit)) return null;
    return { x: hit.x / PLATE_HALF, y: (hit.y - ZONE_MID) / ZONE_HALF_H };
  },
};

function stepDownAndReload(reason) {
  // remember to go lighter next time, and reload so the GPU starts clean
  const next = TIERS[Math.min(TIERS.length - 1, TIERS.indexOf(TIER) + 1)];
  if (GFX_PREF === 'auto') store.set('closer.gfx.auto', next);
  else store.set('closer.gfx', next); // a crash on hand-picked Full 3D drops to Light, or Chrome may block the site's 3D
  store.set('closer.gfx.boot', null);
  let tries = 0;
  try { tries = Number(sessionStorage.getItem('closer.gfx.reloads') || 0); sessionStorage.setItem('closer.gfx.reloads', String(tries + 1)); } catch (e) { tries = 9; }
  // reload even when we're already at light: a crashed GPU can leave every canvas blank
  if (tries < 2) {
    if (C.onField3DPause) C.onField3DPause(next === TIER ? '3D crashed on this device. Restarting...' : 'Full 3D crashed on this device. Restarting with Light 3D...');
    setTimeout(() => location.reload(), 1200);
  } else if (C.field3DFail) {
    C.field3DFail(reason);
  }
}

function start3D(attempt) {
  let canvas = document.getElementById('field3d');
  if (!canvas) { if (C.field3DFail) C.field3DFail('the 3D canvas is missing from the page'); return; }
  if (attempt > 0) { // a canvas that refused once can stay refused; swap in a fresh one
    const fresh = canvas.cloneNode(false);
    canvas.replaceWith(fresh); canvas = fresh;
  }
  const { gl, reasons } = makeContext(canvas);
  if (!gl) {
    console.warn('WebGL context refused', reasons);
    // Chrome blocks WebGL for a site whose page crashed the GPU, until Chrome itself restarts.
    // Nothing on the page (retries, a lighter tier) gets past that, so say so plainly.
    const blocked = reasons.some((r) => /blocked/i.test(r || ''));
    if (blocked) {
      if (TIER === 'high') { if (GFX_PREF === 'auto') store.set('closer.gfx.auto', 'light'); else store.set('closer.gfx', 'light'); }
      if (C.field3DFail) C.field3DFail('Chrome has turned off 3D for this site because an earlier visit crashed the graphics chip. ' +
        'Changing Graphics can\'t undo that. Fully close Chrome (swipe it away in your recent apps), then reopen it: the game will start on Light 3D.', { blocked: true });
      return;
    }
    if (attempt < 2) { setTimeout(() => start3D(attempt + 1), 800 * (attempt + 1)); return; }
    const why = [...new Set(reasons.filter(Boolean))].join('; ');
    if (C.field3DFail) C.field3DFail('the browser refused to start WebGL for this page' + (why ? ' (' + why + ')' : '') +
      '. If it crashed here before, fully close Chrome (swipe it away) and reopen.');
    return;
  }
  // if this start crashes the GPU, the next page load will know
  store.set('closer.gfx.boot', '1');
  setTimeout(() => {
    if (C.Field3D.ready) {
      store.set('closer.gfx.boot', null);
      try { sessionStorage.removeItem('closer.gfx.reloads'); } catch (e) { /* fine */ }
    }
  }, 6000);
  try {
    build(canvas, gl);
  } catch (e) {
    store.set('closer.gfx.boot', null);
    console.warn('3D view unavailable', e);
    if (C.field3DFail) C.field3DFail('3D setup failed: ' + e.message);
    return;
  }
  // If the GPU drops the context (phones under memory pressure), give it a few
  // seconds to come back before reloading lighter. three.js rebuilds on restore.
  let lostTimer = null;
  canvas.addEventListener('webglcontextlost', (e) => {
    e.preventDefault();
    console.warn('WebGL context lost, waiting for restore');
    C.Field3D.ready = false;
    if (C.onField3DPause) C.onField3DPause('3D view paused, the graphics chip is recovering...');
    clearTimeout(lostTimer);
    lostTimer = setTimeout(() => stepDownAndReload('the 3D view crashed (the graphics chip dropped it).'), 1500);
  });
  canvas.addEventListener('webglcontextrestored', () => {
    console.warn('WebGL context restored');
    clearTimeout(lostTimer);
    F.boardKey = ''; F.markKey = ''; F.warm = false;
    C.Field3D.ready = true;
    if (C.onField3DReady) C.onField3DReady();
  });
  C.Field3D.ready = true;
  if (C.onField3DReady) C.onField3DReady();
}
// let the loading screen paint its new line before the (blocking) ballpark build
if (window.CLOSER_LOADING) window.CLOSER_LOADING.stage(85, 'Building the ballpark');
setTimeout(() => start3D(0), 30);
