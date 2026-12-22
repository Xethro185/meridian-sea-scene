// Triangle BVH of the boat, packed into data textures and traversed in GLSL.
import * as THREE from 'three';

const W = 1024;

function dataTexture(data) {
  const h = Math.max(1, Math.ceil(data.length / 4 / W));
  const full = new Float32Array(W * h * 4);
  full.set(data);
  const t = new THREE.DataTexture(full, W, h, THREE.RGBAFormat, THREE.FloatType);
  t.needsUpdate = true;
  return t;
}

export function buildBVH(root) {
  root.updateMatrixWorld(true);
  const inv = root.matrixWorld.clone().invert();
  const tris = [];
  root.traverse((m) => {
    if (!m.isMesh || m.userData.noTrace) return;
    const g = m.geometry, pos = g.attributes.position, idx = g.index;
    const mat = new THREE.Matrix4().multiplyMatrices(inv, m.matrixWorld);
    const c = m.userData.traceColor || m.material.color;
    // packed 8:8:8 albedo
    const packed = Math.round(Math.min(c.r, 1) ** 0.5 * 255) * 65536 + Math.round(Math.min(c.g, 1) ** 0.5 * 255) * 256 + Math.round(Math.min(c.b, 1) ** 0.5 * 255);
    const n = idx ? idx.count : pos.count;
    for (let i = 0; i < n; i += 3) {
      const v = [0, 1, 2].map((k) => new THREE.Vector3().fromBufferAttribute(pos, idx ? idx.getX(i + k) : i + k).applyMatrix4(mat));
      const min = v[0].clone().min(v[1]).min(v[2]), max = v[0].clone().max(v[1]).max(v[2]);
      tris.push({ v, min, max, c: min.clone().add(max).multiplyScalar(0.5), packed });
    }
  });

  const nodes = [], order = [];
  function build(list) {
    const id = nodes.length;
    const min = new THREE.Vector3(Infinity, Infinity, Infinity), max = min.clone().negate();
    const cmin = min.clone(), cmax = max.clone();
    for (const t of list) { min.min(t.min); max.max(t.max); cmin.min(t.c); cmax.max(t.c); }
    const node = { min, max, a: 0, count: 0 };
    nodes.push(node);
    if (list.length <= 4) {
      node.a = order.length; node.count = list.length; order.push(...list);
    } else {
      const e = cmax.sub(cmin);
      const axis = e.x > e.y && e.x > e.z ? 'x' : e.y > e.z ? 'y' : 'z';
      list.sort((p, q) => p.c[axis] - q.c[axis]);
      const mid = list.length >> 1;
      build(list.slice(0, mid));           // left child is always id + 1
      node.a = nodes.length;               // right child
      build(list.slice(mid));
    }
    return id;
  }
  build(tris);

  const nd = new Float32Array(nodes.length * 8);
  nodes.forEach((n, i) => nd.set([n.min.x, n.min.y, n.min.z, n.a, n.max.x, n.max.y, n.max.z, n.count], i * 8));
  const td = new Float32Array(order.length * 12);
  order.forEach((t, i) => {
    const [a, b, c] = t.v;
    td.set([a.x, a.y, a.z, t.packed, b.x - a.x, b.y - a.y, b.z - a.z, 0, c.x - a.x, c.y - a.y, c.z - a.z, 0], i * 12);
  });
  return { nodes: dataTexture(nd), tris: dataTexture(td), min: nodes[0].min, max: nodes[0].max, triCount: order.length };
}

export const BVH_GLSL = /* glsl */`
uniform sampler2D uNodes; uniform sampler2D uTris;
uniform vec3 uBoxMin; uniform vec3 uBoxMax;
vec4 texel(sampler2D s, int i){ return texelFetch(s, ivec2(i & ${W - 1}, i >> 10), 0); }
float boxHit(vec3 ro, vec3 inv, vec3 lo, vec3 hi, float best){
  vec3 a = (lo-ro)*inv, b = (hi-ro)*inv;
  vec3 mn = min(a,b), mx = max(a,b);
  float n = max(max(mn.x,mn.y), max(mn.z,0.0)), f = min(min(mx.x,mx.y), min(mx.z,best));
  return n<=f ? n : 1e9;
}
// ray in boat space; returns distance or -1. anyHit stops at the first triangle.
float traceBoat(vec3 ro, vec3 rd, bool anyHit, out vec3 nrm, out vec3 albedo){
  rd = normalize(rd + vec3(1e-6));
  vec3 inv = 1.0/rd;
  nrm = vec3(0,1,0); albedo = vec3(0);
  float best = 1e8;
  if(boxHit(ro, inv, uBoxMin, uBoxMax, best) > 1e8) return -1.0;
  int stack[24]; int sp = 0; int node = 0;
  for(int it=0; it<512; it++){
    vec4 n0 = texel(uNodes, node*2), n1 = texel(uNodes, node*2+1);
    int count = int(n1.w);
    if(count > 0){
      int first = int(n0.w);
      for(int k=0;k<count;k++){
        int t = (first+k)*3;
        vec4 v0 = texel(uTris, t); vec3 e1 = texel(uTris, t+1).xyz, e2 = texel(uTris, t+2).xyz;
        vec3 p = cross(rd, e2); float det = dot(e1,p);
        if(abs(det) < 1e-9) continue;
        float id = 1.0/det; vec3 s = ro - v0.xyz; float u = dot(s,p)*id;
        if(u<0.0||u>1.0) continue;
        vec3 q = cross(s,e1); float v = dot(rd,q)*id;
        if(v<0.0||u+v>1.0) continue;
        float d = dot(e2,q)*id;
        if(d>0.01 && d<best){
          best = d;
          nrm = normalize(cross(e1,e2)); if(dot(nrm,rd)>0.0) nrm = -nrm;
          float c = v0.w; albedo = vec3(floor(c/65536.0), mod(floor(c/256.0),256.0), mod(c,256.0))/255.0;
          albedo *= albedo;
          if(anyHit) return best;
        }
      }
    } else {
      int l = node+1, r = int(n0.w);
      float dl = boxHit(ro, inv, texel(uNodes, l*2).xyz, texel(uNodes, l*2+1).xyz, best);
      float dr = boxHit(ro, inv, texel(uNodes, r*2).xyz, texel(uNodes, r*2+1).xyz, best);
      if(dr < dl){ int tmp = l; l = r; r = tmp; float td = dl; dl = dr; dr = td; }
      if(dl < 1e8){
        if(dr < 1e8) stack[sp++] = r;
        node = l; continue;
      }
    }
    if(sp==0) break;
    node = stack[--sp];
  }
  return best < 1e8 ? best : -1.0;
}`;
