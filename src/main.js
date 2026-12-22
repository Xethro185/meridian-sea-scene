import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GUI } from 'three/addons/libs/lil-gui.module.min.js';
import { EQUIRECT_GLSL } from './common.js';
import { Ocean, bindOcean } from './ocean.js';
import { Interaction, Probes } from './interaction.js';
import { Sky } from './sky.js';
import { createWater, cullWater } from './water.js';
import { createIsland, animateIsland } from './island.js';
import { createBoat } from './model.js';
import { bakeOcclusion, weatherMaterials } from './surfacing.js';
import { animateFlag, BoatPhysics } from './boat.js';
import { buildBVH } from './raytrace.js';
import { Spray } from './spray.js';
import { Post } from './post.js';
import { ShotCamera, SHOTS, REEL } from './camera.js';

const WEATHER = {
  'Golden hour': { windSpeed: 10, fetch: 150, swellHeight: 0.9, swellPeriod: 9, choppiness: 1.0, whitecaps: 0.48, clouds: 0.42, haze: 1.4, sunElevation: 13, sunAzimuth: 152, exposure: 0.74 },
  'Fresh breeze': { windSpeed: 13, fetch: 200, swellHeight: 1.3, swellPeriod: 9.5, choppiness: 1.05, whitecaps: 0.55, clouds: 0.45, haze: 1.0, sunElevation: 32, sunAzimuth: 150, exposure: 0.52 },
  'Calm evening': { windSpeed: 4, fetch: 40, swellHeight: 0.5, swellPeriod: 11, choppiness: 0.9, whitecaps: 0.3, clouds: 0.3, haze: 1.6, sunElevation: 6, sunAzimuth: 236, exposure: 1.15 },
  'Gale': { windSpeed: 19, fetch: 140, swellHeight: 1.8, swellPeriod: 11, choppiness: 1.1, whitecaps: 0.62, clouds: 0.85, haze: 2.2, sunElevation: 24, sunAzimuth: 130, exposure: 0.85 },
};

const params = {
  weather: 'Golden hour', ...WEATHER['Golden hour'],
  windAngle: 35, swellAngle: 62,
  camera: 'Cinematic', shot: 'Hero', letterbox: true, resolution: 1,
  filmSamples: 32, filmSeconds: 8, filmHeight: 2160, autoResolution: true,
};
const derive = () => {
  params.windDir = THREE.MathUtils.degToRad(params.windAngle);
  params.swellDir = THREE.MathUtils.degToRad(params.swellAngle);
};
derive();

const renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance', preserveDrawingBuffer: true });
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
document.body.appendChild(renderer.domElement);
if (!renderer.extensions.get('EXT_color_buffer_float')) throw new Error('This scene needs WebGL2 float render targets.');

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(30, 1, 0.3, 90000);

const sky = new Sky(renderer);
const ocean = new Ocean(renderer, params);
const interaction = new Interaction(renderer);
const probes = new Probes(renderer);

const boat = createBoat();
scene.add(boat);
const bvh = buildBVH(boat);
bakeOcclusion(renderer, boat, bvh);
weatherMaterials(boat);
const physics = new BoatPhysics(boat);

const shared = {
  uSim: { value: null }, uSimOrigin: { value: interaction.origin },
  uSky: { value: sky.rt.texture }, uSunDir: { value: sky.sunDir }, uSunColor: { value: new THREE.Vector3() },
  uFog: { value: 0.0002 }, uFoamAmount: { value: 1 },
  uBoatInv: { value: new THREE.Matrix4() }, uBoatMat: { value: boat.matrixWorld },
  uWindDir: { value: new THREE.Vector2(1, 0) }, uWindSpeed: { value: 10 }, uTime: { value: 0 },
  uPointScale: { value: 1000 }, uSeed: { value: new THREE.Vector2() },
};
const water = createWater(shared, bvh);
scene.add(water);
const spray = new Spray(scene, shared);
const island = createIsland(shared);
scene.add(island);

