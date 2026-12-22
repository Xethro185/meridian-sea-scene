// Sea surface rendering.
import * as THREE from 'three';
import { NOISE_GLSL, EQUIRECT_GLSL } from './common.js';
import { N, CASCADES, oceanUniforms, OCEAN_DISP_GLSL } from './ocean.js';
import { HULL_GLSL } from './hull.js';
import { BVH_GLSL } from './raytrace.js';
import { SIM_SIZE } from './interaction.js';
import { SURF_GLSL } from './island.js';

const [L0, L1, L2, L3] = CASCADES.map((v) => v.toFixed(4));

// gust patches ("cat's paws") drifting downwind, shared by water and spray
export const GUST_GLSL = /* glsl */`
uniform vec2 uWindDir; uniform float uWindSpeed; uniform float uTime;
float gustAt(vec2 p){
  vec2 a = uWindDir, b = vec2(-a.y, a.x);
  vec2 q = vec2(dot(p,a) - uTime*uWindSpeed*0.55, dot(p,b));
  float g = fbm(q*vec2(0.009, 0.022)) * 0.7 + fbm(q*vec2(0.035, 0.08) + 13.0)*0.3;
  return smoothstep(0.3, 0.72, g);
}`;

const VERT = /* glsl */`
precision highp float;
uniform float uSpacing;
out vec3 vWorld; out vec2 vCoord; out float vHeight;
${OCEAN_DISP_GLSL}
uniform sampler2D uSim; uniform vec2 uSimOrigin;
uniform sampler2D uMoment0; uniform sampler2D uMoment1; uniform sampler2D uMoment2;
void main(){
  float radius = length(position.xz);
  vec2 p = position.xz + cameraPosition.xz;
  float spacing = max(radius*uSpacing, 0.05);
  vec3 d = oceanDisp(p, spacing);
  vec3 w = vec3(p.x, 0.0, p.y) + d;
  vec2 suv = (w.xz - uSimOrigin)/${SIM_SIZE.toFixed(1)};
  if(all(greaterThan(suv, vec2(0.0))) && all(lessThan(suv, vec2(1.0)))) w.y += textureLod(uSim, suv, 0.0).r;
  // breaking crests are piled-up water, so give them some body
  if(radius < 260.0){
    float f = textureLod(uMoment1, p/${L1}, 0.5).z + textureLod(uMoment2, p/${L2}, 0.5).z*0.35;
    float lump = sin(p.x*7.1 + sin(p.y*3.7)*2.0)*sin(p.y*6.3 + sin(p.x*4.1)*2.0);
    w.y += smoothstep(0.35, 1.1, f)*(0.07 + 0.05*lump)*smoothstep(260.0, 90.0, radius);
  }
  vWorld = w; vCoord = p; vHeight = d.y;
  gl_Position = projectionMatrix*viewMatrix*vec4(w, 1.0);
}`;

