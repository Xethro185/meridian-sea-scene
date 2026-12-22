// Analytic hull form shared by the mesh, the physics and the shaders.
// Boat space: +x forward, +y up, +z starboard, y = 0 at the design waterline.
export const HALF_LEN = 5.6;
export const HALF_BEAM = 1.9;

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
export function halfBeam(u) { // u in [-1,1], stern to bow
  if (u > 0.1) return HALF_BEAM * Math.pow(Math.max(0, 1 - Math.pow((u - 0.1) / 0.9, 2.2)), 0.85);
  return HALF_BEAM * (1 - 0.22 * Math.pow((0.1 - u) / 1.1, 2));
}
export function sheer(u) { return 0.78 + 0.62 * Math.pow(clamp(u, 0, 1), 2.4) + 0.12 * Math.pow(clamp(-u, 0, 1), 2); }
export function keel(u) {
  return -0.85 + 1.25 * Math.pow(clamp((u - 0.55) / 0.45, 0, 1), 2.2) + 0.5 * Math.pow(clamp((-u - 0.45) / 0.55, 0, 1), 1.6);
}
export const SECTION_E = 1.35;
/** point on the hull section: t = 0 keel, t = 1 gunwale */
export function section(u, t) {
  const k = keel(u), h = sheer(u), a = t * Math.PI / 2;
  return { y: k + (h - k) * Math.pow(1 - Math.cos(a), SECTION_E), z: halfBeam(u) * Math.pow(Math.sin(a), 0.75) };
}
/** half width of the hull at station u and height y (negative = not in the hull) */
export function halfWidthAt(u, y) {
  if (Math.abs(u) > 1) return -1;
  const k = keel(u), h = sheer(u);
  if (y < k) return -1;
  const f = Math.pow(clamp((y - k) / (h - k), 0, 1), 1 / SECTION_E);
  return halfBeam(u) * Math.pow(Math.sin(Math.acos(1 - f)), 0.75);
}

const n = (v) => v.toFixed(3);
export const HULL_GLSL = /* glsl */`
float hullHalfBeam(float u){
  if(u>0.1) return ${n(HALF_BEAM)}*pow(max(0.0, 1.0-pow((u-0.1)/0.9, 2.2)), 0.85);
  return ${n(HALF_BEAM)}*(1.0-0.22*pow((0.1-u)/1.1, 2.0));
}
float hullSheer(float u){ return 0.78 + 0.62*pow(clamp(u,0.0,1.0),2.4) + 0.12*pow(clamp(-u,0.0,1.0),2.0); }
float hullKeel(float u){ return -0.85 + 1.25*pow(clamp((u-0.55)/0.45,0.0,1.0),2.2) + 0.5*pow(clamp((-u-0.45)/0.55,0.0,1.0),1.6); }
// signed horizontal margin: positive when boat-space point q is inside the hull
float hullInside(vec3 q){
  float u = q.x/${n(HALF_LEN)};
  if(abs(u)>1.0) return -(abs(q.x)-${n(HALF_LEN)}) - abs(q.z)*0.2;
  float k = hullKeel(u), h = hullSheer(u);
  if(q.y<k) return -1.0;
  float f = pow(clamp((q.y-k)/(h-k),0.0,1.0), ${n(1 / SECTION_E)});
  float w = hullHalfBeam(u)*pow(sqrt(max(0.0, 1.0-(1.0-f)*(1.0-f))), 0.75);
  return w - abs(q.z);
}`;