// sky backdrop with the sun disc
const backdrop = new THREE.Mesh(
  new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3)),
  new THREE.ShaderMaterial({
    depthWrite: false, depthTest: false,
    uniforms: { uSky: shared.uSky, uSunDir: shared.uSunDir, uSunColor: shared.uSunColor, uInvProj: { value: new THREE.Matrix4() }, uCamMat: { value: camera.matrixWorld } },
    vertexShader: 'uniform mat4 uInvProj; uniform mat4 uCamMat; varying vec3 vDir; void main(){ vec4 v = uInvProj*vec4(position.xy,1.0,1.0); vDir = mat3(uCamMat)*(v.xyz/v.w); gl_Position = vec4(position.xy,0.0,1.0); }',
    fragmentShader: /* glsl */`
      uniform sampler2D uSky; uniform vec3 uSunDir; uniform vec3 uSunColor; varying vec3 vDir;
      ${EQUIRECT_GLSL}
      void main(){
        vec3 d = normalize(vDir);
        // explicit lod 0 avoids a mip seam where atan wraps
        vec3 c = textureLod(uSky, equirectUv(d), 0.0).rgb;
        float a = acos(clamp(dot(d, uSunDir), -1.0, 1.0));
        float disc = 1.0 - smoothstep(0.0046, 0.0056, a);
        float limb = 1.0 - 0.5*pow(min(a/0.0051, 1.0), 2.0);
        c += uSunColor*(disc*limb*260.0 + exp(-a*90.0)*0.35 + exp(-a*16.0)*0.035);
        gl_FragColor = vec4(c, 1.0);
      }`,
  }));
backdrop.frustumCulled = false;
backdrop.renderOrder = -10;
scene.add(backdrop);

const sun = new THREE.DirectionalLight(0xffffff, 1);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
Object.assign(sun.shadow.camera, { left: -9, right: 9, top: 9, bottom: -9, near: 1, far: 60 });
sun.shadow.bias = -0.0002;
sun.shadow.normalBias = 0.03;
sun.shadow.radius = 2.5;
scene.add(sun, sun.target);

const post = new Post(renderer);
const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.maxPolarAngle = Math.PI * 0.497;
controls.minDistance = 4;
controls.maxDistance = 600;
controls.enabled = false;
const shots = new ShotCamera(camera);
renderer.domElement.addEventListener('pointerdown', () => {
  if (params.camera === 'Free' || filming) return;
  params.camera = 'Free';
  setCameraMode();
  gui.controllersRecursive().forEach((c) => c.updateDisplay());
});

let skyDirty = true, seaDirty = false;
function applySky() {
  sky.update(params);
  scene.environment = sky.env.texture;
  const c = sky.sunIrradiance;
  shared.uSunColor.value.set(c.r, c.g, c.b);
  sun.color.copy(c);
  sun.intensity = 1;
  shared.uFog.value = 0.00009 * params.haze + Math.max(0, params.clouds - 0.6) * 0.0008;
  post.final.uniforms.exposure.value = params.exposure;
  skyDirty = false;
}

function setSize(w, h, samples) {
  renderer.setPixelRatio(1);
  renderer.setSize(w, h, false);
  post.setSize(w, h, samples);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}
let filming = false, autoScale = 1;
function onResize() {
  if (filming) return;
  // cap the live image near 1080p wide, then let the frame-rate governor trim it
  const s = Math.min(devicePixelRatio, 1.5, 1920 / innerWidth) * params.resolution * autoScale;
  setSize(Math.round(innerWidth * s), Math.round(innerHeight * s), 2);
}
addEventListener('resize', onResize);

// ---------------------------------------------------------------- simulation
let time = 40, offline = false;
const wind = new THREE.Vector3();
const keys = {};
addEventListener('keydown', (e) => {
  keys[e.code] = true;
  if (e.code === 'KeyC') { params.camera = params.camera === 'Free' ? 'Cinematic' : 'Free'; setCameraMode(); gui.controllersRecursive().forEach((c) => c.updateDisplay()); }
  if (e.code === 'KeyN') { shots.setShot(shots.index + 1); }
  if (e.code === 'KeyH') { gui.show(gui._hidden); meter.hidden = gui._hidden; }
});
addEventListener('keyup', (e) => (keys[e.code] = false));

