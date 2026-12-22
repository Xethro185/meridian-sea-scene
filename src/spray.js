// Airborne water: droplets, fine mist and funnel exhaust (CPU), spindrift off whitecaps (GPU).
import * as THREE from 'three';
import { NOISE_GLSL } from './common.js';
import { oceanUniforms, OCEAN_DISP_GLSL, CASCADES, bindOcean } from './ocean.js';
import { GUST_GLSL } from './water.js';
import { section, HALF_LEN } from './hull.js';
import { FUNNEL_TOP } from './model.js';

// lighting shared by every sprite: sky fill plus strong forward scattering toward the sun
const LIGHT_GLSL = /* glsl */`
uniform vec3 uSunColor; uniform vec3 uSunDir; uniform vec3 uSkyFill;
vec3 waterLight(vec3 world){
  float mu = max(dot(normalize(world - cameraPosition), uSunDir), 0.0);
  return uSkyFill*0.85 + uSunColor*(0.085 + 0.6*pow(mu, 8.0));
}`;

class Pool {
  constructor(scene, shared, fill, max, mist) {
    this.max = max; this.mist = mist;
    this.pos = new Float32Array(max * 3);
    this.vel = new Float32Array(max * 3);
    this.info = new Float32Array(max * 4); // alpha, size, seed, smoke
    this.age = new Float32Array(max);
    this.life = new Float32Array(max);
    this.base = new Float32Array(max * 2); // alpha, size
    this.head = 0;
    const g = new THREE.BufferGeometry();
    const attr = (a, n) => new THREE.BufferAttribute(a, n).setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('position', attr(this.pos, 3));
    g.setAttribute('velocity', attr(this.vel, 3));
    g.setAttribute('info', attr(this.info, 4));
    this.points = new THREE.Points(g, new THREE.ShaderMaterial({
      transparent: true, depthWrite: false,
      defines: mist ? { MIST: 1 } : {},
      uniforms: { uScale: shared.uPointScale, uSunColor: shared.uSunColor, uSunDir: shared.uSunDir, uSkyFill: fill },
      vertexShader: /* glsl */`
        attribute vec4 info; attribute vec3 velocity; uniform float uScale;
        varying float vAlpha; varying vec2 vAxis; varying float vRadius; varying float vSeed; varying vec3 vCol;
        ${LIGHT_GLSL}
        void main(){
          vec4 mv = modelViewMatrix*vec4(position,1.0);
          gl_Position = projectionMatrix*mv;
          float size = info.y*uScale/max(-mv.z, 0.5);
          vec4 c1 = projectionMatrix*modelViewMatrix*vec4(position + velocity/60.0, 1.0);
          vec2 streak = (c1.xy/c1.w - gl_Position.xy/gl_Position.w)*uScale/projectionMatrix[1][1];
          float len = min(length(streak), 40.0);
          #ifdef MIST
            len = 0.0;
          #endif
          float total = clamp(size + len, 1.0, 400.0);
          gl_PointSize = total;
          vAxis = len > 0.01 ? normalize(vec2(streak.x, -streak.y)) : vec2(1.0, 0.0);
          vRadius = clamp(size/total, 0.04, 1.0);
          vAlpha = info.x*min(size, 1.0)*clamp(2.0*size/(size+len), 0.25, 1.0);
          // fade anything that would smear across the lens
          vAlpha *= smoothstep(1.0, 5.0, -mv.z);
          vSeed = info.z;
          vCol = mix(waterLight(position), uSkyFill*0.12 + uSunColor*0.008, info.w);
        }`,
      fragmentShader: /* glsl */`
        varying float vAlpha; varying vec2 vAxis; varying float vRadius; varying float vSeed; varying vec3 vCol;
        ${NOISE_GLSL}
        void main(){
          vec2 p = gl_PointCoord*2.0-1.0;
          float t = clamp(dot(p, vAxis), -(1.0-vRadius), 1.0-vRadius);
          float d = length(p - vAxis*t)/vRadius;
          #ifdef MIST
            // ragged puff broken into clumps and droplets
            float n = fbm(p*2.3 + vSeed*37.0);
            float a = smoothstep(1.0, 0.1, d + (n-0.5)*1.5)*smoothstep(0.25, 0.75, n + 0.25*vnoise(p*11.0+vSeed*9.0))*vAlpha;
            a *= smoothstep(1.0, 0.8, max(abs(p.x), abs(p.y)));
          #else
            float a = (1.0 - smoothstep(0.35, 1.0, d))*vAlpha;
          #endif
          if(a<0.003) discard;
          gl_FragColor = vec4(vCol, a);
        }`,
    }));
    this.points.frustumCulled = false;
    this.points.renderOrder = mist ? 2 : 3;
    scene.add(this.points);
  }
  emit(p, v, life, size, alpha, smoke = 0) {
    const i = this.head; this.head = (this.head + 1) % this.max;
    this.pos.set([p.x, p.y, p.z], i * 3);
    this.vel.set([v.x, v.y, v.z], i * 3);
    this.age[i] = 0; this.life[i] = life;
    this.base[i * 2] = alpha; this.base[i * 2 + 1] = size;
    this.info[i * 4 + 2] = Math.random(); this.info[i * 4 + 3] = smoke;
  }
  update(dt, wind) {
    for (let i = 0; i < this.max; i++) {
      this.age[i] += dt;
      const t = this.age[i] / this.life[i];
      if (!(t < 1)) { this.info[i * 4] = 0; continue; }
      const k = i * 3, smoke = this.info[i * 4 + 3];
      const drag = Math.min(1, dt * (this.mist ? 1.8 : 0.45));
      this.vel[k] += (wind.x - this.vel[k]) * drag;
      this.vel[k + 2] += (wind.z - this.vel[k + 2]) * drag;
      if (smoke) this.vel[k + 1] += (0.7 - this.vel[k + 1]) * drag;
      else this.vel[k + 1] -= (this.mist ? 3.0 : 9.81) * dt;
      this.pos[k] += this.vel[k] * dt; this.pos[k + 1] += this.vel[k + 1] * dt; this.pos[k + 2] += this.vel[k + 2] * dt;
      const grow = this.mist ? 0.35 + 1.65 * Math.sqrt(t) : 1;
      this.info[i * 4] = this.base[i * 2] * Math.min(1, t * 8) * (1 - t) ** (this.mist ? 1.3 : 0.7);
      this.info[i * 4 + 1] = this.base[i * 2 + 1] * grow;
    }
    for (const n of ['position', 'velocity', 'info']) this.points.geometry.attributes[n].needsUpdate = true;
  }
}

