// Local fluid simulation around the boat (wave equation with a moving solid hull),
// plus GPU probes that report sea height back to the CPU for buoyancy.
import * as THREE from 'three';
import { Pass, makeTarget, NOISE_GLSL } from './common.js';
import { oceanUniforms, bindOcean, OCEAN_DISP_GLSL } from './ocean.js';
import { HULL_GLSL, HALF_LEN } from './hull.js';

export const SIM_SIZE = 72; // metres covered
const SIM_RES = 512;
const CELL = SIM_SIZE / SIM_RES;
const STEP = 1 / 60;

const SIM_FRAG = /* glsl */`
uniform sampler2D prev; uniform vec2 origin; uniform ivec2 shift;
uniform mat4 boatInv; uniform vec2 boatPos; uniform float throttle; uniform float time; uniform vec2 wind;
out vec4 o;
${OCEAN_DISP_GLSL}
${HULL_GLSL}
${NOISE_GLSL}
vec4 fetchPrev(ivec2 p){
  if(any(lessThan(p, ivec2(0))) || any(greaterThanEqual(p, ivec2(${SIM_RES})))) return vec4(0.0);
  return texelFetch(prev, p, 0);
}
void main(){
  ivec2 px = ivec2(gl_FragCoord.xy);
  ivec2 q = px + shift;
  vec2 world = origin + (vec2(px)+0.5)*${CELL.toFixed(6)};
  vec4 c = fetchPrev(q);

  // how deeply the hull is immersed below the local sea surface at this cell
  float depth = 0.0, margin = -10.0;
  if(distance(world, boatPos) < 9.0){
    float sea = oceanDisp(world, 0.3).y;
    vec3 local = (boatInv*vec4(world.x, sea, world.y, 1.0)).xyz;
    margin = hullInside(local);
    float u = clamp(local.x/${HALF_LEN.toFixed(3)}, -1.0, 1.0);
    depth = smoothstep(-0.12, 0.3, margin)*clamp(local.y - hullKeel(u), 0.0, 1.4);
  }

  vec4 l = fetchPrev(q+ivec2(-1,0)), r = fetchPrev(q+ivec2(1,0));
  vec4 d = fetchPrev(q+ivec2(0,-1)), u = fetchPrev(q+ivec2(0,1));
  // cells deep inside the hull are solid: mirror the centre value (reflecting wall)
  float hl = l.a > 0.55 ? c.r : l.r, hr = r.a > 0.55 ? c.r : r.r;
  float hd = d.a > 0.55 ? c.r : d.r, hu = u.a > 0.55 ? c.r : u.r;
  float lap = hl+hr+hd+hu - 4.0*c.r;
  float h = c.r + (c.r - c.g)*0.986 + lap*0.17;
  float dd = depth - c.a;
  h += clamp(dd, -0.05, 0.05)*0.3*(1.0 - smoothstep(0.5, 1.0, depth));
  h += (hl+hr+hd+hu)*0.25*0.004 - c.r*0.004;
  // absorbing border
  vec2 e = min(vec2(px), vec2(${SIM_RES - 1}) - vec2(px))/40.0;
  h *= mix(0.9, 0.999, clamp(min(e.x,e.y), 0.0, 1.0));
  h = clamp(h, -0.18, 0.18);

  // foam: churned where the hull slaps the water and behind the propeller
  float foam = (l.b+r.b+d.b+u.b)*0.25*0.25 + c.b*0.75;
  foam *= exp(-${STEP.toFixed(5)}*0.9);
  float edge = 1.0 - smoothstep(0.0, 0.35, abs(margin));
  float n = fbm(world*3.1 + time*0.7);
  foam += edge*smoothstep(0.004, 0.03, abs(dd))*n*n*0.16;
  foam += smoothstep(0.01, 0.035, abs(h - c.r))*0.012*n;
  if(abs(throttle) > 0.01 && margin > -10.0){
    vec3 local = (boatInv*vec4(world.x, 0.0, world.y, 1.0)).xyz;
    vec2 s = vec2(local.x + ${(HALF_LEN + 0.35).toFixed(3)}, local.z);
    float wash = exp(-dot(s,s)*2.2)*abs(throttle);
    foam += wash*0.22*(0.4+fbm(world*5.0 - time*3.0));
    h += wash*(fbm(world*4.0 + time*5.0)-0.5)*0.05;
  }
  o = vec4(h, c.r, clamp(foam, 0.0, 1.4), depth);
}`;

