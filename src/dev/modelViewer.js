import * as THREE from 'three';
import { AircraftView } from '../aircraft/aircraftView.js';
import { getAircraft } from '../aircraft/index.js';
import { FlightModel } from '../flight/flightModel.js';
import { SimWorld } from '../flight/world.js';

// Developer tool (not part of the game build): view one aircraft model in a studio setting.
// /models.html?id=jumbo&yaw=35&pitch=12&dist=1.5&night=1&gear=0&look=0.3
// Extra parameters: d (absolute camera distance, m), tx/ty/tz (look-at point, body frame), fov, lod (0/1/2 forces a level),
// air=1 (no ground, as in flight), throttle, flaps, aileron/elevator/rudder (-1..1 surface test), w/h (size),
// sun (azimuth deg), rpm=1 (prop at speed), ab=1 (afterburner).

const q = new URLSearchParams(location.search);
const num = (k, d) => (q.has(k) ? Number(q.get(k)) : d);
const spec = getAircraft(q.get('id') ?? 'cessna172');

const renderer = new THREE.WebGLRenderer({ antialias: true, logarithmicDepthBuffer: true, preserveDrawingBuffer: true });
renderer.setSize(innerWidth, innerHeight);
renderer.setPixelRatio(1);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 0.95;
document.body.appendChild(renderer.domElement);

const scene = new THREE.Scene();
const night = num('night', 0);
const air = q.get('air') === '1';
scene.background = new THREE.Color(q.has('bg') ? `#${q.get('bg')}` : night ? 0x05070d : 0x9db8d6); // bg=ff00ff makes see-through holes obvious
const sunAz = (num('sun', -35) * Math.PI) / 180;
const sun = new THREE.DirectionalLight(night ? 0x9db4ff : 0xfff1d6, night ? 0.5 : 2.6);
sun.position.set(Math.cos(sunAz) * 700, 600, Math.sin(sunAz) * 700);
const hemi = new THREE.HemisphereLight(0xcfe3f5, 0x5d6a52, night ? 0.18 : 1.1);
scene.add(sun, hemi);
{ // sky reflections like in the game
  const env = new THREE.Scene(); const sky = new THREE.Mesh(new THREE.SphereGeometry(50, 32, 24), new THREE.ShaderMaterial({ side: THREE.BackSide, vertexShader: 'varying vec3 p; void main(){ p = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: `varying vec3 p; void main(){ vec3 d = normalize(p); vec3 c = d.y > 0.0 ? mix(vec3(0.75, 0.85, 0.95), vec3(0.18, 0.36, 0.72), pow(d.y, 0.55)) : mix(vec3(0.42, 0.44, 0.40), vec3(0.16, 0.17, 0.14), min(1.0, -d.y * 2.0)); float s = max(0.0, dot(d, normalize(vec3(${Math.cos(sunAz).toFixed(3)}, 0.85, ${Math.sin(sunAz).toFixed(3)})))); c += vec3(1.0, 0.9, 0.7) * (pow(s, 600.0) * 30.0 + pow(s, 12.0) * 0.25); gl_FragColor = vec4(c * ${night ? '0.03' : '1.0'}, 1.0); }` })); env.add(sky);
  scene.environment = new THREE.PMREMGenerator(renderer).fromScene(env, 0, 0.1, 100).texture; hemi.intensity *= 0.35;
}
// Ground: grass with an asphalt apron under the aircraft.
const ground = new THREE.Mesh(new THREE.PlaneGeometry(4000, 4000), new THREE.MeshStandardMaterial({ color: 0x4f5a48, roughness: 1 }));
ground.rotation.x = -Math.PI / 2;
const apron = new THREE.Mesh(new THREE.PlaneGeometry(60, 60), new THREE.MeshStandardMaterial({ color: 0x55585c, roughness: 0.95 }));
apron.rotation.x = -Math.PI / 2;
apron.position.y = 0.01;
ground.add(apron);
if (!air) scene.add(ground);

const model = new FlightModel(spec, new SimWorld());
model.reset({ mode: 'runway' });
if (q.get('gear') === '0' || air) { model.gear.extension = model.gear.target = 0; model.controls.gearDown = false; }
const view = new AircraftView(spec, q.has('lod') ? { detail: num('lod', 2) } : { detail: 2 });
await view.ready;
scene.add(view.root);
window.__view = view;
if (view.setNight) view.setNight(night);
model.controls.lights = !!night;
if (q.has('throttle')) model.controls.throttle.fill(num('throttle', 0));
if (q.has('flaps')) { model.controls.flapsStage = num('flaps', 0); model.surfaces.flap = spec.flaps.stages[model.controls.flapsStage].deg; }
for (let i = 0; i < 30; i++) model.step(1 / 120, true);
if (q.has('aileron')) model.surfaces.aileron = num('aileron', 0) * 0.35;
if (q.has('elevator')) model.surfaces.elevator = num('elevator', 0) * 0.35;
if (q.has('rudder')) model.surfaces.rudder = num('rudder', 0) * 0.4;
if (q.has('brake') || q.has('speedbrake')) model.surfaces.speedbrake = num(q.has('brake') ? 'brake' : 'speedbrake', 0);
if (q.has('gearext')) model.gear.extension = num('gearext', 1);
if (q.get('ab') === '1') for (const e of model.engines) e.afterburner = 1;
if (q.get('rpm') === '1') for (const e of model.engines) { e.spool = 1; e.running = true; }
for (const kv of (q.get('ch') ?? '').split(',').filter(Boolean)) { const [k, v] = kv.split(':'); model.special.pos[k] = Number(v); }
if (q.has('mode')) { model.special.mode = q.get('mode'); model.telemetry.mach = num('mach', 0); for (const e of model.engines) { e.running = true; e.thrust = 1e5; } }
if (q.has('heat')) { const [w, e] = q.get('heat').split(',').map(Number); model.special.airT = 230; model.special.skinT = w; model.special.edgeT = e; }
if (q.has('char')) view.uniforms.uChar.value = num('char', 0);
if (q.has('hide')) for (const n of q.get('hide').split(',')) view.detach(n);
for (let i = 0; i < 40; i++) view.update(model, 1, 0.06, i * 0.06 + 0.02);
view.root.position.set(0, 0, 0);
view.root.quaternion.identity();
ground.position.y = spec.gear.mainLeft.y;
const camera = new THREE.PerspectiveCamera(num('fov', 40), innerWidth / innerHeight, 0.05, 5000);
{
  const d = q.has('d') ? num('d', 10) : view.chaseDistance * num('dist', 1) * 0.9;
  const yaw = (num('yaw', 35) * Math.PI) / 180;
  const pitch = (num('pitch', 12) * Math.PI) / 180;
  const [tx, ty, tz] = [num('tx', 0), num('ty', 0), num('tz', 0)];
  // yaw 0 = looking at the tail; positive yaw swings toward the right side; 90 = from the right, 180 = from the nose.
  camera.position.set(tx + Math.cos(yaw) * Math.cos(pitch) * -d, ty + Math.sin(pitch) * d, tz + Math.sin(yaw) * Math.cos(pitch) * d);
  camera.lookAt(tx, ty, tz);
}
let frames = 0;
function frame() {
  renderer.render(scene, camera);
  if (++frames === 3) {
    const info = renderer.info;
    window.__info = { calls: info.render.calls, tris: info.render.triangles, textures: info.memory.textures, geometries: info.memory.geometries };
    document.title = 'ready';
  }
  requestAnimationFrame(frame);
}
frame();
