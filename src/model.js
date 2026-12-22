// Detailed fishing boat: modelled, textured, merged by material and weathered in the shader.
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { HALF_LEN, halfBeam, sheer, keel, section } from './hull.js';

function rand(seed) { return () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646; }

function canvasTexture(w, h, draw, srgb = true) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  t.anisotropy = 16;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
function speckle(g, w, h, r, n, alpha, size = 3) {
  for (let i = 0; i < n; i++) {
    const v = r() > 0.5 ? 255 : 0;
    g.fillStyle = `rgba(${v},${v},${v},${r() * alpha})`;
    g.fillRect(r() * w, r() * h, 1 + r() * size, 1 + r() * size);
  }
}

// u runs stern -> bow, v runs keel (bottom of canvas) -> gunwale (top)
function hullTextures() {
  const W = 4096, H = 2048;
  const rowOf = (u, y) => {
    let lo = 0, hi = 1;
    for (let i = 0; i < 18; i++) { const m = (lo + hi) / 2; if (section(u, m).y < y) lo = m; else hi = m; }
    return (1 - lo) * H;
  };
  const band = (g, y0, y1, color) => {
    g.fillStyle = color; g.beginPath();
    for (let x = 0; x <= W; x += 16) g.lineTo(x, rowOf((x / W) * 2 - 1, y1));
    for (let x = W; x >= 0; x -= 16) g.lineTo(x, rowOf((x / W) * 2 - 1, y0));
    g.fill();
  };
  const PLANKS = 19;
  const color = canvasTexture(W, H, (g) => {
    const r = rand(7);
    g.fillStyle = '#1b4a66'; g.fillRect(0, 0, W, H);
    // every plank weathers a little differently
    for (let i = 0; i < PLANKS; i++) {
      g.fillStyle = r() > 0.5 ? `rgba(255,255,255,${r() * 0.06})` : `rgba(0,0,0,${r() * 0.1})`;
      g.fillRect(0, (i / PLANKS) * H, W, H / PLANKS);
    }
    band(g, -2, 0.13, '#86291f');
    band(g, 0.13, 0.26, '#e6dfcb');
    band(g, -0.05, 0.1, '#3a2a1e');
    band(g, 0.0, 0.055, '#2c3620'); // weed
    g.fillStyle = '#ddd5c0'; g.fillRect(0, H * 0.012, W, H * 0.045);
    speckle(g, W, H, r, 70000, 0.12, 5);
    g.strokeStyle = 'rgba(0,0,0,0.42)'; g.lineWidth = 3;
    for (let i = 1; i < PLANKS; i++) {
      g.beginPath(); g.moveTo(0, (i / PLANKS) * H); g.lineTo(W, (i / PLANKS) * H); g.stroke();
      for (let k = 0; k < 4; k++) g.fillRect(r() * W, (i / PLANKS) * H, 3, H / PLANKS);
    }
    // nail heads bleeding rust along the frames
    for (let x = 60; x < W; x += 118) for (let i = 1; i < PLANKS; i++) {
      const y = ((i + 0.5) / PLANKS) * H;
      g.fillStyle = 'rgba(20,14,10,0.45)'; g.beginPath(); g.arc(x, y, 4, 0, 7); g.fill();
      if (r() < 0.12) {
        const grad = g.createLinearGradient(0, y, 0, y + 120);
        grad.addColorStop(0, 'rgba(125,62,22,0.55)'); grad.addColorStop(1, 'rgba(125,62,22,0)');
        g.fillStyle = grad; g.fillRect(x - 3, y, 7, 40 + r() * 80);
      }
    }
    // chipped paint down to primer and timber, mostly near fenders and waterline
    for (let i = 0; i < 700; i++) {
      const x = r() * W, y = r() < 0.6 ? H * (0.35 + r() * 0.25) : r() * H * 0.7;
      g.fillStyle = r() < 0.5 ? 'rgba(148,118,84,0.75)' : 'rgba(200,196,184,0.5)';
      g.beginPath();
      for (let k = 0; k < 7; k++) g.lineTo(x + Math.cos(k) * (2 + r() * 11), y + Math.sin(k) * (1 + r() * 4));
      g.fill();
    }
    for (let i = 0; i < 260; i++) {
      const x = r() * W, y = r() * H * 0.45 + 90, len = 60 + r() * 330;
      const grad = g.createLinearGradient(0, y, 0, y + len);
      grad.addColorStop(0, r() < 0.3 ? 'rgba(120,58,20,0.3)' : 'rgba(228,230,222,0.13)');
      grad.addColorStop(1, 'rgba(228,230,222,0)');
      g.fillStyle = grad; g.fillRect(x, y, 3 + r() * 9, len);
    }
    g.fillStyle = '#ece5d3'; g.font = 'bold 118px Georgia'; g.textAlign = 'center';
    g.strokeStyle = 'rgba(30,20,10,0.6)'; g.lineWidth = 8;
    g.strokeText('MERIDIAN', W * 0.775, rowOf(0.55, 0.63));
    g.fillText('MERIDIAN', W * 0.775, rowOf(0.55, 0.63));
  });
  const bump = canvasTexture(W / 2, H / 2, (g, w, h) => {
    const r = rand(9);
    g.fillStyle = '#808080'; g.fillRect(0, 0, w, h);
    speckle(g, w, h, r, 30000, 0.2, 4);
    for (let i = 0; i < PLANKS; i++) {
      // gentle crown on each plank plus a caulked seam
      const y = (i / PLANKS) * h, ph = h / PLANKS;
      const grad = g.createLinearGradient(0, y, 0, y + ph);
      grad.addColorStop(0, 'rgba(0,0,0,0.3)'); grad.addColorStop(0.3, 'rgba(255,255,255,0.12)'); grad.addColorStop(1, 'rgba(0,0,0,0.18)');
      g.fillStyle = grad; g.fillRect(0, y, w, ph);
      g.fillStyle = '#222'; g.fillRect(0, y - 1, w, 3);
    }
  }, false);
  return { color, bump };
}