const FRAG = /* glsl */`
precision highp float; precision highp int;
in vec3 vWorld; in vec2 vCoord; in float vHeight;
out vec4 fragColor;
uniform sampler2D uDeriv0; uniform sampler2D uDeriv1; uniform sampler2D uDeriv2; uniform sampler2D uDeriv3;
uniform sampler2D uMoment0; uniform sampler2D uMoment1; uniform sampler2D uMoment2; uniform sampler2D uMoment3;
uniform sampler2D uSim; uniform vec2 uSimOrigin;
uniform sampler2D uSky; uniform vec3 uSunDir; uniform vec3 uSunColor; uniform float uFog;
uniform mat4 uBoatInv; uniform mat4 uBoatMat;
uniform float uFoamAmount; uniform vec2 uSeed;
${NOISE_GLSL}
${EQUIRECT_GLSL}
${GUST_GLSL}
${HULL_GLSL}
${BVH_GLSL}
${SURF_GLSL}

// bubble rafts: white along the walls between cells, open water inside (Worley F2-F1)
float foamNet(vec2 p){
  vec2 i = floor(p), f = fract(p); float a = 8.0, b = 8.0;
  for(int y=-1;y<=1;y++) for(int x=-1;x<=1;x++){
    vec2 g = vec2(x,y); vec2 r = g + hash22(i+g) - f; float d = dot(r,r);
    if(d<a){ b = a; a = d; } else if(d<b) b = d;
  }
  return sqrt(b) - sqrt(a);
}
// thickness of foam at p for a given amount of breaking
float foamField(vec2 p, vec2 wq, float amount, float footprint){
  vec2 warp = vec2(fbm(p*0.8), fbm(p*0.8+31.0)) - 0.5;
  vec2 a = vec2(wq.x*0.7, wq.y) + warp*0.9;            // slightly drawn out downwind
  float clumps = fbm(a*0.9)*0.6 + fbm(a*3.7)*0.4;
  float tear = fbm(a*2.3 + 7.0);
  float wall1 = 1.0 - smoothstep(0.0, 0.1 + amount*0.45, foamNet(a*2.7 + warp*1.2));
  float wall2 = 1.0 - smoothstep(0.0, 0.08 + amount*0.4, foamNet(a*8.0 + warp*2.0));
  float lace = max(wall1*smoothstep(0.34, 0.66, tear), wall2*0.75*smoothstep(0.42, 0.7, fbm(a*4.1+19.0)));
  float grain = vnoise(p*21.0)*0.65 + vnoise(p*53.0)*0.35;
  float core = smoothstep(0.66, 1.08, amount + (clumps-0.5)*1.6);
  float thin = lace*smoothstep(0.2, 0.75, amount + (clumps-0.5)*1.4);
  float fizz = smoothstep(0.52, 0.82, grain)*smoothstep(0.3, 0.85, amount + (tear-0.5)*1.5);
  float t = max(core*(0.45 + 0.4*clumps + 0.3*grain), max(thin*0.72, fizz*0.62));
  // at a distance the pattern averages out
  return mix(t, smoothstep(0.15, 1.05, amount)*(0.25+0.6*clumps), clamp(footprint*1.3 - 0.1, 0.0, 1.0));
}

vec3 skyRadiance(vec3 d, float lod){ return textureLod(uSky, equirectUv(d), lod).rgb; }

// shade a ray-traced boat hit, with a second ray for sun shadowing
vec3 shadeHit(vec3 lp, vec3 ln, vec3 albedo, vec3 lsun, vec3 skyUp){
  float ndl = max(dot(ln, lsun), 0.0);
  if(ndl>0.0){
    vec3 a, b;
    if(traceBoat(lp + ln*0.02, lsun, true, a, b) > 0.0) ndl = 0.0;
  }
  vec3 wn = normalize(mat3(uBoatMat)*ln);
  vec3 amb = mix(skyUp*0.18, skyUp, wn.y*0.5+0.5);
  return albedo*(uSunColor*ndl*0.3183 + amb);
}

void main(){
  vec3 local = (uBoatInv*vec4(vWorld,1.0)).xyz;
  // keep the sea out of the hull
  if(local.y < 1.6 && hullInside(local) > 0.02) discard;

  vec3 toCam = cameraPosition - vWorld;
  float dist = length(toCam);
  vec3 V = toCam/dist;
  float gust = gustAt(vWorld.xz);
  float rough = mix(0.55, 1.35, gust);

  vec4 d0 = texture(uDeriv0, vCoord/${L0}), d1 = texture(uDeriv1, vCoord/${L1});
  vec4 d2 = texture(uDeriv2, vCoord/${L2}), d3 = texture(uDeriv3, vCoord/${L3});
  vec4 m0 = texture(uMoment0, vCoord/${L0}), m1 = texture(uMoment1, vCoord/${L1});
  vec4 m2 = texture(uMoment2, vCoord/${L2}), m3 = texture(uMoment3, vCoord/${L3});

  vec2 slope = d0.xy + d1.xy + d2.xy*mix(1.0,rough,0.5) + d3.xy*rough;
  vec2 squeeze = d0.zw + d1.zw + d2.zw + d3.zw;
  slope /= max(1.0 + squeeze, vec2(0.25));
  // slope variance lost to mip filtering becomes microfacet roughness
  vec2 var2 = max(m0.xy - d0.xy*d0.xy, 0.0) + max(m1.xy - d1.xy*d1.xy, 0.0)
            + max(m2.xy - d2.xy*d2.xy, 0.0)*rough + max(m3.xy - d3.xy*d3.xy, 0.0)*rough*rough;
  float variance = var2.x + var2.y + 0.0006 + 0.0022*gust*smoothstep(1.0, 9.0, uWindSpeed);

  // local simulation: ripples, wake, lapping
  float simFoam = 0.0;
  vec2 suv = (vWorld.xz - uSimOrigin)/${SIM_SIZE.toFixed(1)};
  if(all(greaterThan(suv, vec2(0.0))) && all(lessThan(suv, vec2(1.0)))){
    float e = 1.0/512.0, cell = ${(SIM_SIZE / 512).toFixed(6)};
    float fade = smoothstep(0.0, 0.08, min(min(suv.x, 1.0-suv.x), min(suv.y, 1.0-suv.y)));
    float hl = texture(uSim, suv-vec2(e,0)).r, hr = texture(uSim, suv+vec2(e,0)).r;
    float hd = texture(uSim, suv-vec2(0,e)).r, hu = texture(uSim, suv+vec2(0,e)).r;
    slope += vec2(hr-hl, hu-hd)/(2.0*cell)*fade;
    simFoam = texture(uSim, suv).b*fade;
  }
  // wind ripples too small for the finest FFT band
  float nearFade = exp(-dist*0.045);
  if(nearFade>0.01){
    vec2 q = vec2(dot(vWorld.xz,uWindDir), dot(vWorld.xz, vec2(-uWindDir.y,uWindDir.x)));
    q = q*vec2(11.0, 6.0) - vec2(uTime*5.0, 0.0);
    float c = vnoise(q), cx = vnoise(q+vec2(0.15,0)), cy = vnoise(q+vec2(0,0.15));
    vec2 g = vec2(cx-c, cy-c)/0.15;
    slope += (uWindDir*g.x + vec2(-uWindDir.y,uWindDir.x)*g.y)*0.018*gust*nearFade*smoothstep(1.0,8.0,uWindSpeed);
  }

  vec3 Nn = normalize(vec3(-slope.x, 1.0, -slope.y));
  // normals facing away from the viewer are really hidden behind other waves
  float ndv = dot(Nn, V);
  if(ndv < 0.02){ Nn = normalize(Nn + V*(0.02-ndv)); ndv = 0.02; }

  vec3 L = uSunDir;
  float sig = sqrt(variance);
  float fres = 0.02 + 0.98*pow(1.0-ndv, 5.0*exp(-2.69*sig))/(1.0+22.7*pow(sig,1.5));
  fres = clamp(fres, 0.02, 1.0);

  vec3 R = reflect(-V, Nn);
  float below = clamp(-R.y*3.0, 0.0, 1.0);
  R.y = abs(R.y) + 0.002; R = normalize(R);
  float lod = clamp(log2(sig*650.0), 0.0, 7.0);
  vec3 refl = skyRadiance(R, lod);
  refl *= 1.0 - below*0.55; // second bounce off neighbouring water

  vec3 skyUp = textureLod(uSky, vec2(0.25, 0.92), 8.0).rgb*0.5 + textureLod(uSky, vec2(0.75, 0.92), 8.0).rgb*0.5;

  // ---- ray traced boat: shadow, reflection, submerged hull ----
  mat3 toBoat = mat3(uBoatInv);
  vec3 lsun = toBoat*L;
  float shadow = 1.0;
  vec3 tn, ta;
  if(dist < 400.0){
    if(traceBoat(local, lsun, true, tn, ta) > 0.0) shadow = 0.0;
    // jitter the reflection ray by the unresolved roughness
    vec3 jit = vec3(hash12(gl_FragCoord.xy+uSeed)-0.5, 0.0, hash12(gl_FragCoord.yx+17.0+uSeed)-0.5)*sig*0.6;
    vec3 rdl = toBoat*normalize(R + jit);
    float t = traceBoat(local, rdl, false, tn, ta);
    if(t > 0.0) refl = shadeHit(local + rdl*t, tn, ta, lsun, skyUp);
  }

  // ---- light scattered back out of the water body ----
  const vec3 scatter = vec3(0.0030, 0.015, 0.024);
  float sunUp = max(L.y, 0.0);
  vec3 body = scatter*(skyUp*3.0 + uSunColor*(0.15+0.5*sunUp)*mix(0.45,1.0,shadow));
  // translucent wave crests when looking toward the sun
  vec2 lh = normalize(L.xz), vh = normalize(V.xz+1e-5);
  float toward = pow(max(dot(-vh, lh)*0.5+0.5, 0.0), 3.0);
  float crest = clamp(vHeight*0.6 + 0.25, 0.0, 1.6);
  float facing = pow(1.0 - clamp(dot(Nn, V), 0.0, 1.0), 2.0);
  body += vec3(0.006, 0.07, 0.062)*uSunColor*crest*(0.12 + toward*facing*1.3)*shadow*0.35*(1.0-0.5*sunUp);

  if(dist < 90.0){
    vec3 T = toBoat*refract(-V, Nn, 0.752);
    float t = traceBoat(local, T, false, tn, ta);
    if(t > 0.0){
      vec3 seen = shadeHit(local + normalize(T)*t, tn, ta, lsun, skyUp);
      vec3 att = exp(-t*vec3(1.1, 0.34, 0.27));
      body = mix(body, seen*vec3(0.75,0.95,0.9), att);
    }
  }

  vec3 col = mix(body, refl, fres);

  // ---- sun glitter (GGX on the unresolved slope distribution) ----
  float ndl = dot(Nn, L);
  if(ndl>0.0 && shadow>0.0){
    vec3 H = normalize(V+L);
    float nh = max(dot(Nn,H), 0.0), vh2 = max(dot(V,H), 0.0);
    float a2 = clamp(variance*1.1, 0.0009, 0.5);
    float den = nh*nh*(a2-1.0)+1.0;
    float D = a2/(3.14159*den*den);
    float k = sqrt(a2)*0.5;
    float vis = 0.25/((ndl*(1.0-k)+k)*(ndv*(1.0-k)+k));
    float F = 0.02 + 0.98*pow(1.0-vh2, 5.0);
    col += uSunColor*min(D*F*vis*ndl, 30.0)*shadow;
  }

  // ---- foam ----
  float waveFoam = clamp(m0.z*0.4 + m1.z*0.85 + m2.z*0.65 + m3.z*0.2, 0.0, 1.5)*uFoamAmount;
  waveFoam *= mix(0.55, 1.25, gust);
  vec2 wq = vec2(dot(vCoord,uWindDir), dot(vCoord, vec2(-uWindDir.y,uWindDir.x)));
  // thin wind-blown streaks in a fresh breeze
  float streak = smoothstep(0.62, 0.85, fbm(wq*vec2(0.045, 0.65)))*smoothstep(0.35,0.75,fbm(wq*0.03+5.0))
               * smoothstep(8.0, 17.0, uWindSpeed)*0.3;
  float margin = local.y < 1.6 ? hullInside(local) : -10.0;
  if(margin > -0.7){
    float slap = fbm(vec2(local.x*1.7 - uTime*0.9, local.z*1.7 + uTime*0.6));
    float ring = 0.5 + 0.5*sin(margin*17.0 + uTime*4.2 + slap*7.0);
    simFoam += smoothstep(-0.7, -0.02, margin)*smoothstep(0.38, 0.75, slap)*(0.25 + 0.55*ring*ring);
  }
  float surf = dist > 300.0 ? islandSurf(vWorld.xz, uTime) : 0.0;
  float cov = 1.0 - exp(-1.0*(waveFoam + streak + simFoam + surf*1.8));
  if(cov > 0.015){
    float fw = fwidth(vCoord.x) + fwidth(vCoord.y);
    float thick = foamField(vCoord, wq, cov, fw);
    // relief lighting from the thickness gradient
    vec3 Nf = Nn;
    if(fw < 0.25){
      vec2 wy = vec2(-uWindDir.y, uWindDir.x);
      float tx = foamField(vCoord + vec2(0.05,0.0), wq + vec2(uWindDir.x, wy.x)*0.05, cov, fw);
      float tz = foamField(vCoord + vec2(0.0,0.05), wq + vec2(uWindDir.y, wy.y)*0.05, cov, fw);
      Nf = normalize(Nn + vec3(thick - tx, 0.0, thick - tz)*1.1);
    }
    float wrap = clamp((dot(Nf,L)+0.45)/1.45, 0.0, 1.0);
    vec3 albedo = mix(vec3(0.42,0.52,0.53), vec3(0.74,0.76,0.76), smoothstep(0.2, 0.9, thick));
    vec3 foamCol = albedo*(uSunColor*wrap*shadow*0.3183 + skyUp*(0.75 + 0.25*thick));
    // water full of bubbles turns milky turquoise around the break
    col = mix(col, col*0.8 + vec3(0.012,0.075,0.07)*(skyUp*1.4 + uSunColor*0.07), smoothstep(0.25, 0.95, cov)*0.7);
    col = mix(col, foamCol, clamp(thick*0.94, 0.0, 0.94));
  }

  // ---- aerial perspective ----
  vec3 hd = normalize(vec3(-V.x, 0.012, -V.z));
  float fog = 1.0 - exp(-pow(dist*uFog, 1.35));
  col = mix(col, skyRadiance(hd, 2.0), fog);
  fragColor = vec4(max(col, 0.0), 1.0);
}`;

