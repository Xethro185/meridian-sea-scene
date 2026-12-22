// Spectral ocean: JONSWAP wind sea + swell, evolved and inverse-FFT'd on the GPU.
import * as THREE from 'three';
import { Pass, makeTarget } from './common.js';

export const N = 256;
export const CASCADES = [617, 131, 29, 7.3]; // tile sizes in metres
const G = 9.81;

// Band limits so each wavenumber lives in exactly one cascade.
const BANDS = [0, (2 * Math.PI / CASCADES[1]) * 5, (2 * Math.PI / CASCADES[2]) * 5, (2 * Math.PI / CASCADES[3]) * 5, 1e9];

function rng(seed) {
  return () => {
    seed = (seed + 0x6D2B79F5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function lgamma(x) {
  const c = [76.18009172947146, -86.50532032941677, 24.01409824083091, -1.231739572450155, 0.1208650973866179e-2, -0.5395239384953e-5];
  let y = x, ser = 1.000000000190015;
  const tmp = x + 5.5 - (x + 0.5) * Math.log(x + 5.5);
  for (const v of c) ser += v / ++y;
  return -tmp + Math.log(2.5066282746310005 * ser / x);
}
// cos^2s directional spreading, normalised over the circle
function spread(dTheta, s) {
  const norm = Math.exp(lgamma(s + 1) - lgamma(s + 0.5)) / (2 * Math.sqrt(Math.PI));
  return norm * Math.pow(Math.abs(Math.cos(dTheta / 2)), 2 * s);
}

function spectrum(kx, kz, p) {
  const k = Math.hypot(kx, kz);
  const w = Math.sqrt(G * k);
  const dwdk = G / (2 * w);
  const theta = Math.atan2(kz, kx);

  // wind sea (JONSWAP, fetch limited)
  const U = Math.max(p.windSpeed, 0.5), F = p.fetch * 1000;
  const alpha = 0.076 * Math.pow((U * U) / (F * G), 0.22);
  const wp = Math.max(22 * Math.pow((G * G) / (U * F), 1 / 3), 0.855 * G / U);
  const sigma = w <= wp ? 0.07 : 0.09;
  const r = Math.exp(-((w - wp) ** 2) / (2 * sigma * sigma * wp * wp));
  const Sw = (alpha * G * G) / w ** 5 * Math.exp(-1.25 * (wp / w) ** 4) * Math.pow(3.3, r);
  const sw = Math.max(1.0, w <= wp ? 9 * (w / wp) ** 5 : 9 * (w / wp) ** -2.0);
  let S = Sw * spread(theta - p.windDir, Math.min(sw, 30));

  // long swell from a distant storm
  const ws = (2 * Math.PI) / p.swellPeriod;
  const Ss = (5 / 16) * p.swellHeight ** 2 * ws ** 4 / w ** 5 * Math.exp(-1.25 * (ws / w) ** 4);
  S += Ss * spread(theta - p.swellDir, 28);

  return (S * dwdk / k) * Math.exp(-k * k * 0.008 * 0.008);
}

const FFT_FRAG = /* glsl */`
uniform sampler2D src0; uniform sampler2D src1; uniform float subSize; uniform int horizontal;
layout(location=0) out vec4 o0; layout(location=1) out vec4 o1;
vec2 cmul(vec2 a, vec2 b){ return vec2(a.x*b.x-a.y*b.y, a.x*b.y+a.y*b.x); }
void main(){
  ivec2 px = ivec2(gl_FragCoord.xy);
  float index = float(horizontal==1 ? px.x : px.y);
  float even = floor(index/subSize)*(subSize*0.5) + mod(index, subSize*0.5);
  ivec2 a = horizontal==1 ? ivec2(int(even), px.y) : ivec2(px.x, int(even));
  ivec2 b = horizontal==1 ? ivec2(a.x + ${N / 2}, a.y) : ivec2(a.x, a.y + ${N / 2});
  float ang = 6.28318530718*index/subSize;
  vec2 tw = vec2(cos(ang), sin(ang));
  vec4 e = texelFetch(src0, a, 0), o = texelFetch(src0, b, 0);
  o0 = e + vec4(cmul(tw, o.xy), cmul(tw, o.zw));
  e = texelFetch(src1, a, 0); o = texelFetch(src1, b, 0);
  o1 = e + vec4(cmul(tw, o.xy), cmul(tw, o.zw));
}`;

const EVOLVE_FRAG = /* glsl */`
uniform sampler2D h0; uniform float time; uniform float size;
layout(location=0) out vec4 o0; layout(location=1) out vec4 o1;
vec2 cmul(vec2 a, vec2 b){ return vec2(a.x*b.x-a.y*b.y, a.x*b.y+a.y*b.x); }
vec2 muli(vec2 a){ return vec2(-a.y, a.x); }
void main(){
  ivec2 px = ivec2(gl_FragCoord.xy);
  vec2 n = vec2(px); n -= step(vec2(${N / 2}.0), n)*${N}.0;
  vec2 k = n*6.28318530718/size;
  float kl = max(length(k), 1e-6);
  float wt = sqrt(9.81*kl)*time;
  vec2 e = vec2(cos(wt), sin(wt));
  vec4 s = texelFetch(h0, px, 0);
  vec2 h = cmul(s.xy, e) + cmul(s.zw, vec2(e.x, -e.y));
  vec2 ih = muli(h);
  vec2 Dx = ih*k.x/kl, Dz = ih*k.y/kl;
  vec2 Dxz = -h*k.x*k.y/kl;
  vec2 Sx = ih*k.x, Sz = ih*k.y;
  vec2 Dxx = -h*k.x*k.x/kl, Dzz = -h*k.y*k.y/kl;
  o0 = vec4(Dx + muli(h), Dz + muli(Dxz));
  o1 = vec4(Sx + muli(Sz), Dxx + muli(Dzz));
}`;

const ASSEMBLE_FRAG = /* glsl */`
uniform sampler2D f0; uniform sampler2D f1; uniform sampler2D prev;
uniform float chop; uniform float dt; uniform float foamBias; uniform float foamDecay; uniform float foamGain;
layout(location=0) out vec4 oDisp; layout(location=1) out vec4 oDeriv; layout(location=2) out vec4 oMoment;
void main(){
  ivec2 px = ivec2(gl_FragCoord.xy);
  vec4 a = texelFetch(f0, px, 0), b = texelFetch(f1, px, 0);
  float Dx = a.x*chop, Dy = a.y, Dz = a.z*chop, Dxz = a.w*chop;
  float Dxx = b.z*chop, Dzz = b.w*chop;
  float J = (1.0+Dxx)*(1.0+Dzz) - Dxz*Dxz;
  float old = texelFetch(prev, px, 0).z;
  float breaking = clamp((foamBias - J)*foamGain, 0.0, 1.0);
  float foam = max(old*exp(-dt*foamDecay), breaking);
  oDisp = vec4(Dx, Dy, Dz, J);
  oDeriv = vec4(b.x, b.y, Dxx, Dzz);
  oMoment = vec4(b.x*b.x, b.y*b.y, foam, 1.0);
}`;

export class Ocean {
  constructor(renderer, params) {
    this.renderer = renderer;
    this.params = params;
    const o = { count: 2 };
    this.ping = makeTarget(N, N, o);
    this.pong = makeTarget(N, N, o);
    this.fft = new Pass(FFT_FRAG, { src0: { value: null }, src1: { value: null }, subSize: { value: 2 }, horizontal: { value: 1 } });
    this.evolve = new Pass(EVOLVE_FRAG, { h0: { value: null }, time: { value: 0 }, size: { value: 1 } });
    this.assemble = new Pass(ASSEMBLE_FRAG, {
      f0: { value: null }, f1: { value: null }, prev: { value: null },
      chop: { value: 1 }, dt: { value: 0.016 }, foamBias: { value: 0.5 }, foamDecay: { value: 0.35 }, foamGain: { value: 3 },
    });
    const rep = { type: THREE.HalfFloatType, filter: THREE.LinearFilter, wrap: THREE.RepeatWrapping, mips: true, count: 3 };
    this.cascades = CASCADES.map((size) => {
      const h0 = new THREE.DataTexture(new Float32Array(N * N * 4), N, N, THREE.RGBAFormat, THREE.FloatType);
      return { size, h0, out: [makeTarget(N, N, rep), makeTarget(N, N, rep)], idx: 0 };
    });
    this.rebuild();
  }

  rebuild() {
    this.cascades.forEach((c, ci) => {
      const rand = rng(1234 + ci * 77);
      const gauss = () => Math.sqrt(-2 * Math.log(rand() + 1e-12)) * Math.cos(2 * Math.PI * rand());
      const dk = (2 * Math.PI) / c.size;
      const h = new Float32Array(N * N * 2);
      let foldVar = 0; // variance of the surface compression (1 - Jacobian)
      for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
        const gr = gauss(), gi = gauss();
        const nx = x < N / 2 ? x : x - N, ny = y < N / 2 ? y : y - N;
        const kx = nx * dk, kz = ny * dk, k = Math.hypot(kx, kz);
        if (k < BANDS[ci] || k >= BANDS[ci + 1] || k === 0 || x === N / 2 || y === N / 2) continue;
        const amp = Math.sqrt(spectrum(kx, kz, this.params)) * dk * 0.5;
        h[(y * N + x) * 2] = gr * amp;
        h[(y * N + x) * 2 + 1] = gi * amp;
        foldVar += 2 * k * k * amp * amp * (gr * gr + gi * gi);
      }
      const d = c.h0.image.data;
      for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
        const i = y * N + x, m = ((N - y) % N) * N + ((N - x) % N);
        d[i * 4] = h[i * 2]; d[i * 4 + 1] = h[i * 2 + 1];
        d[i * 4 + 2] = h[m * 2]; d[i * 4 + 3] = -h[m * 2 + 1];
      }
      c.h0.needsUpdate = true;
      c.sigma = Math.max(Math.sqrt(foldVar), 1e-3);
    });
  }

  update(time, dt) {
    const r = this.renderer, p = this.params;
    const au = this.assemble.uniforms;
    au.chop.value = p.choppiness;
    au.dt.value = dt;
    this.cascades.forEach((c, ci) => {
      this.evolve.uniforms.h0.value = c.h0;
      this.evolve.uniforms.time.value = time;
      this.evolve.uniforms.size.value = c.size;
      this.evolve.render(r, this.ping);
      let src = this.ping, dst = this.pong;
      for (let horizontal = 1; horizontal >= 0; horizontal--) {
        for (let s = 2; s <= N; s *= 2) {
          const u = this.fft.uniforms;
          u.src0.value = src.textures[0]; u.src1.value = src.textures[1];
          u.subSize.value = s; u.horizontal.value = horizontal;
          this.fft.render(r, dst);
          [src, dst] = [dst, src];
        }
      }
      const prev = c.out[c.idx];
      c.idx ^= 1;
      au.f0.value = src.textures[0]; au.f1.value = src.textures[1];
      au.prev.value = prev.textures[2];
      // whitecaps: break where compression is z standard deviations out, z falling as wind rises
      const z = THREE.MathUtils.clamp(3.5 - p.windSpeed * 0.095, 1.6, 3.4) - (p.whitecaps - 0.5) * 2.2;
      const sigma = c.sigma * p.choppiness;
      au.foamBias.value = 1 - z * sigma;
      au.foamDecay.value = [0.2, 0.3, 0.75, 1.6][ci];
      au.foamGain.value = 1.6 / Math.max(sigma, 0.02);
      this.assemble.render(r, c.out[c.idx]);
    });
  }

  textures(ci) {
    const c = this.cascades[ci];
    return c.out[c.idx].textures;
  }
}

// Shared uniforms + sampling helpers for any shader that needs the sea surface.
export function oceanUniforms() {
  const u = {};
  for (let i = 0; i < 4; i++) {
    u['uDisp' + i] = { value: null };
    u['uDeriv' + i] = { value: null };
    u['uMoment' + i] = { value: null };
  }
  return u;
}
export function bindOcean(uniforms, ocean) {
  for (let i = 0; i < 4; i++) {
    const [d, s, m] = ocean.textures(i);
    if (uniforms['uDisp' + i]) uniforms['uDisp' + i].value = d;
    if (uniforms['uDeriv' + i]) uniforms['uDeriv' + i].value = s;
    if (uniforms['uMoment' + i]) uniforms['uMoment' + i].value = m;
  }
}
const [L0, L1, L2, L3] = CASCADES.map((v) => v.toFixed(4));
export const OCEAN_DISP_GLSL = /* glsl */`
uniform sampler2D uDisp0; uniform sampler2D uDisp1; uniform sampler2D uDisp2; uniform sampler2D uDisp3;
// spacing = distance between samples, used to pick mip levels and avoid aliasing
vec3 oceanDisp(vec2 p, float spacing){
  vec3 d = textureLod(uDisp0, p/${L0}, log2(max(spacing*${N}.0/${L0},1.0))).xyz;
  d += textureLod(uDisp1, p/${L1}, log2(max(spacing*${N}.0/${L1},1.0))).xyz;
  d += textureLod(uDisp2, p/${L2}, log2(max(spacing*${N}.0/${L2},1.0))).xyz;
  d += textureLod(uDisp3, p/${L3}, log2(max(spacing*${N}.0/${L3},1.0))).xyz;
  return d;
}
// height of the surface above world position p (undoes horizontal choppiness)
float oceanHeight(vec2 p){
  vec2 q = p;
  for(int i=0;i<4;i++) q = p - oceanDisp(q, 0.0).xz;
  return oceanDisp(q, 0.0).y;
}`;
