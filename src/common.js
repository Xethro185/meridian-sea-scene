import * as THREE from 'three';

const tri = new THREE.BufferGeometry();
tri.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
const cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

/** Fullscreen GLSL3 pass. */
export class Pass {
  constructor(fragmentShader, uniforms = {}) {
    this.material = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3,
      uniforms,
      vertexShader: 'out vec2 vUv; void main(){ vUv = position.xy*0.5+0.5; gl_Position = vec4(position.xy,0.0,1.0); }',
      fragmentShader: 'precision highp float; precision highp int; in vec2 vUv;\n' + fragmentShader,
      depthTest: false,
      depthWrite: false,
    });
    this.uniforms = this.material.uniforms;
    this.mesh = new THREE.Mesh(tri, this.material);
    this.mesh.frustumCulled = false;
  }
  render(renderer, target) {
    renderer.setRenderTarget(target);
    renderer.render(this.mesh, cam);
  }
}

export function makeTarget(w, h, opts = {}) {
  const { type = THREE.FloatType, filter = THREE.NearestFilter, wrap = THREE.ClampToEdgeWrapping, count = 1, mips = false } = opts;
  const rt = new THREE.WebGLRenderTarget(w, h, {
    type, count, depthBuffer: false,
    magFilter: filter,
    minFilter: mips ? THREE.LinearMipmapLinearFilter : filter,
    wrapS: wrap, wrapT: wrap,
    generateMipmaps: mips,
  });
  if (mips) for (const t of rt.textures) t.anisotropy = 8;
  return rt;
}

export const NOISE_GLSL = /* glsl */`
float hash12(vec2 p){ vec3 p3 = fract(vec3(p.xyx)*0.1031); p3 += dot(p3,p3.yzx+33.33); return fract((p3.x+p3.y)*p3.z); }
vec2 hash22(vec2 p){ vec3 p3 = fract(vec3(p.xyx)*vec3(0.1031,0.1030,0.0973)); p3 += dot(p3,p3.yzx+33.33); return fract((p3.xx+p3.yz)*p3.zy); }
float vnoise(vec2 p){
  vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f);
  return mix(mix(hash12(i), hash12(i+vec2(1,0)), f.x), mix(hash12(i+vec2(0,1)), hash12(i+vec2(1,1)), f.x), f.y);
}
float fbm(vec2 p){
  float a = 0.5, s = 0.0;
  for(int i=0;i<4;i++){ s += a*vnoise(p); p = mat2(1.6,1.2,-1.2,1.6)*p; a *= 0.5; }
  return s/0.9375;
}
// distance to nearest jittered cell centre, used for bubble structure in foam
float cells(vec2 p){
  vec2 i = floor(p), f = fract(p); float d = 1.0;
  for(int y=-1;y<=1;y++) for(int x=-1;x<=1;x++){
    vec2 g = vec2(x,y); vec2 r = g + hash22(i+g) - f; d = min(d, dot(r,r));
  }
  return sqrt(d);
}
`;

export const EQUIRECT_GLSL = /* glsl */`
vec2 equirectUv(vec3 d){ return vec2(atan(d.z, d.x)*0.15915494 + 0.5, asin(clamp(d.y,-1.0,1.0))*0.31830989 + 0.5); }
`;
