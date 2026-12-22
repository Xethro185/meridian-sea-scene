// HDR pipeline: multisampled scene -> (film mode: sample accumulation) -> bloom -> lens + grade.
import * as THREE from 'three';
import { Pass, makeTarget } from './common.js';

const LEVELS = 7;

export class Post {
  constructor(renderer) {
    this.renderer = renderer;
    this.copy = new Pass('uniform sampler2D src; uniform float weight; out vec4 o; void main(){ vec3 c = texelFetch(src, ivec2(gl_FragCoord.xy), 0).rgb; o = vec4(min(c, vec3(4000.0))*weight, weight); }', { src: { value: null }, weight: { value: 1 } });
    this.copy.material.blending = THREE.CustomBlending;
    this.copy.material.blendSrc = this.copy.material.blendDst = THREE.OneFactor;
    this.copy.material.transparent = true;
    this.down = new Pass(/* glsl */`
      uniform sampler2D src; uniform vec2 texel; out vec4 o;
      vec3 s(float x, float y){ return texture(src, vUv + vec2(x,y)*texel).rgb; }
      void main(){
        vec3 c = s(0.,0.)*0.125 + (s(-1.,-1.)+s(1.,-1.)+s(-1.,1.)+s(1.,1.))*0.125
               + (s(-2.,0.)+s(2.,0.)+s(0.,-2.)+s(0.,2.))*0.0625 + (s(-2.,-2.)+s(2.,-2.)+s(-2.,2.)+s(2.,2.))*0.03125;
        o = vec4(min(c, vec3(60.0)), 1.0);
      }`, { src: { value: null }, texel: { value: new THREE.Vector2() } });
    this.up = new Pass(/* glsl */`
      uniform sampler2D src; uniform sampler2D base; uniform vec2 texel; out vec4 o;
      void main(){
        vec3 c = vec3(0);
        for(int y=-1;y<=1;y++) for(int x=-1;x<=1;x++)
          c += texture(src, vUv+vec2(x,y)*texel).rgb * float((2-abs(x))*(2-abs(y)))/16.0;
        o = vec4(mix(texture(base, vUv).rgb, c, 0.65), 1.0);
      }`, { src: { value: null }, base: { value: null }, texel: { value: new THREE.Vector2() } });
    this.final = new Pass(/* glsl */`
      uniform sampler2D src; uniform sampler2D bloom; uniform float exposure; uniform float bloomAmount;
      uniform float time; uniform float fade; uniform float grain; uniform float letterbox; uniform vec2 res;
      out vec4 o;
      vec3 aces(vec3 v){
        const mat3 i = mat3(0.59719,0.07600,0.02840, 0.35458,0.90834,0.13383, 0.04823,0.01566,0.83777);
        const mat3 m = mat3(1.60475,-0.10208,-0.00327, -0.53108,1.10813,-0.07276, -0.07367,-0.00605,1.07602);
        v = i*v;
        vec3 a = v*(v+0.0245786) - 0.000090537, b = v*(0.983729*v+0.4329510)+0.238081;
        return clamp(m*(a/b), 0.0, 1.0);
      }
      float hash(vec2 p){ vec3 p3 = fract(vec3(p.xyx)*0.1031); p3 += dot(p3,p3.yzx+33.33); return fract((p3.x+p3.y)*p3.z); }
      void main(){
        vec2 c = vUv - 0.5;
        float r2 = dot(c,c);
        vec2 ca = c*r2*0.0035; // lateral chromatic aberration
        vec3 col = vec3(texture(src, vUv-ca).r, texture(src, vUv).g, texture(src, vUv+ca).b);
        vec3 bl = texture(bloom, vUv).rgb;
        col = mix(col, bl, bloomAmount);
        // warm halation around the brightest highlights
        col += max(bl - 1.5, 0.0)*vec3(0.035, 0.012, 0.004);
        col *= exposure*(1.0 - r2*0.45);
        col = aces(col*1.25);
        // grade: cool shadows, warm highlights, gentle contrast
        float l = dot(col, vec3(0.2126,0.7152,0.0722));
        col *= mix(vec3(0.95,1.0,1.06), vec3(1.035,1.0,0.955), smoothstep(0.05,0.7,l));
        col = mix(col, col*col*(3.0-2.0*col), 0.18);
        col = pow(max(col,0.0), vec3(1.0/2.2));
        vec2 px = gl_FragCoord.xy;
        float g = hash(px + fract(time)*917.0) + hash(px*1.31 + fract(time*1.7)*431.0) - 1.0;
        col += g*grain*(1.0 - 0.6*l);
        if(letterbox > 0.5){
          float h = res.x/2.39;
          if(abs(px.y - res.y*0.5) > h*0.5) col = vec3(0);
        }
        o = vec4(col*fade, 1.0);
      }`, {
      src: { value: null }, bloom: { value: null }, exposure: { value: 0.5 }, bloomAmount: { value: 0.07 },
      time: { value: 0 }, fade: { value: 1 }, grain: { value: 0.022 }, letterbox: { value: 1 }, res: { value: new THREE.Vector2() },
    });
    this.scene = null;
  }

  setSize(w, h, samples = 2) {
    this.scene?.dispose(); this.accum?.dispose();
    this.mips?.forEach((m) => { m.a.dispose(); m.b.dispose(); });
    this.scene = new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, samples });
    this.accum = makeTarget(w, h, { type: THREE.FloatType, filter: THREE.LinearFilter });
    this.mips = [];
    let mw = w, mh = h;
    for (let i = 0; i < LEVELS; i++) {
      mw = Math.max(1, mw >> 1); mh = Math.max(1, mh >> 1);
      const o = { type: THREE.HalfFloatType, filter: THREE.LinearFilter };
      this.mips.push({ w: mw, h: mh, a: makeTarget(mw, mh, o), b: makeTarget(mw, mh, o) });
    }
    this.final.uniforms.res.value.set(w, h);
  }

  clearAccum() {
    this.renderer.setRenderTarget(this.accum);
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.clear();
  }

  addSample(weight) {
    this.copy.uniforms.src.value = this.scene.texture;
    this.copy.uniforms.weight.value = weight;
    const auto = this.renderer.autoClear;
    this.renderer.autoClear = false;
    this.copy.render(this.renderer, this.accum);
    this.renderer.autoClear = auto;
  }

  present(source, time) {
    const r = this.renderer;
    let src = source, w = this.scene.width, h = this.scene.height;
    for (const m of this.mips) {
      this.down.uniforms.src.value = src;
      this.down.uniforms.texel.value.set(1 / w, 1 / h);
      this.down.render(r, m.a);
      src = m.a.texture; w = m.w; h = m.h;
    }
    let low = this.mips[LEVELS - 1].a;
    for (let i = LEVELS - 2; i >= 0; i--) {
      const m = this.mips[i];
      this.up.uniforms.src.value = low.texture;
      this.up.uniforms.base.value = m.a.texture;
      this.up.uniforms.texel.value.set(1 / low.width, 1 / low.height);
      this.up.render(r, m.b);
      low = m.b;
    }
    this.final.uniforms.src.value = source;
    this.final.uniforms.bloom.value = low.texture;
    this.final.uniforms.time.value = time;
    this.final.render(r, null);
  }
}
