// A distant headland: cliffs, forest and a lighthouse, sharing the sea's atmosphere.
import * as THREE from 'three';
import { EQUIRECT_GLSL } from './common.js';

const bearing = THREE.MathUtils.degToRad(232);
export const ISLAND = new THREE.Vector3(Math.cos(bearing) * 1900, 0, Math.sin(bearing) * 1900);
export const ISLAND_RADII = new THREE.Vector2(520, 270);
const YAW = bearing + Math.PI / 2; // long axis across the line of sight

const hash = (x, y) => { const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453; return s - Math.floor(s); };
function noise(x, y) {
  const i = Math.floor(x), j = Math.floor(y);
  let u = x - i, v = y - j;
  u = u * u * (3 - 2 * u); v = v * v * (3 - 2 * v);
  return (hash(i, j) * (1 - u) + hash(i + 1, j) * u) * (1 - v) + (hash(i, j + 1) * (1 - u) + hash(i + 1, j + 1) * u) * v;
}
function ridged(x, y) {
  let a = 0.5, s = 0;
  for (let o = 0; o < 6; o++) { s += a * (1 - Math.abs(noise(x, y) * 2 - 1)); x = x * 2.03 + 5.1; y = y * 2.03 + 1.7; a *= 0.5; }
  return s;
}
// u,v in units of the island radii
function height(u, v) {
  const wob = (noise(u * 3 + 9, v * 3) - 0.5) * 0.45 + (noise(u * 9, v * 9) - 0.5) * 0.14;
  const r = Math.hypot(u, v) + wob;
  if (r >= 1) return -12;
  const cliff = THREE.MathUtils.smoothstep(1 - r, 0, 0.13);
  const peaks = 38 + 120 * Math.exp(-((u + 0.3) ** 2 * 7 + v * v * 5)) + 70 * Math.exp(-((u - 0.45) ** 2 * 14 + (v - 0.1) ** 2 * 9));
  return -4 + cliff * (peaks * (0.45 + 0.75 * ridged(u * 3.3, v * 3.3)));
}

