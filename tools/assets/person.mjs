// `node tools/assets/person.mjs`: makes the person of the game out of one avatar and a few motions
// of the Microsoft Rocketbox library (MIT licence, see assets-src/LICENSES.md).
import { join } from 'node:path';
import { AnimationMixer, Quaternion, Vector3 } from 'three';
import { OUT, download, ffmpeg, pack, readFbx } from './source.mjs';

const LIBRARY = 'https://raw.githubusercontent.com/microsoft/Microsoft-Rocketbox/master/Assets';
const AVATAR = 'Male_Adult_08';
const PICTURES = 'm014';
const MOTIONS = 'Animations/all_animations_max_motextr';

/** Our bones, each with the one it hangs on. Fingers and the face move with hand and head. */
const BONES = [
  ['Pelvis', -1],
  ['Spine', 0],
  ['Spine1', 1],
  ['Spine2', 2],
  ['Neck', 3],
  ['Head', 4],
  ...['L', 'R'].flatMap((side, i) => [
    [`${side}_Clavicle`, 4],
    [`${side}_UpperArm`, 6 + i * 8],
    [`${side}_Forearm`, 7 + i * 8],
    [`${side}_Hand`, 8 + i * 8],
    [`${side}_Thigh`, 0],
    [`${side}_Calf`, 10 + i * 8],
    [`${side}_Foot`, 11 + i * 8],
    [`${side}_Toe0`, 12 + i * 8],
  ]),
];
const NAMES = BONES.map(([name]) => `Bip01_${name}`);

/** Name, file, frames of the result, and whether it is a round of two steps. */
const CLIPS = [
  ['stand', `${MOTIONS}_static/m_idle_neutral_01.max.fbx`, 60, false],
  ['walk', `${MOTIONS}_xy/m_walk_neutral.max.fbx`, 32, true],
  ['run', `${MOTIONS}_xy/m_run_fast_01.max.fbx`, 24, true],
  ['sit', `${MOTIONS}_static/m_sit_chair_idle_neutral_01.max.fbx`, 1, false],
];

/** The library looks along +z in centimetres, and the game along -z in metres. */
const HALF_TURN = new Quaternion(0, 1, 0, 0);
const place = (v) => new Vector3(-v.x / 100, v.y / 100, -v.z / 100);

const fetchFbx = async (path) =>
  readFbx(await download(`${LIBRARY}/${path}`, `rocketbox/${path.split('/').at(-1)}`));

const figure = await fetchFbx(`Avatars/Adults/${AVATAR}/Export/${AVATAR}.fbx`);
figure.updateMatrixWorld(true);
const bonesOf = (root) => {
  const found = new Map();
  root.traverse((object) => object.isBone && found.set(object.name, object));
  return found;
};
const own = bonesOf(figure);
const rest = NAMES.map((name) => ({
  at: place(own.get(name).getWorldPosition(new Vector3())),
  turn: own.get(name).getWorldQuaternion(new Quaternion()),
}));
const jointOf = (bone) => {
  for (let at = bone; at; at = at.parent)
    if (NAMES.includes(at.name)) return NAMES.indexOf(at.name);
  return 0;
};

// ---- Motions: the turn of each bone against its parent, when all turns are zero at rest. ----

/** World turns since the rest pose, and the height of the hips, for one moment of a clip. */
function moment(bones, heights) {
  const turns = NAMES.map((name, i) => {
    const turn = bones.get(name).getWorldQuaternion(new Quaternion());
    turn.multiply(rest[i].turn.clone().invert());
    return HALF_TURN.clone().multiply(turn).multiply(HALF_TURN.clone().invert());
  });
  return { turns, hips: place(bones.get(NAMES[0]).getWorldPosition(heights)) };
}

const fingers = [...own.keys()].filter((name) => /Finger/.test(name));
let grip = null;

async function readClip([name, path, frames, round]) {
  const root = await fetchFbx(path);
  const [clip] = root.animations;
  const mixer = new AnimationMixer(root);
  mixer.clipAction(clip).play();
  const bones = bonesOf(root);
  const moments = Array.from({ length: frames }, (_, i) => {
    mixer.setTime(Math.min((i / frames) * clip.duration, clip.duration - 1e-4));
    root.updateMatrixWorld(true);
    if (name === 'stand' && i === 0)
      grip = new Map(
        fingers.map((finger) => {
          const bone = bones.get(finger);
          const hand = bones.get(`Bip01_${finger[6]}_Hand`);
          const turn = hand.getWorldQuaternion(new Quaternion()).invert();
          return [finger, turn.multiply(bone.getWorldQuaternion(new Quaternion()))];
        }),
      );
    return moment(bones, new Vector3());
  });
  mixer.setTime(clip.duration - 1e-4);
  root.updateMatrixWorld(true);
  const end = place(bones.get(NAMES[0]).getWorldPosition(new Vector3()));
  const stride = round ? moments[0].hips.z - end.z : 0;
  if (round) {
    moments.forEach((one, i) => (one.hips.z += (stride * i) / frames));
    const middle = moments.reduce((sum, one) => sum + one.hips.z, 0) / frames;
    for (const one of moments) one.hips.z -= middle;
  }
  return { name, seconds: clip.duration, stride, round, moments };
}