function simulate(dt) {
  time += dt;
  if (seaDirty) { ocean.rebuild(); seaDirty = false; }
  wind.set(Math.cos(params.windDir), 0, Math.sin(params.windDir)).multiplyScalar(params.windSpeed);
  shared.uWindDir.value.set(Math.cos(params.windDir), Math.sin(params.windDir));
  shared.uWindSpeed.value = params.windSpeed;
  shared.uTime.value = time;

  ocean.update(time, dt);

  if (keys.KeyW) physics.throttle = Math.min(1, physics.throttle + dt * 0.5);
  if (keys.KeyS) physics.throttle = Math.max(-0.4, physics.throttle - dt * 0.5);
  physics.rudder = (keys.KeyA ? -1 : 0) + (keys.KeyD ? 1 : 0);
  if (probes.ready && dt > 0) {
    physics.step(dt, probes.heights, wind);
    // never let the orbit camera dip under a wave
    if (params.camera === 'Free') camera.position.y = Math.max(camera.position.y, probes.heights[31] + 0.45);
  }
  physics.probePoints(probes.points);
  probes.points[31].set(camera.position.x, camera.position.z);
  probes.update(ocean, offline);

  interaction.update(dt, ocean, boat, physics.throttle, time);
  spray.update(dt, ocean, physics, wind);
  animateFlag(boat, time, params.windDir, params.windSpeed);
}

const prevBoat = new THREE.Vector3();
function updateCamera(dt) {
  if (params.camera === 'Cinematic') {
    shots.update(dt, boat, time, !filming, probes.heights[31]);
    params.shot = SHOTS[shots.index].name;
  } else {
    const delta = boat.position.clone().sub(prevBoat).setY(0);
    camera.position.add(delta);
    controls.target.add(delta);
    controls.update();
    shots.focus = camera.position.distanceTo(controls.target);
  }
  prevBoat.copy(boat.position);
}
function setCameraMode() {
  controls.enabled = params.camera === 'Free';
  if (controls.enabled) {
    controls.target.copy(boat.position).setY(1.2);
    camera.fov = 40;
    camera.updateProjectionMatrix();
    prevBoat.copy(boat.position);
  }
}

function renderScene() {
  camera.updateMatrixWorld();
  bindOcean(water.userData.material.uniforms, ocean);
  shared.uSim.value = interaction.texture;
  shared.uBoatInv.value.copy(boat.matrixWorld).invert();
  shared.uPointScale.value = post.scene.height * camera.projectionMatrix.elements[5] * 0.5;
  backdrop.material.uniforms.uInvProj.value.copy(camera.projectionMatrixInverse);
  sun.position.copy(boat.position).addScaledVector(sky.sunDir, 25);
  sun.target.position.copy(boat.position);
  const l = shared.uSunColor.value;
  spray.fill.value.set(l.x * 0.02 + 0.3, l.y * 0.02 + 0.37, l.z * 0.02 + 0.46);
  animateIsland(island, time);
  cullWater(water, camera);
  renderer.setRenderTarget(post.scene);
  renderer.render(scene, camera);
}

// ---------------------------------------------------------------- film renderer
const halton = (i, b) => { let f = 1, r = 0; while (i > 0) { f /= b; r += f * (i % b); i = Math.floor(i / b); } return r; };