function woodTexture(base, seams) {
  return canvasTexture(1024, 1024, (g, w, h) => {
    const r = rand(21);
    for (let i = 0; i < seams; i++) {
      const l = 0.78 + r() * 0.44;
      g.fillStyle = `rgb(${base[0] * l},${base[1] * l},${base[2] * l})`;
      g.fillRect(0, (i * h) / seams, w, h / seams);
      for (let k = 0; k < 110; k++) {
        g.strokeStyle = `rgba(40,22,8,${r() * 0.3})`; g.lineWidth = 0.5 + r() * 1.5;
        const y = (i + r()) * (h / seams), x = r() * w;
        g.beginPath(); g.moveTo(x, y); g.bezierCurveTo(x + 60, y + r() * 5 - 2, x + 120, y + r() * 5 - 2, x + 200, y); g.stroke();
      }
      g.fillStyle = 'rgba(12,8,5,0.85)'; g.fillRect(0, (i * h) / seams, w, 4);
      g.fillRect(r() * w, (i * h) / seams, 4, h / seams);
    }
    speckle(g, w, h, r, 14000, 0.14);
  });
}
function paintTexture(base) {
  return canvasTexture(1024, 1024, (g, w, h) => {
    const r = rand(33);
    g.fillStyle = base; g.fillRect(0, 0, w, h);
    speckle(g, w, h, r, 16000, 0.07, 4);
    for (let i = 0; i < 60; i++) {
      const x = r() * w, y = r() * h, len = 40 + r() * 180, grad = g.createLinearGradient(0, y, 0, y + len);
      grad.addColorStop(0, 'rgba(105,66,34,0.2)'); grad.addColorStop(1, 'rgba(105,66,34,0)');
      g.fillStyle = grad; g.fillRect(x, y, 1 + r() * 4, len);
    }
  });
}
function netTexture() {
  const t = canvasTexture(256, 256, (g) => {
    g.strokeStyle = '#ffffff'; g.lineWidth = 3;
    for (let i = -256; i < 512; i += 22) {
      g.beginPath(); g.moveTo(i, 0); g.lineTo(i + 256, 256); g.stroke();
      g.beginPath(); g.moveTo(i, 256); g.lineTo(i + 256, 0); g.stroke();
    }
  }, false);
  t.repeat.set(3, 2);
  return t;
}

