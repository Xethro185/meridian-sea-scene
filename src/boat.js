// Flag animation and rigid-body motion. The model lives in model.js.
import * as THREE from 'three';
import { HALF_LEN, halfBeam, sheer, keel } from './hull.js';

/** pennant streams with the apparent wind */
export function animateFlag(boat, time, windAngleWorld, speed) {
  boat.userData.flags.forEach(({ mesh, base, w }, n) => {
    const p = mesh.geometry.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const x = base[i * 3], y = base[i * 3 + 1];
      const s = -x / w;
      const droop = Math.max(0, 1 - speed / 9) * s * s * 0.45;
      const flap = Math.sin(s * 9 - time * (4 + speed) + y * 4 + n) * 0.1 + Math.sin(s * 17 - time * (7 + speed * 1.4)) * 0.03;
      p.setXYZ(i, x * (1 - droop * 0.5), y * (1 - 0.25 * s) - droop, flap * s);
    }
    p.needsUpdate = true;
    mesh.geometry.computeVertexNormals();
    // local -x points downwind
    mesh.rotation.y = -windAngleWorld + Math.PI - boat.rotation.y;
  });
}

/** Rigid-body motion driven by water heights under the hull. */
export class BoatPhysics {
  constructor(boat) {
    this.boat = boat;
    this.vel = new THREE.Vector3();
    this.omega = new THREE.Vector3(); // boat space
    this.throttle = 0;
    this.rudder = 0;
    this.points = [];
    for (const u of [-0.88, -0.55, -0.2, 0.15, 0.5, 0.8]) {
      for (const s of [-1, 0, 1]) {
        const w = halfBeam(u);
        const x = u * HALF_LEN, z = s * w * 0.62;
        const y = s === 0 ? keel(u) : keel(u) * 0.55;
        this.points.push({ p: new THREE.Vector3(x, y, z), area: w * 1.9 * 0.62 * (s === 0 ? 0.36 : 0.32), top: sheer(u) });
      }
    }
    const rho = 1025, g = 9.81;
    let V = 0, xb = 0;
    for (const q of this.points) { const v = q.area * Math.max(0, -q.p.y - 0.13); V += v; xb += v * q.p.x; }
    this.mass = rho * V;
    this.com = new THREE.Vector3(xb / V, -0.15, 0);
    this.g = g; this.rho = rho;
    this.inertia = new THREE.Vector3(this.mass * 1.6, this.mass * 9.5, this.mass * 9.0); // roll, yaw, pitch
    this.impact = 0;
  }
  probePoints(out) {
    this.boat.updateMatrixWorld();
    const v = new THREE.Vector3();
    this.points.forEach((q, i) => { v.copy(q.p).applyMatrix4(this.boat.matrixWorld); out[i].set(v.x, v.z); });
  }
  step(dt, heights, wind) {
    const b = this.boat, q = b.quaternion;
    const n = 4, h = dt / n;
    this.impact *= Math.exp(-dt * 4);
    for (let s = 0; s < n; s++) {
      b.updateMatrixWorld();
      const force = new THREE.Vector3(0, -this.mass * this.g, 0);
      const torque = new THREE.Vector3();
      const comW = this.com.clone().applyMatrix4(b.matrixWorld);
      const wW = this.omega.clone().applyQuaternion(q);
      let wet = 0;
      this.points.forEach((pt, i) => {
        const w = pt.p.clone().applyMatrix4(b.matrixWorld);
        const depth = Math.min(heights[i] - w.y, pt.top - pt.p.y);
        if (depth <= 0) return;
        wet++;
        const r = w.clone().sub(comW);
        const v = wW.clone().cross(r).add(this.vel);
        const fy = this.rho * this.g * pt.area * depth - v.y * pt.area * this.rho * 1.15 * Math.min(1, depth * 3);
        const f = new THREE.Vector3(0, fy, 0);
        if (v.y < -0.55) this.impact = Math.max(this.impact, -v.y - 0.55);
        force.add(f); torque.add(r.cross(f));
      });
      const fwd = new THREE.Vector3(1, 0, 0).applyQuaternion(q); fwd.y = 0; fwd.normalize();
      const side = new THREE.Vector3(-fwd.z, 0, fwd.x);
      const vf = this.vel.dot(fwd), vs = this.vel.dot(side);
      const k = wet / this.points.length;
      force.addScaledVector(fwd, this.mass * (this.throttle * 1.5 - vf * 0.28 - vf * Math.abs(vf) * 0.04) * k * 2);
      force.addScaledVector(side, -vs * this.mass * 1.6 * k);
      force.addScaledVector(wind, this.mass * 0.0012);
      this.vel.addScaledVector(force, h / this.mass);
      const inv = q.clone().invert();
      const t = torque.applyQuaternion(inv);
      t.y += -this.rudder * (vf * 0.5 + this.throttle * 0.6) * this.inertia.y * 0.22;
      // righting moment from a ballasted keel
      const up = new THREE.Vector3(0, 1, 0).applyQuaternion(inv);
      t.x += up.z * this.mass * this.g * 0.5;
      this.omega.x += (t.x / this.inertia.x) * h;
      this.omega.y += (t.y / this.inertia.y) * h;
      this.omega.z += (t.z / this.inertia.z) * h;
      this.omega.x *= Math.exp(-h * 1.3);
      this.omega.y *= Math.exp(-h * 1.2);
      this.omega.z *= Math.exp(-h * 1.2);
      // integrate about the centre of mass
      const w2 = this.omega.clone().applyQuaternion(q);
      const ang = w2.length();
      const newCom = comW.addScaledVector(this.vel, h);
      if (ang > 1e-6) q.premultiply(new THREE.Quaternion().setFromAxisAngle(w2.divideScalar(ang), ang * h)).normalize();
      b.position.copy(newCom).sub(this.com.clone().applyQuaternion(q));
    }
    b.updateMatrixWorld();
  }
}
