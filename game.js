import * as THREE from 'three';
import { VRButton } from 'three/addons/webxr/VRButton.js';
import { Player, add, sub, mul, len, rotY } from './physics.js';
import { boxes } from './level.js';

const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(window.devicePixelRatio);
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.xr.enabled = true;
renderer.xr.setReferenceSpaceType('local-floor');
document.body.append(renderer.domElement, VRButton.createButton(renderer));

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x020203);
scene.fog = new THREE.Fog(0x020203, 3, 14);

const camera = new THREE.PerspectiveCamera(75, window.innerWidth / window.innerHeight, 0.03, 40);
camera.position.set(0, 1.6, 0);
const rig = new THREE.Group();
rig.add(camera);
scene.add(rig);

const colors = { wall: 0x3a3533, floor: 0x232326, prop: 0x5a2e1e };
for (const b of boxes) {
  const size = sub(b.max, b.min);
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(...size),
    new THREE.MeshLambertMaterial({ color: colors[b.kind] }));
  mesh.position.set(...mul(add(b.min, b.max), 0.5));
  scene.add(mesh);
}

scene.add(new THREE.AmbientLight(0x404055, 0.9));
const lamp = (color, power, x, y, z) => {
  const l = new THREE.PointLight(color, power, 12, 1.5);
  l.position.set(x, y, z);
  scene.add(l);
  return l;
};
const flicker = lamp(0xffd09a, 14, 0, 3.2, 0);
lamp(0x6677ff, 6, -4, 2.5, -4);
lamp(0xff3322, 6, 4, 2.5, 4);

// Player body. ?color=FF8800 in the address changes its colour.
const hex = new URLSearchParams(location.search).get('color');
const skin = new THREE.MeshLambertMaterial({
  color: /^[0-9a-f]{6}$/i.test(hex || '') ? '#' + hex : 0x4d9966,
});
const part = geo => { const m = new THREE.Mesh(geo, skin); scene.add(m); return m; };
const torso = part(new THREE.CapsuleGeometry(0.15, 0.18, 4, 12));
const bone = () => part(new THREE.CylinderGeometry(0.045, 0.045, 1, 10));
const arms = [0, 1].map(() => ({
  upper: bone(), fore: bone(), hand: part(new THREE.SphereGeometry(0.055, 16, 12)),
}));
const UP = new THREE.Vector3(0, 1, 0);
function placeBone(mesh, a, b) {
  const d = new THREE.Vector3(...sub(b, a)), l = d.length();
  mesh.position.set(...mul(add(a, b), 0.5));
  mesh.scale.set(1, Math.max(l, 0.001), 1);
  if (l > 0.001) mesh.quaternion.setFromUnitVectors(UP, d.divideScalar(l));
}

const player = new Player(boxes);
player.origin = [0, 0, 3];
const spawn = player.origin.slice();

// Low drone for atmosphere. Audio starts when VR is entered.
let audio;
renderer.xr.addEventListener('sessionstart', () => {
  if (!audio) {
    audio = new AudioContext();
    const gain = audio.createGain();
    gain.gain.value = 0.05;
    gain.connect(audio.destination);
    for (const f of [48, 50.5, 97]) {
      const o = audio.createOscillator();
      o.frequency.value = f;
      o.connect(gain);
      o.start();
    }
  }
  audio.resume();
});

const clock = new THREE.Clock();
const arr = p => [p.x, p.y, p.z];
let turnReady = true;

renderer.setAnimationLoop((time, frame) => {
  const dt = clock.getDelta();
  flicker.intensity = Math.sin(time * 0.013) * Math.sin(time * 0.0071) > 0.55 ? 2 : 14;

  const space = renderer.xr.getReferenceSpace();
  const viewer = frame && frame.getViewerPose(space);
  let head = null, headForward = [0, 0, -1];
  const locals = [null, null], pads = [null, null];
  if (viewer) {
    head = arr(viewer.transform.position);
    const q = viewer.transform.orientation;
    headForward = arr(new THREE.Vector3(0, 0, -1)
      .applyQuaternion(new THREE.Quaternion(q.x, q.y, q.z, q.w)));
    for (const source of frame.session.inputSources) {
      const i = source.handedness === 'left' ? 0 : source.handedness === 'right' ? 1 : -1;
      if (i < 0 || !source.gripSpace) continue;
      const pose = frame.getPose(source.gripSpace, space);
      if (pose) locals[i] = arr(pose.transform.position);
      pads[i] = source.gamepad;
    }
  }

  if (head) {
    const x = pads[1]?.axes[2] ?? 0;           // right stick: snap turn
    if (turnReady && Math.abs(x) > 0.7) { player.turn(-Math.sign(x) * Math.PI / 4, head); turnReady = false; }
    if (Math.abs(x) < 0.3) turnReady = true;
    player.step(dt, head, locals[0], locals[1]);
    if (player.origin[1] < -10) { player.origin = spawn.slice(); player.velocity = [0, 0, 0]; }
  }

  rig.position.set(...player.origin);
  rig.rotation.y = player.yaw;

  torso.visible = !!head;
  arms.forEach((a, i) => {
    const show = !!(head && player.hands[i].pos);
    a.upper.visible = a.fore.visible = a.hand.visible = show;
    if (!show) return;
    const side = i ? 1 : -1;
    const f = rotY(headForward, player.yaw), yaw = Math.atan2(-f[0], -f[2]);
    const h = player.world(head);
    const shoulder = add(h, rotY([0.18 * side, -0.23, 0.08], yaw));
    const wrist = player.hands[i].pos;
    const span = len(sub(wrist, shoulder));
    const bend = Math.sqrt(Math.max(0, 0.16 - (span / 2) ** 2));
    const out = rotY([side * 0.8, -0.4, 0.45], yaw);
    const elbow = add(mul(add(shoulder, wrist), 0.5), mul(out, bend));
    placeBone(a.upper, shoulder, elbow);
    placeBone(a.fore, elbow, wrist);
    a.hand.position.set(...wrist);
    torso.position.set(...add(h, rotY([0, -0.42, 0.1], yaw)));
  });

  renderer.render(scene, camera);
});

addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});