export function createIsland(shared) {
  const group = new THREE.Group();
  group.position.copy(ISLAND);
  group.rotation.y = -YAW;
  const uniforms = { uSky: shared.uSky, uSunDir: shared.uSunDir, uSunColor: shared.uSunColor, uFog: shared.uFog };
  const vertex = /* glsl */`
    varying vec3 vW; varying vec3 vN; varying vec3 vP;
    void main(){
      mat4 m = modelMatrix;
      #ifdef USE_INSTANCING
        m = modelMatrix*instanceMatrix;
      #endif
      vec4 w = m*vec4(position,1.0);
      vW = w.xyz; vN = normalize(mat3(m)*normal); vP = position;
      gl_Position = projectionMatrix*viewMatrix*w;
    }`;
  const material = (kind) => new THREE.ShaderMaterial({
    uniforms, vertexShader: vertex, side: THREE.DoubleSide,
    defines: { KIND: kind },
    fragmentShader: /* glsl */`
      uniform sampler2D uSky; uniform vec3 uSunDir; uniform vec3 uSunColor; uniform float uFog;
      varying vec3 vW; varying vec3 vN; varying vec3 vP;
      ${EQUIRECT_GLSL}
      float h3(vec3 p){ p = fract(p*0.1031); p += dot(p, p.zyx+31.32); return fract((p.x+p.y)*p.z); }
      float n3(vec3 p){ vec3 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f);
        return mix(mix(mix(h3(i), h3(i+vec3(1,0,0)), f.x), mix(h3(i+vec3(0,1,0)), h3(i+vec3(1,1,0)), f.x), f.y),
                   mix(mix(h3(i+vec3(0,0,1)), h3(i+vec3(1,0,1)), f.x), mix(h3(i+vec3(0,1,1)), h3(i+vec3(1,1,1)), f.x), f.y), f.z); }
      void main(){
        vec3 n = normalize(vN);
        float grain = n3(vW*0.21)*0.6 + n3(vW*0.9)*0.4;
        vec3 albedo;
        #if KIND == 0
          // rock with strata, grass and scrub where it is flat enough
          float strata = n3(vec3(vW.x*0.012, vW.y*0.22, vW.z*0.012));
          albedo = mix(vec3(0.12,0.1,0.085), vec3(0.3,0.25,0.19), strata)*(0.6+0.8*grain);
          float green = smoothstep(0.55, 0.8, n.y + (n3(vW*0.06)-0.5)*0.5)*smoothstep(6.0, 22.0, vW.y);
          albedo = mix(albedo, mix(vec3(0.028,0.06,0.022), vec3(0.11,0.12,0.04), n3(vW*0.035))*(0.6+0.8*grain), green);
          albedo *= mix(0.35, 1.0, smoothstep(1.0, 6.0, vW.y));
          n = normalize(n + (vec3(n3(vW*0.13), n3(vW*0.13+7.0), n3(vW*0.13+13.0))-0.5)*0.9);
        #elif KIND == 1
          albedo = mix(vec3(0.015,0.04,0.016), vec3(0.055,0.085,0.028), n3(vW*0.05))*(0.6+0.8*grain);
        #elif KIND == 2
          albedo = vec3(0.72,0.7,0.66);
        #else
          albedo = vec3(0.32,0.06,0.04);
        #endif
        vec3 skyUp = textureLod(uSky, vec2(0.25,0.92), 8.0).rgb*0.5 + textureLod(uSky, vec2(0.75,0.92), 8.0).rgb*0.5;
        vec3 col = albedo*(uSunColor*max(dot(n,uSunDir),0.0)*0.3183 + skyUp*(0.55+0.45*n.y));
        vec3 toP = vW - cameraPosition; float dist = length(toP);
        vec3 hd = normalize(vec3(toP.x, dist*0.012, toP.z));
        float fog = 1.0 - exp(-pow(dist*uFog, 1.35));
        gl_FragColor = vec4(mix(col, textureLod(uSky, equirectUv(hd), 2.0).rgb, fog), 1.0);
      }`,
  });

  const R = ISLAND_RADII;
  const geo = new THREE.PlaneGeometry(R.x * 2.3, R.y * 2.3, 420, 220).rotateX(-Math.PI / 2);
  const p = geo.attributes.position;
  for (let i = 0; i < p.count; i++) p.setY(i, height(p.getX(i) / R.x, p.getZ(i) / R.y));
  geo.computeVertexNormals();
  group.add(new THREE.Mesh(geo, material(0)));

  // tree canopy on the gentler ground
  const trees = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 1), material(1), 9000);
  const m = new THREE.Matrix4(), q = new THREE.Quaternion();
  let count = 0;
  for (let i = 0; i < 60000 && count < 9000; i++) {
    const u = hash(i, 1) * 2 - 1, v = hash(i, 2) * 2 - 1;
    const h = height(u, v);
    const slope = Math.abs(height(u + 0.012, v) - h) + Math.abs(height(u, v + 0.02) - h);
    if (h < 14 || slope > 7 || noise(u * 6, v * 6) < 0.38) continue;
    const s = 2.2 + hash(i, 3) * 2.8;
    m.compose(new THREE.Vector3(u * R.x, h + s * 0.45, v * R.y), q, new THREE.Vector3(s * 0.75, s * (0.8 + hash(i, 4) * 0.7), s * 0.75));
    trees.setMatrixAt(count++, m);
  }
  trees.count = count;
  trees.frustumCulled = false;
  group.add(trees);

  // lighthouse on the eastern headland
  const lu = 0.8, lv = 0.12, base = Math.max(height(lu, lv), 6);
  const house = new THREE.Group();
  house.position.set(lu * R.x, base - 2, lv * R.y);
  const part = (g, kind, y) => { const mesh = new THREE.Mesh(g, material(kind)); mesh.position.y = y; house.add(mesh); return mesh; };
  part(new THREE.CylinderGeometry(4.2, 6, 32, 20), 2, 16);
  part(new THREE.CylinderGeometry(5.6, 5.6, 1.6, 20), 3, 32.5);
  part(new THREE.CylinderGeometry(3, 3, 4.4, 16), 2, 35.5);
  part(new THREE.ConeGeometry(4, 4, 16), 3, 39.8);
  part(new THREE.BoxGeometry(18, 7, 9), 2, 3.5).position.x = -13;
  part(new THREE.ConeGeometry(8, 4.5, 4), 3, 9).position.x = -13;
  const beacon = new THREE.Mesh(new THREE.SphereGeometry(1.8, 10, 8), new THREE.MeshBasicMaterial({ color: 0xffffff }));
  beacon.position.y = 35.8;
  house.add(beacon);
  group.add(house);
  group.userData.beacon = beacon;
  return group;
}

export function animateIsland(island, time) {
  const sweep = Math.pow(Math.max(0, Math.sin(time * 1.3)), 40);
  island.userData.beacon.material.color.setRGB(1, 0.86, 0.6).multiplyScalar(0.6 + sweep * 45);
}

// surf breaking around the shoreline, evaluated inside the water shader
export const SURF_GLSL = /* glsl */`
float islandSurf(vec2 p, float t){
  vec2 d = p - vec2(${ISLAND.x.toFixed(2)}, ${ISLAND.z.toFixed(2)});
  if(dot(d,d) > 500000.0) return 0.0;
  float c = cos(${YAW.toFixed(5)}), s = sin(${YAW.toFixed(5)});
  vec2 q = vec2(c*d.x + s*d.y, -s*d.x + c*d.y)/vec2(${ISLAND_RADII.x.toFixed(1)}, ${ISLAND_RADII.y.toFixed(1)});
  float n = fbm(p*0.02 + t*0.05);
  float r = length(q) + (n-0.5)*0.3;
  float band = smoothstep(1.17, 0.98, r);
  return band*(0.35 + 0.65*smoothstep(0.45, 0.8, fbm(p*0.07 - t*0.25) + 0.2*sin(r*70.0 + t*1.6)));
}`;
