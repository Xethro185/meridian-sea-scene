// Physically based sky (Rayleigh + Mie) with a ray-marched cloud layer, baked to an HDR equirect.
import * as THREE from 'three';
import { Pass, makeTarget, EQUIRECT_GLSL } from './common.js';

const RP = 6360e3, RA = 6420e3;
const BR = [5.802e-6, 13.558e-6, 33.1e-6], BM = 5e-6, HR = 8000, HM = 1200;
const BO = [0.65e-6, 1.881e-6, 0.085e-6]; // ozone
export const SUN_INTENSITY = 20;

const SKY_FRAG = /* glsl */`
uniform vec3 sunDir; uniform float coverage; uniform float haze; uniform vec3 sunColor;
out vec4 o;
${EQUIRECT_GLSL}
const float RP = ${RP.toFixed(1)}, RA = ${RA.toFixed(1)};
const vec3 BR = vec3(${BR.join(',')});
const float BM = ${BM};
const vec3 BO = vec3(${BO.join(',')});
float ozone(float h){ return max(0.0, 1.0 - abs(h-25000.0)/15000.0); }
float raySphere(vec3 ro, vec3 rd, float r){
  float b = dot(ro,rd), c = dot(ro,ro)-r*r, d = b*b-c;
  return d<0.0 ? -1.0 : -b+sqrt(d);
}
vec3 atmosphere(vec3 rd){
  vec3 ro = vec3(0.0, RP+30.0, 0.0);
  float tmax = raySphere(ro, rd, RA);
  float mu = dot(rd, sunDir), g = 0.78;
  float pr = 3.0/(16.0*3.14159)*(1.0+mu*mu);
  float pm = 3.0/(8.0*3.14159)*((1.0-g*g)*(1.0+mu*mu))/((2.0+g*g)*pow(1.0+g*g-2.0*g*mu, 1.5));
  vec3 sumR = vec3(0), sumM = vec3(0); float odR = 0.0, odM = 0.0, odO = 0.0, t = 0.0;
  for(int i=0;i<32;i++){
    float a = float(i+1)/32.0; float tn = tmax*a*a; float ds = tn-t;
    vec3 p = ro + rd*(t+ds*0.5); t = tn;
    float h = max(length(p)-RP, 0.0);
    float dr = exp(-h/${HR.toFixed(1)})*ds, dm = exp(-h/${HM.toFixed(1)})*ds*haze;
    odR += dr; odM += dm; odO += ozone(h)*ds;
    float tl = raySphere(p, sunDir, RA), lo = 0.0, lr = 0.0, lm = 0.0, lt = 0.0; bool shadow = false;
    for(int j=0;j<8;j++){
      float b = float(j+1)/8.0; float ln = tl*b*b; float lds = ln-lt;
      vec3 lp = p + sunDir*(lt+lds*0.5); lt = ln;
      float lh = length(lp)-RP;
      if(lh < -500.0){ shadow = true; break; }
      lo += ozone(lh)*lds;
      lr += exp(-max(lh,0.0)/${HR.toFixed(1)})*lds; lm += exp(-max(lh,0.0)/${HM.toFixed(1)})*lds*haze;
    }
    if(shadow) continue;
    vec3 att = exp(-(BR*(odR+lr) + BM*1.1*(odM+lm) + BO*(odO+lo)));
    sumR += att*dr; sumM += att*dm;
  }
  vec3 col = ${SUN_INTENSITY.toFixed(1)}*(sumR*BR*pr + sumM*BM*pm);
  // cheap multiple-scattering fill
  col += ${SUN_INTENSITY.toFixed(1)}*sumR*BR*0.03*smoothstep(-0.1,0.3,sunDir.y);
  return col;
}
float hash13(vec3 p){ p = fract(p*0.1031); p += dot(p, p.zyx+31.32); return fract((p.x+p.y)*p.z); }
float noise3(vec3 p){
  vec3 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f);
  return mix(mix(mix(hash13(i), hash13(i+vec3(1,0,0)), f.x), mix(hash13(i+vec3(0,1,0)), hash13(i+vec3(1,1,0)), f.x), f.y),
             mix(mix(hash13(i+vec3(0,0,1)), hash13(i+vec3(1,0,1)), f.x), mix(hash13(i+vec3(0,1,1)), hash13(i+vec3(1,1,1)), f.x), f.y), f.z);
}
float fbm3(vec3 p, int oct){
  float a = 0.5, s = 0.0;
  for(int i=0;i<6;i++){ if(i>=oct) break; s += a*noise3(p); p = p*2.03 + vec3(1.7,9.2,3.1); a *= 0.5; }
  return s;
}
const float CB = 1400.0, CT = 3200.0;
float density(vec3 p, int oct){
  float h = (p.y-CB)/(CT-CB);
  if(h<0.0 || h>1.0) return 0.0;
  float base = fbm3(p*vec3(0.00033,0.0005,0.00033), oct);
  float weather = noise3(p*0.000085 + 7.0);
  float cov = coverage*(0.55 + 0.9*weather);
  float shape = smoothstep(0.0, 0.12, h)*smoothstep(1.0, 0.25, h);
  float d = base*shape - (1.0 - cov)*0.62;
  if(d>0.0) d -= (1.0 - fbm3(p*0.0024, 3))*0.11;
  return max(d, 0.0)*3.2;
}
void main(){
  vec2 uv = gl_FragCoord.xy/vec2(textureSize_);
  float phi = (uv.x-0.5)*6.28318530718, th = (uv.y-0.5)*3.14159265359;
  vec3 rd = vec3(cos(th)*cos(phi), sin(th), cos(th)*sin(phi));
  bool below = rd.y < 0.0;
  vec3 dir = vec3(rd.x, max(rd.y, 0.002), rd.z); dir = normalize(dir);
  vec3 sky = atmosphere(dir);
  vec3 zenith = atmosphere(normalize(vec3(sunDir.x*-0.3, 1.0, sunDir.z*-0.3)));
  vec3 col = sky;
  if(dir.y > 0.004 && coverage > 0.01){
    float t0 = CB/dir.y, t1 = CT/dir.y;
    t1 = min(t1, t0 + 9000.0);
    float steps = 64.0, ds = (t1-t0)/steps;
    float t = t0 + ds*hash13(vec3(gl_FragCoord.xy, 1.0));
    float trans = 1.0; vec3 acc = vec3(0);
    float mu = dot(dir, sunDir);
    float phase = mix(0.08, 0.55*pow(max(mu,0.0), 8.0) + 0.12, 0.6);
    vec3 amb = zenith*1.1 + sky*0.25;
    for(int i=0;i<64;i++){
      vec3 p = dir*t; float d = density(p, 5);
      if(d>0.001){
        float od = 0.0, ls = 70.0; vec3 lp = p;
        for(int j=0;j<6;j++){ lp += sunDir*ls; od += density(lp, 4)*ls; ls *= 1.5; }
        float sunT = exp(-od*0.012) + 0.18*exp(-od*0.0022);
        float h = clamp((p.y-CB)/(CT-CB), 0.0, 1.0);
        vec3 lit = sunColor*sunT*phase*0.75 + amb*(0.35+0.75*h);
        float a = 1.0 - exp(-d*ds*0.012);
        acc += trans*a*lit; trans *= 1.0-a;
        if(trans<0.01) break;
      }
      t += ds;
    }
    float fade = exp(-max(t0-4000.0, 0.0)/22000.0);
    col = mix(sky, sky*trans + acc, fade);
  }
  // high thin cirrus
  if(dir.y>0.01){
    vec2 c = dir.xz/(dir.y+0.08);
    float ci = fbm3(vec3(c.x*1.1, c.y*5.0, 2.0), 5);
    ci = smoothstep(0.52, 0.85, ci)*0.35*smoothstep(0.01,0.2,dir.y);
    col = mix(col, sunColor*0.06 + zenith*0.9, ci*(1.0-coverage*0.6));
  }
  // overcast greys the whole dome
  float lum = dot(col, vec3(0.2126,0.7152,0.0722));
  col = mix(col, vec3(lum)*vec3(0.95,0.98,1.03), smoothstep(0.55,1.0,coverage)*0.65);
  if(below) col = mix(col, vec3(dot(zenith, vec3(0.33)))*vec3(0.12,0.2,0.24), smoothstep(0.0,-0.12,rd.y));
  o = vec4(col, 1.0);
}`;

