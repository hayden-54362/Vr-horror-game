// Arm-based locomotion with no rendering code, so it can be tested in Node.
// World = list of axis-aligned boxes {min:[x,y,z], max:[x,y,z]}. Vectors are [x,y,z].
export const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const mul = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
export const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const len = a => Math.hypot(a[0], a[1], a[2]);
export const rotY = (v, yaw) => {
  const c = Math.cos(yaw), s = Math.sin(yaw);
  return [c * v[0] + s * v[2], v[1], -s * v[0] + c * v[2]];
};
const clampLen = (a, m) => (len(a) > m ? mul(a, m / len(a)) : a);

const CFG = {
  handRadius: 0.05, bodyRadius: 0.2, bodyDrop: 0.45, maxArm: 1.2,
  lift: 0.015, breakDist: 0.6, slide: 0.35, gravity: -9.81,
  launch: 1.15, minLaunch: 0.6, maxSpeed: 6.5,
};

// Returns the contact normal if the sphere overlaps the box, after pushing p out.
function pushOut(p, r, box) {
  const q = [0, 1, 2].map(i => Math.min(box.max[i], Math.max(box.min[i], p[i])));
  const d = sub(p, q), dist = len(d);
  if (dist >= r) return null;
  if (dist > 1e-6) {
    const n = mul(d, 1 / dist);
    for (let i = 0; i < 3; i++) p[i] = q[i] + n[i] * r;
    return n;
  }
  // Centre is inside the box: leave through the nearest face.
  let best = Infinity, axis = 0, side = 1;
  for (let i = 0; i < 3; i++) {
    if (p[i] - box.min[i] < best) { best = p[i] - box.min[i]; axis = i; side = -1; }
    if (box.max[i] - p[i] < best) { best = box.max[i] - p[i]; axis = i; side = 1; }
  }
  p[axis] = side > 0 ? box.max[axis] + r : box.min[axis] - r;
  const n = [0, 0, 0]; n[axis] = side;
  return n;
}

// Moves a sphere in small steps so it cannot pass through thin geometry.
function sweep(from, to, r, boxes, stopOnHit) {
  const steps = Math.max(1, Math.ceil(len(sub(to, from)) / (r * 0.5)));
  const step = mul(sub(to, from), 1 / steps);
  let p = from.slice(), normal = null;
  for (let s = 0; s < steps; s++) {
    p = add(p, step);
    for (const b of boxes) normal = pushOut(p, r, b) || normal;
    if (normal && stopOnHit) break;
  }
  return { p, normal };
}

export class Player {
  constructor(boxes, cfg = {}) {
    this.boxes = boxes;
    this.cfg = { ...CFG, ...cfg };
    this.origin = [0, 0, 0];
    this.yaw = 0;
    this.velocity = [0, 0, 0];
    this.hands = [0, 1].map(() => ({ pos: null, touching: false, normal: [0, 1, 0] }));
    this.history = [];
    this.wasTouching = false;
    this.grounded = false;
  }

  world(local) { return add(this.origin, rotY(local, this.yaw)); }

  // Turn the player around their own head, not the play-space centre.
  turn(angle, headLocal) {
    const before = this.world(headLocal);
    this.yaw += angle;
    this.origin = add(this.origin, sub(before, this.world(headLocal)));
    for (const h of this.hands) { h.pos = null; h.touching = false; }
  }

  target(head, local) {
    const h = this.world(head);
    return add(h, clampLen(sub(this.world(local), h), this.cfg.maxArm));
  }

  moveBody(head, delta) {
    const c = this.cfg, r = c.bodyRadius;
    const parts = Math.max(1, Math.ceil(len(delta) / (r * 0.5)));
    for (let s = 0; s < parts; s++) {
      this.origin = add(this.origin, mul(delta, 1 / parts));
      for (const drop of [0, c.bodyDrop]) {
        for (const box of this.boxes) {
          const p = sub(this.world(head), [0, drop, 0]), before = p.slice();
          const n = pushOut(p, r, box);
          if (!n) continue;
          this.origin = add(this.origin, sub(p, before));
          const into = dot(this.velocity, n);
          if (into < 0) this.velocity = sub(this.velocity, mul(n, into));
          if (n[1] > 0.7) this.grounded = true;
        }
      }
    }
  }

  contact(hand, head, local, dt) {
    const c = this.cfg;
    if (!local) { hand.pos = null; hand.touching = false; return; }
    const target = this.target(head, local);
    if (!hand.pos) hand.pos = this.world(head);
    if (hand.touching) {
      const off = sub(target, hand.pos);
      if (dot(off, hand.normal) > c.lift || len(off) > c.breakDist) hand.touching = false;
      else {
        // Gravity along the surface: none on floors, full on walls.
        const n = hand.normal, g = [n[0] * n[1], n[1] * n[1] - 1, n[2] * n[1]];
        hand.pos = sweep(hand.pos, add(hand.pos, mul(g, c.slide * dt)), c.handRadius, this.boxes).p;
        return;
      }
    }
    this.follow(hand, target);
  }

  follow(hand, target) {
    const { p, normal } = sweep(hand.pos, target, this.cfg.handRadius, this.boxes, true);
    hand.pos = p;
    if (normal) { hand.touching = true; hand.normal = normal; }
  }

  // head, left, right are positions relative to the tracking origin (null if untracked).
  step(dt, head, left, right) {
    const c = this.cfg, locals = [left, right];
    dt = Math.min(dt, 0.05);
    if (!head || !(dt > 0)) return;
    const start = this.origin.slice();
    this.hands.forEach((h, i) => this.contact(h, head, locals[i], dt));

    let pull = [0, 0, 0], count = 0;
    this.hands.forEach((h, i) => {
      if (h.touching) { pull = add(pull, sub(h.pos, this.target(head, locals[i]))); count++; }
    });

    if (count) {
      this.velocity = [0, 0, 0];
      this.moveBody(head, mul(pull, 1 / count));
      this.history.push(mul(sub(this.origin, start), 1 / dt));
      if (this.history.length > 6) this.history.shift();
    } else {
      if (this.wasTouching && this.history.length) {
        const avg = mul(this.history.reduce(add, [0, 0, 0]), 1 / this.history.length);
        if (len(avg) > c.minLaunch) this.velocity = clampLen(mul(avg, c.launch), c.maxSpeed);
        this.history = [];
      }
      this.velocity[1] += c.gravity * dt;
      if (this.grounded) {
        const k = Math.max(0, 1 - 8 * dt);
        this.velocity[0] *= k; this.velocity[2] *= k;
      }
      this.velocity = clampLen(this.velocity, c.maxSpeed * 1.5);
      this.grounded = false;
      this.moveBody(head, mul(this.velocity, dt));
    }
    this.wasTouching = count > 0;
    this.hands.forEach((h, i) => {
      if (locals[i] && !h.touching) this.follow(h, this.target(head, locals[i]));
    });
  }
}