/** One film frame: many samples across the shutter, the lens aperture, the pixel and the sun disc. */
const FPS = 25;
async function filmFrame(samples, frameDt = 1 / FPS) {
  const shutter = frameDt * 0.5; // 180 degree shutter
  offline = true;
  const sunBase = sky.sunDir.clone();
  const t1 = new THREE.Vector3().crossVectors(sunBase, new THREE.Vector3(0, 1, 0)).normalize();
  const t2 = new THREE.Vector3().crossVectors(sunBase, t1);
  post.clearAccum();
  for (let i = 0; i < samples; i++) {
    const dt = shutter / samples;
    simulate(dt);
    updateCamera(dt);
    const basePos = camera.position.clone();
    const e = camera.projectionMatrix.elements;
    // thin-lens aperture, f/5.6 on the current focal length
    const focal = 0.02025 / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2));
    const r = (focal / 5.6 / 2) * Math.sqrt(halton(i + 1, 7)), a = 2 * Math.PI * halton(i + 1, 11);
    const dx = Math.cos(a) * r * 2, dy = Math.sin(a) * r * 2;
    camera.updateMatrixWorld();
    camera.position.addScaledVector(new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 0), dx)
      .addScaledVector(new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 1), dy);
    e[8] += -e[0] * dx / shots.focus + (2 * (halton(i + 1, 2) - 0.5)) / post.scene.width;
    e[9] += -e[5] * dy / shots.focus + (2 * (halton(i + 1, 3) - 0.5)) / post.scene.height;
    camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
    // soft sun: sample across its disc
    const sr = 0.0047 * Math.sqrt(halton(i + 1, 5)), sa = 2 * Math.PI * halton(i + 1, 13);
    sky.sunDir.copy(sunBase).addScaledVector(t1, Math.cos(sa) * sr).addScaledVector(t2, Math.sin(sa) * sr).normalize();
    shared.uSeed.value.set((i * 37.17) % 113, (i * 71.53) % 97);
    renderScene();
    post.addSample(1 / samples);
    sky.sunDir.copy(sunBase);
    camera.position.copy(basePos);
    camera.updateProjectionMatrix();
    if (i % 4 === 3) await new Promise((res) => setTimeout(res, 0));
  }
  post.present(post.accum.texture, time);
  // rest of the frame interval (shutter closed)
  simulate(frameDt - shutter);
  updateCamera(frameDt - shutter);
  offline = false;
}

const status = document.getElementById('status');
let filmAbort = false;