export class Spray {
  constructor(scene, shared) {
    this.fill = { value: new THREE.Vector3(0.5, 0.6, 0.7) };
    this.drops = new Pool(scene, shared, this.fill, 9000, false);
    this.mist = new Pool(scene, shared, this.fill, 1400, true);
    this.smokeClock = 0;

    // spindrift: stateless particles, visible only where the sea is breaking
    const count = 24000;
    const seeds = new Float32Array(count * 3);
    for (let i = 0; i < seeds.length; i++) seeds[i] = Math.random();
    const dg = new THREE.BufferGeometry();
    dg.setAttribute('position', new THREE.BufferAttribute(seeds, 3));
    this.drift = new THREE.Points(dg, new THREE.ShaderMaterial({
      transparent: true, depthWrite: false,
      uniforms: { ...oceanUniforms(), uWindDir: shared.uWindDir, uWindSpeed: shared.uWindSpeed, uTime: shared.uTime, uScale: shared.uPointScale, uSunColor: shared.uSunColor, uSunDir: shared.uSunDir, uSkyFill: this.fill },
      vertexShader: /* glsl */`
        uniform float uScale; varying float vAlpha; varying float vSeed; varying vec3 vCol;
        uniform sampler2D uMoment0; uniform sampler2D uMoment1; uniform sampler2D uMoment2;
        ${OCEAN_DISP_GLSL}
        ${NOISE_GLSL}
        ${GUST_GLSL}
        ${LIGHT_GLSL}
        void main(){
          const float R = 190.0;
          float life = 0.9 + position.z*1.4;
          float age = fract(uTime/life + position.z*17.0);
          float clump = floor(float(gl_VertexID)/48.0);
          vec2 cell = hash22(vec2(clump, floor(uTime/2.3 + clump*0.37)));
          vec2 anchor = cameraPosition.xz + mod(cell*R - cameraPosition.xz, R) - R*0.5;
          anchor += (position.xy-0.5)*3.4;
          float foam = textureLod(uMoment1, anchor/${CASCADES[1].toFixed(4)}, 0.0).z + textureLod(uMoment0, anchor/${CASCADES[0].toFixed(4)}, 0.0).z*0.6
                     + textureLod(uMoment2, anchor/${CASCADES[2].toFixed(4)}, 0.0).z*0.25;
          float strength = smoothstep(0.55, 1.1, foam)*smoothstep(6.0, 14.0, uWindSpeed)*(0.4+gustAt(anchor));
          vec3 d = oceanDisp(anchor, 0.5);
          vec3 w = vec3(anchor.x, 0.0, anchor.y) + d;
          float t = age*life;
          w.xz += uWindDir*uWindSpeed*t*(0.25 + position.x*0.45);
          w.y += (0.5+position.y*2.0)*t - 1.6*t*t + 0.08;
          w += (vec3(vnoise(position.xy*40.0+t*3.0), vnoise(position.yz*40.0+t*3.0), vnoise(position.zx*40.0+t*3.0))-0.5)*t*1.6;
          vec4 mv = viewMatrix*vec4(w,1.0);
          gl_Position = projectionMatrix*mv;
          float size = (0.12 + 0.9*age)*uScale/max(-mv.z, 0.5);
          gl_PointSize = clamp(size, 1.0, 120.0);
          vSeed = position.x;
          vCol = waterLight(w);
          vAlpha = strength*sin(age*3.14159)*0.13*min(size,1.0)*smoothstep(3.0, 12.0, -mv.z);
          if(vAlpha < 0.003) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
        }`,
      fragmentShader: /* glsl */`
        varying float vAlpha; varying float vSeed; varying vec3 vCol;
        ${NOISE_GLSL}
        void main(){
          vec2 p = gl_PointCoord*2.0-1.0;
          float n = fbm(p*2.0 + vSeed*31.0);
          float a = smoothstep(1.0, 0.0, length(p) + (n-0.5)*1.3)*n*1.6*vAlpha;
          if(a<0.003) discard;
          gl_FragColor = vec4(vCol, a);
        }`,
    }));
    this.drift.frustumCulled = false;
    this.drift.renderOrder = 1;
    scene.add(this.drift);
  }