const clips = [];
for (const clip of CLIPS) clips.push(await readClip(clip));

// ---- The body, with the fingers a little bent as when standing. ----

const mesh = figure.getObjectByProperty('isSkinnedMesh', true);
const { position, normal, uv, skinIndex, skinWeight } = mesh.geometry.attributes;
for (const finger of fingers) {
  const bone = own.get(finger);
  const hand = own.get(`Bip01_${finger[6]}_Hand`);
  const world = hand.getWorldQuaternion(new Quaternion()).multiply(grip.get(finger));
  bone.quaternion.copy(bone.parent.getWorldQuaternion(new Quaternion()).invert().multiply(world));
  bone.updateMatrixWorld(true);
}
figure.updateMatrixWorld(true);
mesh.skeleton.update();

/** Where each material finds its picture in the sheet of four: body, head, hair. */
const CELLS = [
  [0, 0.5],
  [0.5, 0.5],
  [0, 0],
];
const corners = new Map();
const body = { positions: [], normals: [], uvs: [], joints: [], weights: [], indices: [] };
for (const { start, count, materialIndex } of mesh.geometry.groups) {
  for (let i = start; i < start + count; i++) {
    const at = place(mesh.getVertexPosition(i, new Vector3()).applyMatrix4(mesh.matrixWorld));
    // A normal turns as the corner does: seen as a second corner next to the first.
    const tip = new Vector3().fromBufferAttribute(normal, i).multiplyScalar(0.01);
    tip.add(new Vector3().fromBufferAttribute(position, i));
    mesh.applyBoneTransform(i, tip);
    const out = place(tip.applyMatrix4(mesh.matrixWorld)).sub(at).normalize();
    const pulls = new Map();
    for (let n = 0; n < 4; n++) {
      const weight = skinWeight.getComponent(i, n);
      const joint = jointOf(mesh.skeleton.bones[skinIndex.getComponent(i, n)]);
      if (weight > 0) pulls.set(joint, (pulls.get(joint) ?? 0) + weight);
    }
    const sorted = [...pulls].sort((a, b) => b[1] - a[1]);
    const bytes = [0, 1, 2, 3].map((n) => Math.round((sorted[n]?.[1] ?? 0) * 255));
    bytes[0] += 255 - bytes.reduce((sum, byte) => sum + byte, 0);
    const [u, v] = CELLS[materialIndex];
    const corner = [
      [at.x, at.y, at.z],
      [out.x, out.y, out.z].map((value) => Math.round(value * 127)),
      [u + uv.getX(i) / 2, v + uv.getY(i) / 2].map((value) => Math.round(value * 65535)),
      [0, 1, 2, 3].map((n) => sorted[n]?.[0] ?? 0),
      bytes,
    ];
    const key = corner.map((part, n) => part.map((value) => (n ? value : value.toFixed(5)))).join();
    let index = corners.get(key);
    if (index === undefined) {
      corners.set(key, (index = corners.size));
      body.positions.push(...corner[0]);
      body.normals.push(...corner[1], 0);
      body.uvs.push(...corner[2]);
      body.joints.push(...corner[3]);
      body.weights.push(...corner[4]);
    }
    body.indices.push(index);
  }
}

// ---- Shoes on the ground. ----

/** The lowest point of a pose, seen from the hips. */
function lowest(turns) {
  const at = [];
  BONES.forEach(([, parent], i) => {
    const arm = rest[i].at.clone().sub(rest[Math.max(0, parent)].at);
    at.push(parent < 0 ? new Vector3() : arm.applyQuaternion(turns[parent]).add(at[parent]));
  });
  let least = Infinity;
  const [from, sum] = [new Vector3(), new Vector3()];
  for (let i = 0; i < body.weights.length / 4; i++) {
    if (body.positions[i * 3 + 1] > 0.2) continue;
    sum.set(0, 0, 0);
    for (let n = 0; n < 4; n++) {
      const joint = body.joints[i * 4 + n];
      from.fromArray(body.positions, i * 3).sub(rest[joint].at);
      from.applyQuaternion(turns[joint]).add(at[joint]);
      sum.addScaledVector(from, body.weights[i * 4 + n] / 255);
    }
    least = Math.min(least, sum.y);
  }
  return least;
}