export class Sky {
  constructor(renderer) {
    this.renderer = renderer;
    this.rt = makeTarget(2048, 1024, { type: THREE.HalfFloatType, filter: THREE.LinearFilter, mips: true });
    this.rt.texture.wrapS = THREE.RepeatWrapping;
    this.rt.texture.mapping = THREE.EquirectangularReflectionMapping;
    this.sunDir = new THREE.Vector3(0, 1, 0);
    this.sunIrradiance = new THREE.Color();
    this.pass = new Pass(SKY_FRAG.replace('vec2(textureSize_)', 'vec2(2048.0,1024.0)'), {
      sunDir: { value: this.sunDir }, coverage: { value: 0.4 }, haze: { value: 1 }, sunColor: { value: new THREE.Vector3() },
    });
    this.pmrem = new THREE.PMREMGenerator(renderer);
    this.env = null;
  }

  update(p) {
    const el = THREE.MathUtils.degToRad(p.sunElevation), az = THREE.MathUtils.degToRad(p.sunAzimuth);
    this.sunDir.set(Math.cos(el) * Math.cos(az), Math.sin(el), Math.cos(el) * Math.sin(az));
    // sunlight reaching sea level
    let odR = 0, odM = 0, odO = 0;
    const o = new THREE.Vector3(0, RP + 30, 0), b = o.dot(this.sunDir);
    const len = -b + Math.sqrt(b * b - (o.lengthSq() - RA * RA));
    const q = new THREE.Vector3();
    for (let i = 0, t = 0; i < 64; i++) {
      const tn = len * ((i + 1) / 64) ** 2, ds = tn - t;
      const h = Math.max(q.copy(this.sunDir).multiplyScalar(t + ds / 2).add(o).length() - RP, 0);
      t = tn;
      odO += Math.max(0, 1 - Math.abs(h - 25000) / 15000) * ds;
      odR += Math.exp(-h / HR) * ds; odM += Math.exp(-h / HM) * ds * p.haze;
    }
    const cloud = 1 - 0.85 * THREE.MathUtils.smoothstep(p.clouds, 0.5, 1.0);
    const T = BR.map((br, i) => Math.exp(-(br * odR + BM * 1.1 * odM + BO[i] * odO)));
    this.pass.uniforms.sunColor.value.set(T[0], T[1], T[2]).multiplyScalar(SUN_INTENSITY);
    this.sunIrradiance.setRGB(T[0], T[1], T[2]).multiplyScalar(SUN_INTENSITY * cloud);
    this.pass.uniforms.coverage.value = p.clouds;
    this.pass.uniforms.haze.value = p.haze;
    this.pass.render(this.renderer, this.rt);
    const old = this.env;
    this.env = this.pmrem.fromEquirectangular(this.rt.texture);
    old?.dispose();
  }
}