  /** a sheet of water thrown from the hull at station u */
  splash(physics, wind, u, side, power) {
    const boat = physics.boat;
    const z = section(u, 0.55).z;
    const p = new THREE.Vector3(u * HALF_LEN, 0.03 + Math.random() * 0.2, side * (z + 0.08)).applyMatrix4(boat.matrixWorld);
    const v = new THREE.Vector3(0.3, 0, side).applyQuaternion(boat.quaternion).multiplyScalar((0.3 + Math.random() * 1.8) * (0.4 + power));
    v.y = (0.5 + Math.random() * Math.random() * 4.2) * power + 0.3;
    v.addScaledVector(physics.vel, 0.7).addScaledVector(wind, 0.08);
    return { p, v };
  }

  update(dt, ocean, physics, wind) {
    bindOcean(this.drift.material.uniforms, ocean);
    const speed = Math.hypot(physics.vel.x, physics.vel.z);
    const rate = Math.min(1.2, Math.max(0, physics.impact - 0.1) * 1.3 + speed * 0.11);
    if (rate > 0.08) {
      const n = Math.floor(rate * 3200 * dt + Math.random());
      for (let i = 0; i < n; i++) {
        const { p, v } = this.splash(physics, wind, 0.5 + Math.random() * 0.48, Math.random() < 0.5 ? -1 : 1, rate);
        this.drops.emit(p, v, 0.4 + Math.random() * 1.1, 0.006 + Math.random() ** 3 * 0.05, 0.75);
      }
      const m = Math.floor(rate * 110 * dt + Math.random());
      for (let i = 0; i < m; i++) {
        const { p, v } = this.splash(physics, wind, 0.55 + Math.random() * 0.43, Math.random() < 0.5 ? -1 : 1, rate * 0.7);
        this.mist.emit(p, v.multiplyScalar(0.7), 0.6 + Math.random() * 1.0, 0.2 + Math.random() * 0.45, 0.3 + rate * 0.2);
      }
    }
    // funnel exhaust
    this.smokeClock += dt * (10 + Math.abs(physics.throttle) * 30);
    while (this.smokeClock > 1) {
      this.smokeClock -= 1;
      const p = FUNNEL_TOP.clone().applyMatrix4(physics.boat.matrixWorld);
      const v = new THREE.Vector3((Math.random() - 0.5) * 0.3, 1.0 + Math.random() * 0.5, (Math.random() - 0.5) * 0.3).add(physics.vel);
      this.mist.emit(p, v, 1.8 + Math.random(), 0.22, 0.13 + Math.abs(physics.throttle) * 0.12, 1);
    }
    this.drops.update(dt, wind);
    this.mist.update(dt, wind);
  }
}