// polar grid: dense at the camera, stretching to the horizon, split into wedges for culling
const WEDGES = 24;
function seaGeometry(segments, wedge) {
  const radii = [0];
  const step = (Math.PI * 2) / segments;
  for (let r = 0.6; r < 40000; r *= 1 + step * (r > 3000 ? 8 : r > 600 ? 2.5 : 1)) radii.push(r);
  const cols = segments / WEDGES;
  const pos = new Float32Array(radii.length * (cols + 1) * 3);
  radii.forEach((r, i) => {
    for (let s = 0; s <= cols; s++) {
      const a = (wedge * cols + s) * step;
      pos.set([Math.cos(a) * r, 0, Math.sin(a) * r], (i * (cols + 1) + s) * 3);
    }
  });
  const idx = [];
  for (let i = 0; i < radii.length - 1; i++) for (let s = 0; s < cols; s++) {
    const a = i * (cols + 1) + s, b = a + 1, c = a + cols + 1, d = c + 1;
    idx.push(a, b, c, b, d, c);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setIndex(idx);
  return g;
}

export function createWater(shared, bvh) {
  const material = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    uniforms: {
      ...oceanUniforms(), ...shared,
      uSpacing: { value: (Math.PI * 2) / 768 },
      uNodes: { value: bvh.nodes }, uTris: { value: bvh.tris },
      uBoxMin: { value: bvh.min }, uBoxMax: { value: bvh.max },
    },
    vertexShader: VERT, fragmentShader: FRAG,
    side: THREE.DoubleSide,
  });
  const group = new THREE.Group();
  for (let w = 0; w < WEDGES; w++) {
    const mesh = new THREE.Mesh(seaGeometry(768, w), material);
    mesh.frustumCulled = false;
    group.add(mesh);
  }
  group.userData.material = material;
  return group;
}

const fwd = new THREE.Vector3(), ray = new THREE.Vector3();
/** hide the wedges of sea that are behind or beside the camera */
export function cullWater(water, camera) {
  camera.getWorldDirection(fwd);
  const yaw = Math.atan2(fwd.z, fwd.x);
  // widest azimuth any corner of the view can reach
  let half = 0;
  for (const x of [-1, 1]) for (const y of [-1, 1]) {
    ray.set(x, y, 0.5).unproject(camera).sub(camera.position);
    const d = Math.atan2(ray.z, ray.x) - yaw;
    half = Math.max(half, Math.abs(Math.atan2(Math.sin(d), Math.cos(d))));
  }
  const steep = Math.abs(Math.asin(fwd.y)) + camera.fov * Math.PI / 360 > 1.25;
  water.children.forEach((mesh, w) => {
    const d = (w + 0.5) / WEDGES * Math.PI * 2 - yaw;
    mesh.visible = steep || Math.abs(Math.atan2(Math.sin(d), Math.cos(d))) < half + 0.35;
  });
}
export { N };
