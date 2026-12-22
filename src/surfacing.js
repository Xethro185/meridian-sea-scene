// Ray-traced ambient occlusion baked on the GPU, plus weathering and wetness for the boat.
import * as THREE from 'three';
import { TessellateModifier } from 'three/addons/modifiers/TessellateModifier.js';
import { Pass, makeTarget } from './common.js';
import { BVH_GLSL } from './raytrace.js';

const W = 1024;

export function bakeOcclusion(renderer, boat, bvh) {
  const tess = new TessellateModifier(0.22, 7);
  const meshes = boat.children.filter((m) => !m.userData.flag && m.isMesh && !boat.userData.flags.some((f) => f.mesh === m));
  for (const m of meshes) m.geometry = tess.modify(m.geometry);
  const total = meshes.reduce((n, m) => n + m.geometry.attributes.position.count, 0);
  const H = Math.ceil(total / W);
  const pos = new Float32Array(W * H * 4), nrm = new Float32Array(W * H * 4);
  let o = 0;
  for (const m of meshes) {
    const p = m.geometry.attributes.position, n = m.geometry.attributes.normal;
    for (let i = 0; i < p.count; i++, o++) {
      pos.set([p.getX(i), p.getY(i), p.getZ(i), 1], o * 4);
      nrm.set([n.getX(i), n.getY(i), n.getZ(i), 0], o * 4);
    }
  }
  const tex = (d) => { const t = new THREE.DataTexture(d, W, H, THREE.RGBAFormat, THREE.FloatType); t.needsUpdate = true; return t; };
  const posT = tex(pos), nrmT = tex(nrm);
  const rt = makeTarget(W, H);
  const pass = new Pass(/* glsl */`
    uniform sampler2D posT; uniform sampler2D nrmT; out vec4 o;
    ${BVH_GLSL}
    void main(){
      ivec2 px = ivec2(gl_FragCoord.xy);
      vec3 p = texelFetch(posT, px, 0).xyz, n = normalize(texelFetch(nrmT, px, 0).xyz + 1e-6);
      vec3 t = normalize(abs(n.y) < 0.9 ? cross(n, vec3(0,1,0)) : cross(n, vec3(1,0,0))), b = cross(n, t);
      float open = 0.0;
      for(int i=0;i<48;i++){
        float u = (float(i)+0.5)/48.0, a = float(i)*2.39996323;
        float r = sqrt(u);
        vec3 d = t*cos(a)*r + b*sin(a)*r + n*sqrt(1.0-u);
        vec3 hn, ha;
        float hit = traceBoat(p + n*0.015, d, false, hn, ha);
        open += (hit < 0.0 || hit > 1.6) ? 1.0 : smoothstep(0.0, 1.6, hit)*0.6;
      }
      o = vec4(open/48.0);
    }`, {
    posT: { value: posT }, nrmT: { value: nrmT },
    uNodes: { value: bvh.nodes }, uTris: { value: bvh.tris }, uBoxMin: { value: bvh.min }, uBoxMax: { value: bvh.max },
  });
  const out = new Float32Array(W * H * 4);
  // small slices keep each draw well inside the driver watchdog
  rt.scissorTest = true;
  for (let y = 0; y < H; y += 8) {
    rt.scissor.set(0, y, W, 8);
    pass.render(renderer, rt);
    if (y % 32 === 24 || y + 8 >= H) renderer.readRenderTargetPixels(rt, 0, y - (y % 32), W, Math.min(32, H - (y - (y % 32))), out.subarray((y - (y % 32)) * W * 4));
  }
  o = 0;
  for (const m of meshes) {
    const count = m.geometry.attributes.position.count;
    const ao = new Float32Array(count);
    for (let i = 0; i < count; i++, o++) ao[i] = out[o * 4];
    // hull and deck shells are seen from both sides: never fully black
    for (let i = 0; i < count; i++) ao[i] = 0.18 + 0.82 * ao[i];
    m.geometry.setAttribute('ao', new THREE.BufferAttribute(ao, 1));
  }
  rt.dispose(); posT.dispose(); nrmT.dispose();
}

export function weatherMaterials(boat) {
  const seen = new Set();
  boat.traverse((mesh) => {
    const m = mesh.material;
    if (!mesh.isMesh || seen.has(m) || !mesh.geometry.attributes.ao) return;
    seen.add(m);
    const glass = !!m.userData.glass;
    m.onBeforeCompile = (s) => {
      s.vertexShader = 'attribute float ao; varying float vAo; varying vec3 vBoat; varying vec3 vBoatN;\n' + s.vertexShader
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvAo = ao; vBoat = position; vBoatN = normal;');
      s.fragmentShader = `varying float vAo; varying vec3 vBoat; varying vec3 vBoatN;
        float bh(vec3 p){ p = fract(p*0.1031); p += dot(p, p.zyx+31.32); return fract((p.x+p.y)*p.z); }
        float bn(vec3 p){ vec3 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f);
          return mix(mix(mix(bh(i), bh(i+vec3(1,0,0)), f.x), mix(bh(i+vec3(0,1,0)), bh(i+vec3(1,1,0)), f.x), f.y),
                     mix(mix(bh(i+vec3(0,0,1)), bh(i+vec3(1,0,1)), f.x), mix(bh(i+vec3(0,1,1)), bh(i+vec3(1,1,1)), f.x), f.y), f.z); }
        ` + s.fragmentShader
        .replace('#include <map_fragment>', `#include <map_fragment>
          float grime = bn(vBoat*2.3)*0.6 + bn(vBoat*9.0)*0.4;
          float runs = bn(vec3(vBoat.x*14.0, vBoat.y*0.9, vBoat.z*14.0));
          float wet = (1.0 - smoothstep(0.02, 0.24, vBoat.y - (bn(vBoat*vec3(2.5,1.0,2.5))-0.5)*0.18))*(1.0 - smoothstep(0.6, 0.9, vBoatN.y));
          ${glass ? '' : `
          diffuseColor.rgb *= 0.8 + 0.36*grime;
          diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb*vec3(0.72,0.6,0.46), smoothstep(0.62,0.9,runs)*(1.0-abs(vBoatN.y))*0.55);
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.6,0.62,0.6), smoothstep(0.66,0.86,bn(vBoat*21.0))*(1.0-smoothstep(0.1,0.9,vBoat.y))*0.18);
          diffuseColor.rgb *= mix(1.0, 0.62, wet);
          diffuseColor.rgb *= mix(0.5, 1.0, smoothstep(0.15, 0.85, vAo));`}`)
        .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
          ${glass ? '' : 'roughnessFactor = clamp(roughnessFactor*(0.7 + 0.7*grime), 0.04, 1.0); roughnessFactor = mix(roughnessFactor, 0.08, wet);'}`)
        .replace('#include <aomap_fragment>', `#include <aomap_fragment>
          float occ = ${glass ? 'mix(0.6, 1.0, vAo)' : 'vAo*vAo*0.5 + vAo*0.5'};
          reflectedLight.indirectDiffuse *= occ;
          reflectedLight.indirectSpecular *= mix(occ, 1.0, 0.2);`);
    };
    m.customProgramCacheKey = () => (glass ? 'boat-glass' : 'boat');
    m.needsUpdate = true;
  });
}