/** let the sea, wake, spray and boat settle before the camera rolls */
async function preroll(seconds) {
  offline = true;
  updateCamera(0);
  for (let i = 0; i < seconds * 30; i++) {
    simulate(1 / 30);
    updateCamera(0);
    if (i % 6 === 0) { status.textContent = `Settling the sea ${Math.round(i / seconds / 0.3)}%`; await new Promise((r) => setTimeout(r, 0)); }
  }
  offline = false;
}
async function saveFrame(name) {
  const blob = await new Promise((res) => renderer.domElement.toBlob(res, name.endsWith('.jpg') ? 'image/jpeg' : 'image/png', 0.95));
  const reply = await fetch('/save?name=' + encodeURIComponent(name), { method: 'POST', body: blob });
  if (!reply.ok) throw new Error('could not save the frame; start the scene with serve.mjs');
}
/** mode: 'still', 'sequence' (current shot) or 'reel' (the edited film) */
async function renderFilm(mode) {
  if (filming) return;
  filming = true; filmAbort = false;
  const w = Math.round(params.filmHeight * 16 / 9), h = params.filmHeight;
  gui.hide();
  setSize(w, h, 4);
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const before = { camera: params.camera, weather: params.weather };
  params.camera = 'Cinematic';
  const fade = post.final.uniforms.fade;
  const { letterbox, grain } = post.final.uniforms;
  if (mode === 'reel') { letterbox.value = 0; grain.value = 0.01; }
  try {
    if (mode === 'still') {
      await filmFrame(Math.max(64, params.filmSamples));
      await saveFrame(`still-${stamp}.png`);
      status.textContent = 'Saved to renders/';
    } else {
      const cuts = mode === 'reel' ? REEL : [{ shot: SHOTS[shots.index].name, seconds: params.filmSeconds }];
      const total = cuts.reduce((n, c) => n + Math.round(c.seconds * FPS), 0);
      let frame = 0, weather = null;
      for (let ci = 0; ci < cuts.length && !filmAbort; ci++) {
        const cut = cuts[ci];
        if (mode === 'reel') {
          if (cut.weather !== weather) {
            weather = cut.weather;
            Object.assign(params, WEATHER[weather], { weather });
            refresh(); applySky();
            physics.throttle = 0;
          }
          physics.throttle = cut.throttle || 0;
          shots.setShot(SHOTS.findIndex((s) => s.name === cut.shot), 0, cut.seconds);
          await preroll(cut.throttle ? 9 : 5);
          shots.setShot(shots.index, 0, cut.seconds);
        }
        const n = Math.round(cut.seconds * FPS);
        for (let f = 0; f < n && !filmAbort; f++, frame++) {
          status.textContent = `Film render ${frame + 1}/${total}  ·  Esc to stop`;
          let level = Math.min(1, (frame + 1) / FPS, (total - frame) / 38);
          if (ci > 0 && cuts[ci - 1].weather !== cut.weather) level = Math.min(level, (f + 1) / 12);
          if (ci + 1 < cuts.length && cuts[ci + 1].weather !== cut.weather) level = Math.min(level, (n - f) / 12);
          fade.value = mode === 'reel' ? level : 1;
          await filmFrame(params.filmSamples);
          await saveFrame(`${stamp}/frame-${String(frame).padStart(5, '0')}.jpg`);
        }
      }
      status.textContent = `Saved frames to renders/${stamp}/  ·  run: node encode.mjs ${stamp}`;
    }
  } catch (err) {
    status.textContent = 'Film render failed: ' + err.message;
  }
  fade.value = 1;
  letterbox.value = params.letterbox ? 1 : 0;
  grain.value = 0.022;
  params.camera = before.camera;
  filming = false;
  gui.show();
  setCameraMode();
  onResize();
  setTimeout(() => (status.textContent = ''), 12000);
}
addEventListener('keydown', (e) => { if (e.code === 'Escape') filmAbort = true; });

// ---------------------------------------------------------------- UI
const gui = new GUI({ title: 'Sea  (H hides)' });
const refresh = () => { derive(); skyDirty = true; seaDirty = true; };
gui.add(params, 'weather', Object.keys(WEATHER)).name('Weather').onChange((v) => {
  Object.assign(params, WEATHER[v]); refresh(); gui.controllersRecursive().forEach((c) => c.updateDisplay());
});
const sea = gui.addFolder('Wind & sea');
sea.add(params, 'windSpeed', 1, 24, 0.5).name('Wind (m/s)').onFinishChange(refresh);
sea.add(params, 'windAngle', -180, 180, 1).name('Wind direction').onFinishChange(refresh);
sea.add(params, 'swellHeight', 0, 4, 0.1).name('Swell height (m)').onFinishChange(refresh);
sea.add(params, 'swellPeriod', 6, 16, 0.5).name('Swell period (s)').onFinishChange(refresh);
sea.add(params, 'choppiness', 0, 1.3, 0.05).name('Crest sharpness');
sea.add(params, 'whitecaps', 0.1, 0.9, 0.01).name('Whitecaps');
const light = gui.addFolder('Light');
light.add(params, 'sunElevation', 1, 70, 0.5).name('Sun height').onFinishChange(refresh);
light.add(params, 'sunAzimuth', 0, 360, 1).name('Sun bearing').onFinishChange(refresh);
light.add(params, 'clouds', 0, 1, 0.01).name('Cloud cover').onFinishChange(refresh);
light.add(params, 'haze', 0.3, 4, 0.1).name('Haze').onFinishChange(refresh);
light.add(params, 'exposure', 0.15, 1.5, 0.01).name('Exposure').onChange((v) => (post.final.uniforms.exposure.value = v));
const cam = gui.addFolder('Camera');
cam.add(params, 'camera', ['Cinematic', 'Free']).name('Mode (C)').onChange(setCameraMode);
cam.add(params, 'shot', SHOTS.map((s) => s.name)).name('Shot (N)').listen().onChange((v) => shots.setShot(SHOTS.findIndex((s) => s.name === v)));
cam.add(params, 'letterbox').name('2.39:1 frame').onChange((v) => (post.final.uniforms.letterbox.value = v ? 1 : 0));
cam.add(params, 'resolution', 0.5, 1.5, 0.05).name('Live resolution').onFinishChange(onResize);
cam.add(params, 'autoResolution').name('Hold 60 fps').onChange(() => { autoScale = 1; onResize(); });
const film = gui.addFolder('Film render (offline)');
film.add(params, 'filmHeight', { '720p': 720, '1080p': 1080, '1440p': 1440, '4K': 2160 }).name('Size');
film.add(params, 'filmSamples', 8, 128, 8).name('Samples / frame');
film.add(params, 'filmSeconds', 1, 60, 1).name('Seconds');
film.add({ still: () => renderFilm('still') }, 'still').name('Render still');
film.add({ movie: () => renderFilm('sequence') }, 'movie').name('Render this shot');
film.add({ reel: () => renderFilm('reel') }, 'reel').name('Render the full film');