function gridGeometry(nu, nv, fn) {
  const pos = [], uv = [], idx = [];
  for (let i = 0; i <= nu; i++) for (let j = 0; j <= nv; j++) {
    const s = i / nu, t = j / nv;
    pos.push(...fn(s, t)); uv.push(s, t);
  }
  for (let i = 0; i < nu; i++) for (let j = 0; j < nv; j++) {
    const a = i * (nv + 1) + j, b = a + nv + 1;
    idx.push(a, b, a + 1, b, b + 1, a + 1);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

const V = (a) => new THREE.Vector3(...a);
export const DECK = 0.36;
export const FUNNEL_TOP = new THREE.Vector3(-2.2, DECK + 3.02, -0.5);

export function createBoat() {
  const M = (o, trace, extra = {}) => {
    const m = new THREE.MeshPhysicalMaterial(o);
    Object.assign(m.userData, { traceColor: trace ? new THREE.Color(trace) : null }, extra);
    return m;
  };
  const hullTex = hullTextures();
  const teak = woodTexture([156, 116, 76], 22);
  const varnishTex = woodTexture([128, 72, 34], 3);
  const net = netTexture();
  const hullMat = M({ map: hullTex.color, bumpMap: hullTex.bump, bumpScale: 3, roughness: 0.44, clearcoat: 0.45, clearcoatRoughness: 0.2, side: THREE.DoubleSide }, '#1a4560', { painted: true });
  const transomMat = M({ map: paintTexture('#1b4a66'), roughness: 0.42, clearcoat: 0.45, side: THREE.DoubleSide }, '#1a4560');
  const deckMat = M({ map: teak, roughness: 0.66, bumpMap: teak, bumpScale: 1.2 }, '#8c6640');
  const varnish = M({ map: varnishTex, roughness: 0.3, clearcoat: 0.9, clearcoatRoughness: 0.08 }, '#7a4522');
  const white = M({ map: paintTexture('#dad6c9'), roughness: 0.48, clearcoat: 0.3 }, '#d2cec2');
  const inner = M({ map: paintTexture('#bdb7a5'), roughness: 0.62, side: THREE.DoubleSide }, '#b4ae9d');
  const red = M({ map: paintTexture('#93291c'), roughness: 0.4, clearcoat: 0.45 }, '#8e2a1e');
  const green = M({ map: paintTexture('#2f5548'), roughness: 0.55 }, '#2f5548');
  const steel = M({ color: 0xaab0b4, roughness: 0.3, metalness: 0.95 }, '#999999');
  const brass = M({ color: 0xb58a3e, roughness: 0.28, metalness: 1 }, '#8a6a30');
  const iron = M({ color: 0x1b1d1f, roughness: 0.55, metalness: 0.6 }, '#1a1a1a');
  const rust = M({ map: paintTexture('#6a4630'), roughness: 0.8, metalness: 0.35 }, '#5a3a28');
  const rubber = M({ color: 0x111111, roughness: 0.85 }, '#111111');
  const glass = M({ color: 0x5c747c, roughness: 0.035, metalness: 0.8, clearcoat: 1, clearcoatRoughness: 0.02 }, '#10181d', { glass: true });
  const rope = M({ color: 0x9a8458, roughness: 0.95 }, null);
  const netMat = M({ color: 0x3e5a50, roughness: 0.9, alphaMap: net, alphaTest: 0.4, side: THREE.DoubleSide }, null);
  const orange = M({ color: 0xd8561b, roughness: 0.5, clearcoat: 0.3 }, '#d0521a');
  const yellow = M({ color: 0xd9a520, roughness: 0.6 }, '#c09018');
  const lamp = (c, i) => M({ color: c, emissive: c, emissiveIntensity: i }, null);

  const buckets = new Map();
  const add = (geo, mat, pos, rot, noTrace = false) => {
    const m = new THREE.Matrix4().compose(V(pos || [0, 0, 0]), new THREE.Quaternion().setFromEuler(new THREE.Euler(...(rot || [0, 0, 0]))), new THREE.Vector3(1, 1, 1));
    const g = (geo.index ? geo.toNonIndexed() : geo).applyMatrix4(m);
    for (const name of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(name)) g.deleteAttribute(name);
    const skip = noTrace || !mat.userData.traceColor;
    const key = mat.uuid + skip;
    if (!buckets.has(key)) buckets.set(key, { mat, skip, list: [] });
    buckets.get(key).list.push(g);
  };
  const box = (w, h, d, mat, pos, rot, r = 0.02) => add(new RoundedBoxGeometry(w, h, d, 1, Math.min(r, w / 2.1, h / 2.1, d / 2.1)), mat, pos, rot);
  const rod = (a, b, r0, mat, r1 = r0, seg = 8, noTrace = false) => {
    const A = V(a), B = V(b), d = B.clone().sub(A), len = d.length();
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize());
    const g = new THREE.CylinderGeometry(r1, r0, len, seg).applyQuaternion(q);
    add(g, mat, A.addScaledVector(d, len / 2).toArray(), null, noTrace);
  };
  const tube = (pts, r, mat, segs = 60, radial = 6, noTrace = false) =>
    add(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts.map(V)), segs, r, radial), mat, null, null, noTrace);
  const ring = (R, r, mat, pos, rot, arc = Math.PI * 2, noTrace = false) => add(new THREE.TorusGeometry(R, r, 8, 28, arc), mat, pos, rot, noTrace);
  const ball = (r, mat, pos) => add(new THREE.SphereGeometry(r, 14, 10), mat, pos);

  const U = (s) => s * 2 - 1;
  const deckY = (u) => Math.max(DECK, keel(u) + 0.2) + 0.55 * Math.pow(Math.max(0, u), 3);

  // ---- hull ----
  for (const side of [1, -1]) {
    add(gridGeometry(72, 28, (s, t) => { const u = U(s), p = section(u, t); return [u * HALF_LEN, p.y, side * p.z]; }), hullMat);
  }
  add(gridGeometry(20, 14, (s, t) => { const p = section(-1, t); return [-HALF_LEN, p.y, (s * 2 - 1) * p.z]; }), transomMat);
  for (const side of [1, -1]) {
    add(gridGeometry(48, 3, (s, t) => {
      const u = U(s) * 0.985, y = THREE.MathUtils.lerp(deckY(u), sheer(u), t);
      return [u * HALF_LEN, y, side * Math.max(0, halfBeam(u) - 0.09 - 0.1 * (1 - t))];
    }), inner);
    const line = (t, out, lift) => Array.from({ length: 41 }, (_, i) => {
      const u = U(i / 40) * 0.999, p = section(u, t);
      return [u * HALF_LEN, p.y + lift, side * Math.max(0.01, p.z + out)];
    });
    tube(line(1, -0.04, 0.03), 0.085, varnish, 90, 8);      // cap rail
    tube(line(0.86, 0.015, 0), 0.06, varnish, 80, 6);       // rubbing strake
    tube(line(0.7, 0.01, 0), 0.028, iron, 80, 5, true);     // guard iron
    // bulwark frames and freeing ports
    for (let i = 0; i < 13; i++) {
      const u = -0.9 + i * 0.14, z = side * Math.max(0.02, halfBeam(u) - 0.15);
      box(0.07, sheer(u) - deckY(u), 0.08, inner, [u * HALF_LEN, (sheer(u) + deckY(u)) / 2, z]);
      if (i % 2) box(0.3, 0.07, 0.04, iron, [u * HALF_LEN + 0.35, deckY(u) + 0.07, side * (halfBeam(u + 0.06) - 0.17)]);
    }
    // cleats
    for (const u of [-0.88, -0.35, 0.28, 0.74]) {
      const x = u * HALF_LEN, z = side * (halfBeam(u) - 0.06), y = sheer(u) + 0.11;
      rod([x - 0.14, y + 0.05, z], [x + 0.14, y + 0.05, z], 0.025, iron);
      rod([x - 0.05, y - 0.02, z], [x - 0.05, y + 0.05, z], 0.022, iron);
      rod([x + 0.05, y - 0.02, z], [x + 0.05, y + 0.05, z], 0.022, iron);
    }
  }
  const deck = gridGeometry(48, 8, (s, t) => { const u = U(s) * 0.99; return [u * HALF_LEN, deckY(u), (t * 2 - 1) * Math.max(0.01, halfBeam(u) - 0.16)]; });
  const duv = deck.attributes.uv, dp = deck.attributes.position;
  for (let i = 0; i < duv.count; i++) duv.setXY(i, dp.getX(i) / 3.4, dp.getZ(i) / 3.4);
  add(deck, deckMat);
  box(0.12, 0.55, halfBeam(-1) * 2 - 0.2, inner, [-HALF_LEN + 0.12, 0.6, 0]);
  box(0.18, 0.11, halfBeam(-1) * 2, varnish, [-HALF_LEN + 0.04, sheer(-1) + 0.03, 0]);
  box(0.18, 1.3, 0.15, varnish, [HALF_LEN - 0.12, 1.07, 0], [0, 0, -0.22]);

  // ---- wheelhouse ----
  const x0 = -2.45, x1 = -0.2, hz = 1.0, sill = DECK + 1.04, head = DECK + 1.74;
  box(x1 - x0, 1.0, hz * 2, white, [(x0 + x1) / 2, DECK + 0.5, 0], null, 0.05);
  // tongue-and-groove battens
  for (let x = x0 + 0.15; x < x1 - 0.1; x += 0.19) for (const s of [1, -1]) box(0.025, 0.9, 0.02, white, [x, DECK + 0.5, s * (hz + 0.006)]);
  for (let z = -0.82; z <= 0.83; z += 0.205) box(0.02, 0.9, 0.025, white, [x1 + 0.006, DECK + 0.5, z]);
  box(x1 - x0 + 0.1, 0.08, hz * 2 + 0.1, varnish, [(x0 + x1) / 2, sill - 0.02, 0]);
  // individually framed panes, windscreen raked forward
  const pane = (w, h, pos, rot) => {
    const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(...rot));
    const at = (dx, dy, dz) => V([dx, dy, dz]).applyQuaternion(q).add(V(pos)).toArray();
    box(w, h, 0.02, glass, pos, rot, 0.004);
    for (const s of [1, -1]) {
      box(w + 0.09, 0.055, 0.07, varnish, at(0, s * h / 2, 0.012), rot);
      box(0.055, h, 0.07, varnish, at(s * w / 2, 0, 0.012), rot);
    }
  };
  const mid = (sill + head) / 2 + 0.02;
  for (const s of [1, -1]) for (let i = 0; i < 3; i++) pane(0.62, 0.62, [x0 + 0.42 + i * 0.71, mid, s * (hz - 0.035)], [0, s > 0 ? 0 : Math.PI, 0]);
  for (const z of [-0.64, 0, 0.64]) pane(0.55, 0.62, [x1 - 0.02, mid, z], [0, Math.PI / 2, 0]);
  for (const z of [-0.58, 0.58]) pane(0.5, 0.5, [x0 + 0.02, mid + 0.04, z], [0, -Math.PI / 2, 0]);
  for (const x of [x0 + 0.04, x1 - 0.04]) for (const z of [-hz + 0.04, hz - 0.04]) box(0.11, 0.78, 0.11, white, [x, mid, z]);
  // header beams under the roof and the transom light over the door
  for (const s of [1, -1]) box(x1 - x0, 0.1, 0.07, white, [(x0 + x1) / 2, head + 0.01, s * (hz - 0.04)]);
  for (const x of [x0 + 0.035, x1 - 0.035]) box(0.07, 0.1, hz * 2, white, [x, head + 0.01, 0]);
  box(0.05, head - (DECK + 1.42), 0.66, white, [x0 + 0.02, (head + DECK + 1.42) / 2, 0]);
  // interior glimpsed through the panes: helm and lamp
  ring(0.24, 0.022, varnish, [x1 - 0.3, sill + 0.14, 0], [0, Math.PI / 2, 0]);
  // cambered roof with trim
  box(x1 - x0 + 0.42, 0.1, hz * 2 + 0.34, white, [(x0 + x1) / 2 + 0.06, head + 0.09, 0], null, 0.045);
  box(x1 - x0 + 0.24, 0.09, hz * 2 + 0.16, red, [(x0 + x1) / 2 + 0.05, head + 0.17, 0], null, 0.045);
  const roof = head + 0.215;
  for (const s of [1, -1]) {
    for (let x = x0 + 0.15; x < x1; x += 0.55) rod([x, roof, s * 0.92], [x, roof + 0.2, s * 0.92], 0.016, steel);
    rod([x0 + 0.1, roof + 0.2, s * 0.92], [x1, roof + 0.2, s * 0.92], 0.018, steel);
    box(0.14, 0.12, 0.1, iron, [x1 - 0.12, roof + 0.07, s * 0.98]);
    ball(0.045, lamp(s > 0 ? 0x18d060 : 0xe02018, 2.2), [x1 - 0.04, roof + 0.08, s * 1.01]);
    ring(0.27, 0.072, orange, [-1.75, DECK + 0.57, s * (hz + 0.09)]);
    for (let i = 0; i < 4; i++) {
      const a = (i * Math.PI) / 2 + 0.4;
      ring(0.085, 0.016, white, [-1.75 + Math.cos(a) * 0.27, DECK + 0.57 + Math.sin(a) * 0.27, s * (hz + 0.09)], [0, Math.PI / 2, 0], Math.PI * 2, true);
    }
  }
  // life raft canister, searchlight, horn, radar, aerials
  add(new THREE.CylinderGeometry(0.23, 0.23, 0.8, 20), white, [-1.85, roof + 0.3, 0.35], [Math.PI / 2, 0, 0]);
  for (const z of [0.12, 0.58]) ring(0.235, 0.015, iron, [-1.85, roof + 0.3, z]);
  rod([-0.45, roof, 0.45], [-0.45, roof + 0.22, 0.45], 0.03, steel);
  add(new THREE.CylinderGeometry(0.12, 0.09, 0.2, 18), steel, [-0.42, roof + 0.29, 0.45], [0, 0, -Math.PI / 2]);
  add(new THREE.CircleGeometry(0.105, 18), lamp(0xfff0c8, 1.4), [-0.317, roof + 0.29, 0.45], [0, Math.PI / 2, 0]);
  add(new THREE.ConeGeometry(0.08, 0.34, 14, 1, true), brass, [-0.4, roof + 0.12, -0.55], [0, 0, Math.PI / 2]);
  rod([-0.95, roof, 0], [-0.95, roof + 0.42, 0], 0.04, white);
  box(0.16, 0.09, 0.95, white, [-0.95, roof + 0.47, 0]);
  for (const [x, z, h] of [[-2.3, 0.8, 1.7], [-2.3, 0.62, 1.1]]) rod([x, roof, z], [x - 0.12, roof + h, z], 0.01, iron, 0.004, 5, true);
  // door
  box(0.06, 1.42, 0.68, varnish, [x0 - 0.02, DECK + 0.71, 0.0]);
  for (const y of [0.3, 1.1]) box(0.02, 0.06, 0.6, iron, [x0 - 0.055, DECK + y, 0]);
  ball(0.035, brass, [x0 - 0.08, DECK + 0.72, 0.23]);
  // funnel with bands and cowl
  rod([-2.15, roof, -0.5], [-2.2, DECK + 2.95, -0.5], 0.21, red, 0.17, 24);
  rod([-2.197, DECK + 2.73, -0.5], [-2.2, DECK + 2.83, -0.5], 0.185, white, 0.182, 24);
  rod([-2.2, DECK + 2.9, -0.5], [-2.205, DECK + 3.04, -0.5], 0.19, iron, 0.19, 24);
  // ventilators
  for (const s of [1, -1]) {
    tube([[0.15, DECK + 0.3, s * 0.55], [0.15, DECK + 0.72, s * 0.55], [0.2, DECK + 0.84, s * 0.55], [0.32, DECK + 0.86, s * 0.55]], 0.085, white, 16, 12);
    ring(0.095, 0.022, red, [0.33, DECK + 0.86, s * 0.55], [0, Math.PI / 2, 0]);
  }

  // ---- cabin trunk, portholes, hatch, winch ----
  box(1.45, 0.36, 1.4, white, [0.62, DECK + 0.18, 0], null, 0.04);
  box(1.58, 0.07, 1.52, varnish, [0.62, DECK + 0.4, 0]);
  for (const s of [1, -1]) for (const x of [0.25, 0.95]) {
    ring(0.085, 0.022, brass, [x, DECK + 0.2, s * 0.712]);
    add(new THREE.CircleGeometry(0.08, 18), glass, [x, DECK + 0.2, s * 0.709], [0, s > 0 ? 0 : Math.PI, 0]);
  }
  const hy = deckY(0.45);
  box(0.82, 0.22, 0.82, varnish, [2.55, hy + 0.11, 0]);
  for (let k = -3; k <= 3; k++) { box(0.035, 0.03, 0.66, iron, [2.55 + k * 0.095, hy + 0.235, 0]); box(0.66, 0.02, 0.035, iron, [2.55, hy + 0.228, k * 0.095]); }
  const wy = deckY(0.66) + 0.26;
  for (const s of [1, -1]) box(0.22, 0.46, 0.07, green, [3.7, wy - 0.05, s * 0.42]);
  rod([3.7, wy + 0.06, -0.52], [3.7, wy + 0.06, 0.52], 0.045, iron, 0.045, 14);
  rod([3.7, wy + 0.06, -0.33], [3.7, wy + 0.06, 0.33], 0.15, rope, 0.15, 20, true);
  for (const s of [1, -1]) { ring(0.21, 0.02, rust, [3.7, wy + 0.06, s * 0.35]); ring(0.15, 0.014, iron, [3.7, wy + 0.06, s * 0.57]); }
  // anchor, chain and hawse
  tube([[3.75, wy + 0.2, 0.1], [4.35, deckY(0.78) + 0.1, 0.16], [4.95, sheer(0.9) + 0.02, 0.12], [HALF_LEN + 0.02, 1.0, 0.05]], 0.014, iron, 24, 5, true);
  for (let i = 0; i < 22; i++) ring(0.036, 0.011, rust, [3.9 + i * 0.062, THREE.MathUtils.lerp(wy + 0.14, sheer(0.93) + 0.04, i / 21), 0.14], [i % 2 ? Math.PI / 2 : 0, 0, 0.35], Math.PI * 2, true);
  rod([HALF_LEN + 0.06, 1.12, 0], [HALF_LEN + 0.02, 0.45, 0], 0.035, rust);
  ring(0.24, 0.04, rust, [HALF_LEN + 0.03, 0.67, 0], [0, 0, Math.PI], Math.PI);
  rod([HALF_LEN + 0.05, 1.05, -0.2], [HALF_LEN + 0.05, 1.05, 0.2], 0.022, rust);

  // ---- working gear on the aft deck ----
  const crate = (x, z, y, yaw, mat) => {
    const c = Math.cos(yaw), s = Math.sin(yaw);
    const at = (dx, dy, dz) => [x + c * dx + s * dz, y + dy, z - s * dx + c * dz];
    for (const sz of [-0.24, 0.24]) for (let k = 0; k < 3; k++) box(0.72, 0.085, 0.03, mat, at(0, 0.06 + k * 0.12, sz), [0, yaw, 0]);
    for (const sx of [-0.35, 0.35]) for (let k = 0; k < 3; k++) box(0.03, 0.085, 0.47, mat, at(sx, 0.06 + k * 0.12, 0), [0, yaw, 0]);
    for (const sx of [-0.34, 0.34]) for (const sz of [-0.23, 0.23]) box(0.05, 0.36, 0.05, mat, at(sx, 0.18, sz), [0, yaw, 0]);
    box(0.68, 0.025, 0.45, mat, at(0, 0.015, 0), [0, yaw, 0]);
  };
  crate(-3.55, 0.85, DECK, 0.2, varnish);
  crate(-3.5, 0.87, DECK + 0.37, -0.25, deckMat);
  crate(-4.3, 0.75, DECK, -0.1, deckMat);
  const barrel = (x, z, mat) => {
    add(new THREE.LatheGeometry([[0, 0], [0.25, 0], [0.31, 0.2], [0.33, 0.36], [0.31, 0.52], [0.25, 0.72], [0, 0.72]].map((p) => new THREE.Vector2(...p)), 24), mat, [x, DECK, z]);
    for (const [y, r] of [[0.09, 0.285], [0.24, 0.318], [0.48, 0.318], [0.63, 0.285]]) ring(r, 0.012, iron, [x, DECK + y, z], [Math.PI / 2, 0, 0]);
  };
  barrel(-4.35, -0.85, varnish);
  barrel(-3.7, -1.05, green);
  // lobster pots
  for (const [x, z, y] of [[-4.55, 0.05, 0], [-4.55, 0.05, 0.42], [-3.75, -0.25, 0]]) {
    for (const dx of [-0.3, 0, 0.3]) ring(0.2, 0.014, iron, [x + dx, DECK + y + 0.19, z], [0, Math.PI / 2, 0], Math.PI, true);
    for (let k = 0; k <= 4; k++) { const a = (k / 4) * Math.PI; rod([x - 0.3, DECK + y + 0.19 + Math.sin(a) * 0.2, z + Math.cos(a) * 0.2], [x + 0.3, DECK + y + 0.19 + Math.sin(a) * 0.2, z + Math.cos(a) * 0.2], 0.01, rope, 0.01, 5, true); }
    box(0.66, 0.05, 0.46, deckMat, [x, DECK + y + 0.16, z]);
    add(new THREE.CylinderGeometry(0.19, 0.19, 0.58, 12, 1, true), netMat, [x, DECK + y + 0.2, z], [0, 0, Math.PI / 2], true);
  }
  // heaped net with cork floats
  const heap = gridGeometry(28, 20, (s, t) => {
    const x = (s - 0.5) * 1.5, z = (t - 0.5) * 1.1, fall = Math.max(0, 1 - (x / 0.75) ** 2 - (z / 0.55) ** 2);
    const wr = Math.sin(x * 13 + z * 5) * Math.sin(z * 17 - x * 7) * 0.06;
    return [x - 3.0, DECK + 0.02 + fall * 0.38 + wr * fall * 2, z - 0.55];
  });
  add(heap, netMat, null, null, true);
  const r = rand(4);
  for (let i = 0; i < 14; i++) ball(0.055, i % 3 ? yellow : orange, [-3.0 + (r() - 0.5) * 1.1, DECK + 0.2 + r() * 0.18, -0.55 + (r() - 0.5) * 0.8]);
  // coiled lines
  for (const [x, z] of [[3.1, 0.55], [-4.9, -0.2]]) for (let i = 0; i < 5; i++) ring(0.32 - (i % 3) * 0.05, 0.03, rope, [x, deckY(x / HALF_LEN) + 0.04 + i * 0.022, z + (i % 2) * 0.02], [Math.PI / 2, 0, 0], Math.PI * 2, true);
  // boat hook, oar, buckets
  rod([-3.9, DECK + 0.75, -1.47], [-1.2, DECK + 0.8, -1.55], 0.022, varnish);
  box(0.5, 0.02, 0.14, white, [-1.0, DECK + 0.8, -1.56]);
  for (const [x, z, m] of [[-2.75, 0.95, yellow], [1.6, 0.9, red]]) {
    add(new THREE.CylinderGeometry(0.16, 0.12, 0.28, 18, 1, true), m, [x, deckY(x / HALF_LEN) + 0.14, z]);
    ring(0.16, 0.012, steel, [x, deckY(x / HALF_LEN) + 0.28, z], [Math.PI / 2, 0, 0]);
  }

  // ---- spars and rigging ----
  rod([1.75, DECK, 0], [1.75, 6.1, 0], 0.125, varnish, 0.065, 16);
  for (const y of [1.1, 2.2, 3.3, 4.4]) ring(0.115 - y * 0.006, 0.014, iron, [1.75, y, 0], [Math.PI / 2, 0, 0]);
  rod([1.78, 2.3, 0], [4.15, 3.55, 0], 0.07, varnish, 0.045, 12);
  rod([1.75, 4.8, -0.85], [1.75, 4.8, 0.85], 0.03, varnish);
  const line = (a, b, sag = 0.05, r0 = 0.011) => tube([a, [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2 - sag, (a[2] + b[2]) / 2], b], r0, iron, 14, 4, true);
  line([1.75, 6.05, 0], [HALF_LEN, sheer(1) + 0.05, 0]);
  line([1.75, 6.05, 0], [-0.95, roof + 0.5, 0], 0.12);
  line([1.75, 5.9, 0], [4.15, 3.55, 0], 0.02);
  for (const s of [1, -1]) {
    line([1.75, 5.7, 0], [0.9, sheer(0.16), s * 1.82], 0.02);
    line([1.75, 5.7, 0], [2.2, sheer(0.4), s * 1.65], 0.02);
    line([1.75, 4.8, s * 0.85], [1.4, sheer(0.25), s * 1.8], 0.03);
    // ratlines
    for (let k = 1; k < 10; k++) {
      const t = k / 11, a = [1.75, 5.7, 0];
      const p = (b) => [b[0] + (a[0] - b[0]) * t, b[1] + (a[1] - b[1]) * t, b[2] + (a[2] - b[2]) * t];
      line(p([0.9, sheer(0.16), s * 1.82]), p([2.2, sheer(0.4), s * 1.65]), 0.015, 0.008);
    }
  }
  // block and hook hanging from the boom
  line([3.9, 3.42, 0], [3.9, 2.35, 0], 0, 0.009);
  box(0.11, 0.17, 0.09, varnish, [3.9, 2.3, 0]);
  ring(0.08, 0.018, rust, [3.9, 2.14, 0], [0, 0, 0], Math.PI * 1.5);
  ball(0.075, lamp(0xffd890, 3), [1.75, 6.18, 0]);

  // ---- double guard rails ----
  const rail = (us, side) => {
    const top = [], middle = [];
    for (const u of us) {
      const z = side * Math.max(0.03, halfBeam(u) - 0.09), y = sheer(u) + 0.05;
      rod([u * HALF_LEN, y, z], [u * HALF_LEN, y + 0.62, z], 0.021, steel);
      ball(0.028, steel, [u * HALF_LEN, y + 0.63, z]);
      top.push([u * HALF_LEN, y + 0.6, z]); middle.push([u * HALF_LEN, y + 0.3, z]);
    }
    tube(top, 0.022, steel, 40, 6);
    tube(middle, 0.012, steel, 40, 5, true);
  };
  for (const s of [1, -1]) { rail([0.3, 0.46, 0.62, 0.78, 0.9, 0.99], s); rail([-0.99, -0.86, -0.72, -0.57], s); }

  // ---- fenders: inflatable ones and old tyres ----
  for (const [u, s] of [[-0.55, 1], [0.08, 1], [-0.3, -1], [0.32, -1]]) {
    const p = section(u, 0.8), x = u * HALF_LEN;
    add(new THREE.CapsuleGeometry(0.14, 0.42, 6, 16), orange, [x, p.y - 0.06, s * (p.z + 0.16)]);
    ring(0.142, 0.012, iron, [x, p.y + 0.06, s * (p.z + 0.16)], [Math.PI / 2, 0, 0]);
    line([x, p.y + 0.27, s * (p.z + 0.14)], [x, sheer(u) + 0.08, s * (halfBeam(u) - 0.02)], 0, 0.012);
  }
  for (const [u, s] of [[-0.78, 1], [0.34, 1], [-0.05, -1], [-0.7, -1]]) {
    const p = section(u, 0.79), x = u * HALF_LEN;
    ring(0.2, 0.08, rubber, [x, p.y - 0.05, s * (p.z + 0.09)]);
    line([x, p.y + 0.18, s * (p.z + 0.08)], [x, sheer(u) + 0.08, s * (halfBeam(u) - 0.02)], 0, 0.014);
  }
  // rudder and stern fittings
  box(0.5, 0.95, 0.09, rust, [-HALF_LEN - 0.2, -0.4, 0]);
  for (const y of [-0.1, 0.45]) box(0.22, 0.06, 0.12, iron, [-HALF_LEN - 0.04, y, 0]);
  rod([-HALF_LEN + 0.1, sheer(-1), 0.5], [-HALF_LEN - 0.35, sheer(-1) + 0.9, 0.5], 0.018, varnish);

  // ---- assemble ----
  const boat = new THREE.Group();
  for (const { mat, skip, list } of buckets.values()) {
    const mesh = new THREE.Mesh(mergeGeometries(list), mat);
    mesh.castShadow = mesh.receiveShadow = true;
    if (skip) mesh.userData.noTrace = true; else mesh.userData.traceColor = mat.userData.traceColor;
    boat.add(mesh);
  }
  // pennant and ensign, animated on the CPU
  const flags = [[0.95, 0.46, [1.69, 5.86, 0], 0xb52c1d], [0.8, 0.5, [-HALF_LEN - 0.35, sheer(-1) + 0.9, 0.5], 0x1f3f6b]].map(([w, h, pos, color]) => {
    const geo = new THREE.PlaneGeometry(w, h, 18, 6).translate(-w / 2, -h * 0.1, 0);
    const mesh = new THREE.Mesh(geo, new THREE.MeshPhysicalMaterial({ color, roughness: 0.8, side: THREE.DoubleSide, sheen: 0.5 }));
    mesh.position.set(...pos);
    mesh.castShadow = true;
    mesh.userData.noTrace = true;
    boat.add(mesh);
    return { mesh, w, base: geo.attributes.position.array.slice() };
  });
  boat.userData.flags = flags;
  return boat;
}
