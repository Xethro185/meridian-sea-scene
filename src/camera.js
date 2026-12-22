// Shot list with keyframed camera moves, and the edit used for the rendered film.
import * as THREE from 'three';

// Keyframes: [azimuth deg from bow, distance, height, lens mm, targetX, targetY, targetZ]
export const SHOTS = [
  { name: 'Hero', dur: 11, keys: [[30, 34, 6.5, 45, 0.3, 1.8, 0], [46, 25, 3.6, 45, 0.3, 1.7, 0], [70, 19, 2.6, 52, 0.6, 1.7, 0]] },
  { name: 'Skim', dur: 9, keys: [[128, 30, 0.9, 32, 0, 1.6, 0], [96, 17, 0.8, 32, 0.4, 1.4, 0], [58, 14, 1.3, 35, 1.4, 1.3, 0]] },
  { name: 'Crane', dur: 11, keys: [[118, 13, 1.4, 35, -0.6, 1.3, 0], [140, 19, 7, 32, -0.4, 1.4, 0], [163, 34, 20, 30, 0, 0.6, 0]] },
  { name: 'Bow', dur: 8, keys: [[24, 27, 1.5, 65, 2.2, 1.7, 0], [4, 23, 2.0, 70, 2.6, 1.6, 0], [-18, 21, 2.6, 70, 2.0, 1.7, 0]] },
  { name: 'Aerial', dur: 12, keys: [[196, 52, 34, 30, 0, 0, 0], [234, 38, 20, 32, 0, 0.6, 0], [268, 30, 10, 35, 0, 1.2, 0]] },
  { name: 'Deck', dur: 8, keys: [[176, 9.5, 3.5, 28, 1.0, 1.7, 0], [160, 8.2, 3.0, 28, 1.4, 1.8, 0], [140, 8.8, 2.6, 30, 0.6, 1.7, 0]] },
  { name: 'Long lens', dur: 10, keys: [[56, 120, 4.5, 150, 0, 2.2, 0], [62, 112, 4.0, 165, 0, 2.2, 0], [68, 104, 3.6, 180, 0, 2.3, 0]] },
  { name: 'Stern chase', dur: 9, keys: [[150, 25, 4.8, 40, 1.0, 1.8, 0], [178, 21, 3.4, 40, 1.4, 1.9, 0], [208, 23, 4.0, 40, 0.8, 1.8, 0]] },
  { name: 'Sunset', dur: 12, keys: [[44, 17, 2.4, 35, 0, 2.2, 0], [54, 32, 5.5, 34, 0, 3.6, 0], [62, 58, 11, 32, 0, 6.0, 0]] },
  { name: 'Island', dur: 12, keys: [[44, 20, 2.2, 38, 0, 2.0, 0], [50, 34, 6, 55, 0, 3.0, 0], [52, 58, 13, 70, 0, 5.0, 0]] },
];

// the rendered film: one entry per cut
export const REEL = [
  { weather: 'Golden hour', shot: 'Island', seconds: 7 },
  { weather: 'Golden hour', shot: 'Skim', seconds: 6 },
  { weather: 'Golden hour', shot: 'Bow', seconds: 4.5 },
  { weather: 'Fresh breeze', shot: 'Aerial', seconds: 6 },
  { weather: 'Fresh breeze', shot: 'Stern chase', seconds: 5.5, throttle: 0.75 },
  { weather: 'Calm evening', shot: 'Hero', seconds: 6 },
  { weather: 'Calm evening', shot: 'Sunset', seconds: 9 },
];

// Catmull-Rom through the keys
function sample(keys, t) {
  const n = keys.length - 1, i = Math.min(Math.floor(t * n), n - 1), f = t * n - i;
  const at = (k) => keys[Math.max(0, Math.min(n, k))];
  return keys[0].map((_, c) => {
    const p0 = at(i - 1)[c], p1 = at(i)[c], p2 = at(i + 1)[c], p3 = at(i + 2)[c];
    return 0.5 * (2 * p1 + (p2 - p0) * f + (2 * p0 - 5 * p1 + 4 * p2 - p3) * f * f + (3 * p1 - p0 - 3 * p2 + p3) * f * f * f);
  });
}

export class ShotCamera {
  constructor(camera) {
    this.camera = camera;
    this.index = 0;
    this.t = 0;
    this.duration = null;
    this.anchor = new THREE.Vector3();
    this.target = new THREE.Vector3();
    this.heading = 0;
    this.focus = 20;
    this.floor = 0;
    this.fresh = true;
  }
  setShot(i, t = 0, duration = null) {
    this.index = (i + SHOTS.length) % SHOTS.length;
    this.t = t;
    this.duration = duration;
    this.fresh = true;
  }
  update(dt, boat, time, cycle, waterHeight) {
    let shot = SHOTS[this.index];
    this.t += dt / (this.duration || shot.dur);
    if (this.t >= 1) {
      if (cycle) { this.setShot(this.index + 1); shot = SHOTS[this.index]; } else this.t = 1;
    }
    const want = new THREE.Vector3(boat.position.x, boat.position.y * 0.8, boat.position.z);
    if (this.fresh) { this.anchor.copy(want); this.heading = boat.rotation.y; this.floor = 0; }
    // a camera boat follows smoothly and does not copy every heave or yaw
    this.anchor.lerp(want, 1 - Math.exp(-dt * 2.2));
    this.heading += (boat.rotation.y - this.heading) * (1 - Math.exp(-dt * 0.6));
    this.fresh = false;
    const s = this.t * this.t * (3 - 2 * this.t) * 0.55 + this.t * 0.45;
    const [az, dist, height, mm, tx, ty, tz] = sample(shot.keys, s);
    const a = THREE.MathUtils.degToRad(az) - this.heading;
    const c = this.camera;
    c.position.set(this.anchor.x + Math.cos(a) * dist, height + this.anchor.y * 0.6, this.anchor.z + Math.sin(a) * dist);
    // handheld operator
    c.position.x += Math.sin(time * 0.73) * 0.06 + Math.sin(time * 1.9) * 0.018;
    c.position.y += Math.sin(time * 0.91 + 1) * 0.08 + Math.sin(time * 2.3) * 0.012;
    // ride over waves instead of dunking through them
    const need = Math.max(0, waterHeight + 0.9 - c.position.y);
    // snap when framing a new cut, otherwise ease
    this.floor += (need - this.floor) * (dt === 0 ? 1 : 1 - Math.exp(-dt * (need > this.floor ? 14 : 1.2)));
    // never under the surface, whatever the easing says
    this.floor = Math.max(this.floor, waterHeight + 0.4 - c.position.y);
    c.position.y += this.floor;
    this.target.set(tx, ty, tz).applyAxisAngle(new THREE.Vector3(0, 1, 0), this.heading).add(this.anchor);
    c.lookAt(this.target);
    c.rotateZ(Math.sin(time * 0.47) * 0.007);
    c.fov = 2 * Math.atan(20.25 / (2 * mm)) * 180 / Math.PI;
    c.updateProjectionMatrix();
    this.focus = c.position.distanceTo(this.target);
  }
}