const motions = {};
const facts = { bones: BONES.map(([name, parent], i) => [name, parent, rest[i].at.toArray()]) };
facts.clips = {};
for (const { name, seconds, stride, round, moments } of clips) {
  const low = moments.map(({ turns }) => lowest(turns));
  // Running leaves the ground between two steps, and everything else never does.
  const fall = Math.min(...moments.map(({ hips }, i) => hips.y + low[i]));
  const lifts = moments.map(({ hips }, i) => (name === 'run' ? hips.y - fall : -low[i]));
  // A round begins where the left foot comes down: it is furthest ahead.
  const ahead = moments.map(({ turns }) => {
    const thigh = new Vector3(0, -1, 0).applyQuaternion(turns[NAMES.indexOf('Bip01_L_Thigh')]);
    const calf = new Vector3(0, -1, 0).applyQuaternion(turns[NAMES.indexOf('Bip01_L_Calf')]);
    return -(thigh.z + calf.z);
  });
  const first = round ? ahead.indexOf(Math.max(...ahead)) : 0;
  const data = [];
  moments.forEach((_, n) => {
    const i = (n + first) % moments.length;
    const { turns, hips } = moments[i];
    data.push(hips.x, name === 'sit' ? hips.y : lifts[i], hips.z);
    BONES.forEach(([, parent], bone) => {
      const turn = turns[bone].clone();
      if (parent >= 0) turn.premultiply(turns[parent].clone().invert());
      if (turn.w < 0) turn.set(-turn.x, -turn.y, -turn.z, -turn.w);
      data.push(turn.x, turn.y, turn.z, turn.w);
    });
  });
  motions[name] = Int16Array.from(data, (value) => Math.round(value * 32767));
  facts.clips[name] = { frames: moments.length, seconds, stride };
  console.log(
    name,
    seconds.toFixed(2),
    's, stride',
    stride.toFixed(2),
    'hips',
    lifts[0].toFixed(3),
  );
}

pack(
  join(OUT, 'person.bin'),
  {
    positions: Float32Array.from(body.positions),
    normals: Int8Array.from(body.normals),
    uvs: Uint16Array.from(body.uvs, (value) => Math.min(65535, Math.max(0, value))),
    joints: Uint8Array.from(body.joints),
    weights: Uint8Array.from(body.weights),
    indices: Uint16Array.from(body.indices),
    ...motions,
  },
  facts,
);
console.log(corners.size, 'corners,', body.indices.length / 3, 'triangles');

// ---- One sheet for the three pictures. ----

const picture = (name) =>
  download(
    `${LIBRARY}/Avatars/Adults/${AVATAR}/Textures/${PICTURES}_${name}.tga`,
    `rocketbox/${PICTURES}_${name}.tga`,
  );
const sheet = (size, format, ground, inputs) => [
  ...inputs.flatMap((path) => ['-i', path]),
  '-filter_complex',
  `color=${ground}:s=${size * 2}x${size * 2},format=${format}[g];` +
    inputs
      .map((_, i) => `[${i}]scale=${size}:${size}:flags=area,format=${format}[p${i}];`)
      .join('') +
    inputs
      .map((_, i) => {
        const from = i ? `[s${i}]` : '[g]';
        const [x, y] = [i === 1 ? size : 0, i === 2 ? size : 0];
        const to = i === inputs.length - 1 ? '' : `[s${i + 1}]`;
        return `${from}[p${i}]overlay=${x}:${y}:format=rgb:alpha=straight${to}`;
      })
      .join(';'),
  '-frames:v',
  '1',
];
const colours = [
  await picture('body_color'),
  await picture('head_color'),
  await picture('opacity_color'),
];
const bumps = [await picture('body_normal'), await picture('head_normal')];
ffmpeg(
  ...sheet(1024, 'rgba', 'black@0', colours.slice(0, 3)),
  '-c:v',
  'libwebp',
  '-quality',
  '82',
  join(OUT, 'person.webp'),
);
ffmpeg(
  ...sheet(512, 'rgb24', '0x8080ff', bumps),
  '-c:v',
  'libwebp',
  '-quality',
  '85',
  join(OUT, 'person_bumps.webp'),
);