export class Interaction {
  constructor(renderer) {
    this.renderer = renderer;
    const o = { filter: THREE.LinearFilter };
    this.rt = [makeTarget(SIM_RES, SIM_RES, o), makeTarget(SIM_RES, SIM_RES, o)];
    this.idx = 0;
    this.origin = new THREE.Vector2(-SIM_SIZE / 2, -SIM_SIZE / 2);
    this.acc = 0;
    this.pass = new Pass(SIM_FRAG, {
      ...oceanUniforms(),
      prev: { value: null }, origin: { value: this.origin }, shift: { value: new THREE.Vector2() },
      boatInv: { value: new THREE.Matrix4() }, boatPos: { value: new THREE.Vector2() },
      throttle: { value: 0 }, time: { value: 0 }, wind: { value: new THREE.Vector2() },
    });
  }
  get texture() { return this.rt[this.idx].texture; }

  update(dt, ocean, boat, throttle, time) {
    const u = this.pass.uniforms;
    bindOcean(u, ocean);
    this.acc = Math.min(this.acc + dt, STEP * 3);
    while (this.acc >= STEP) {
      this.acc -= STEP;
      // keep the window centred on the boat, moving in whole cells
      const sx = Math.round((boat.position.x - SIM_SIZE / 2 - this.origin.x) / CELL);
      const sy = Math.round((boat.position.z - SIM_SIZE / 2 - this.origin.y) / CELL);
      this.origin.x += sx * CELL;
      this.origin.y += sy * CELL;
      u.shift.value.set(sx, sy);
      u.prev.value = this.texture;
      u.boatInv.value.copy(boat.matrixWorld).invert();
      u.boatPos.value.set(boat.position.x, boat.position.z);
      u.throttle.value = throttle;
      u.time.value = time;
      this.idx ^= 1;
      this.pass.render(this.renderer, this.rt[this.idx]);
    }
  }
}

export const PROBE_COUNT = 32;
export class Probes {
  constructor(renderer) {
    this.renderer = renderer;
    this.rt = makeTarget(PROBE_COUNT, 1);
    this.points = Array.from({ length: PROBE_COUNT }, () => new THREE.Vector2());
    this.heights = new Float32Array(PROBE_COUNT);
    this.buffer = new Float32Array(PROBE_COUNT * 4);
    this.pending = false;
    this.ready = false;
    this.pass = new Pass(/* glsl */`
      ${OCEAN_DISP_GLSL}
      uniform vec2 points[${PROBE_COUNT}];
      out vec4 o;
      void main(){ o = vec4(oceanHeight(points[int(gl_FragCoord.x)]), 0.0, 0.0, 1.0); }`,
      { ...oceanUniforms(), points: { value: this.points } });
  }
  update(ocean, blocking = false) {
    if (blocking) {
      bindOcean(this.pass.uniforms, ocean);
      this.pass.render(this.renderer, this.rt);
      this.renderer.readRenderTargetPixels(this.rt, 0, 0, PROBE_COUNT, 1, this.buffer);
      for (let i = 0; i < PROBE_COUNT; i++) this.heights[i] = this.buffer[i * 4];
      this.ready = true;
      return;
    }
    if (this.pending) return;
    bindOcean(this.pass.uniforms, ocean);
    this.pass.render(this.renderer, this.rt);
    this.pending = true;
    const async = new Float32Array(PROBE_COUNT * 4);
    this.renderer.readRenderTargetPixelsAsync(this.rt, 0, 0, PROBE_COUNT, 1, async).then(() => {
      for (let i = 0; i < PROBE_COUNT; i++) this.heights[i] = async[i * 4];
      this.pending = false;
      this.ready = true;
    });
  }
}