// ---------------------------------------------------------------- loop
onResize();
applySky();
simulate(1 / 60);
updateCamera(0);

let last = performance.now(), paused = false, frames = 0, fpsTime = 0;
const stats = { fps: 0 };
const meter = document.getElementById('meter');
const gl = renderer.getContext(), info = gl.getExtension('WEBGL_debug_renderer_info');
const rawGpu = info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : '';
const gpuName = (rawGpu.match(/(NVIDIA[^,(]*|AMD[^,(]*|Radeon[^,(]*|Intel[^,(]*|Apple[^,(]*)(?=[ (])/g) || ['GPU']).pop().trim();
if (/Intel/.test(rawGpu)) status.textContent = 'Running on the integrated GPU. For full speed: Windows Settings > System > Display > Graphics > your browser > High performance, then restart it.';
renderer.setAnimationLoop((now) => {
  const dt = Math.max(0, Math.min((now - last) / 1000, 1 / 20));
  last = now;
  if (filming || paused) return;
  if (skyDirty) applySky();
  simulate(dt);
  updateCamera(dt);
  shared.uSeed.value.set(0, 0);
  renderScene();
  post.present(post.scene.texture, time);
  frames++; fpsTime += dt;
  if (fpsTime > 1) {
    stats.fps = frames / fpsTime; frames = 0; fpsTime = 0;
    meter.textContent = `${Math.round(stats.fps)} fps · ${post.scene.width}x${post.scene.height} · ${gpuName}`;
    if (params.autoResolution && time > 45) {
      const next = stats.fps < 52 ? Math.max(0.6, autoScale - 0.1) : stats.fps > 58.5 ? Math.min(1, autoScale + 0.05) : autoScale;
      if (Math.abs(next - autoScale) > 0.001) { autoScale = next; onResize(); }
    }
  }
});

// hooks used by the screenshot tool
window.__app = {
  params, stats, physics, boat, camera, shots, probes, bvh,
  get time() { return time; },
  async warm(seconds) {
    paused = true; offline = true;
    for (let i = 0; i < seconds * 30; i++) {
      simulate(1 / 30);
      updateCamera(1 / 30);
      if (i % 3 === 0) await new Promise((r) => setTimeout(r, 0));
    }
    offline = false;
  },
  setShot(i, t) { shots.setShot(i, t); updateCamera(0); },
  renderFilm,
  weather(name) { Object.assign(params, WEATHER[name], { weather: name }); refresh(); applySky(); gui.controllersRecursive().forEach((c) => c.updateDisplay()); },
  ocean, renderer, hideUI() { gui.hide(); },
  async still(samples) { paused = true; if (skyDirty) applySky(); offline = true; for (let i = 0; i < 3; i++) { updateCamera(0); simulate(1e-4); } updateCamera(0); offline = false; await filmFrame(samples); },
  resume() { paused = false; },
};
