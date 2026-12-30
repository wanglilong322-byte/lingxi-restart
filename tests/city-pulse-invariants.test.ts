import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import * as THREE from "../ui/public/vendor/lib/three.module.js";
import { bund, pearl, pins, shanghai } from "../ui/public/core/city-anchors.js";

const PROJECT_ROOT = "F:\\新灵犀-新起跑";
const CORE_DIR = path.join(PROJECT_ROOT, "ui", "public", "core");
const SCULPTURE_DIR = path.join(PROJECT_ROOT, "ui", "public", "sculpture");
const METRE = 1 / 56;

const directorSource = fs.readFileSync(path.join(CORE_DIR, "director.js"), "utf8");
const appSource = fs.readFileSync(path.join(CORE_DIR, "app.js"), "utf8");
const urbanUiSource = fs.readFileSync(path.join(CORE_DIR, "urban-ui.js"), "utf8");
const sculptureMainSource = fs.readFileSync(path.join(SCULPTURE_DIR, "main.js"), "utf8");
const pujiangData = JSON.parse(fs.readFileSync(path.join(CORE_DIR, "pujiang.json"), "utf8"));

const numFor = (q: { idle?: boolean; id?: number; reef?: number } | null | undefined, i = 0): number =>
  q?.idle ? -(q.id ?? 0) - 1 : ([1, 0, 2][q?.reef ?? i] ?? i);

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface MockLens {
  addEventListener(type: string, fn: (ev: any) => void, capture?: boolean): void;
  removeEventListener(type: string, fn: (ev: any) => void, capture?: boolean): void;
  dispatch(type: string, ev?: Record<string, any>, capture?: boolean): { defaultPrevented: boolean };
  listenerCount(type: string): number;
}

function createMockLens(): MockLens {
  const listeners = new Map<string, Array<{ fn: (ev: any) => void; capture: boolean }>>();
  return {
    addEventListener(type, fn, capture = false) {
      const list = listeners.get(type) ?? [];
      list.push({ fn, capture: Boolean(capture) });
      listeners.set(type, list);
    },
    removeEventListener(type, fn, capture = false) {
      const list = listeners.get(type);
      if (!list) return;
      const idx = list.findIndex((e) => e.fn === fn && e.capture === Boolean(capture));
      if (idx >= 0) list.splice(idx, 1);
    },
    dispatch(type, ev = {}, capture?: boolean) {
      let defaultPrevented = false;
      const eventObj = {
        ...ev,
        preventDefault() {
          defaultPrevented = true;
        },
      };
      for (const entry of listeners.get(type) ?? []) {
        if (capture === undefined || entry.capture === capture) {
          entry.fn(eventObj);
        }
      }
      return { defaultPrevented };
    },
    listenerCount(type) {
      return (listeners.get(type) ?? []).length;
    },
  };
}

class MockCameraControls {
  static ACTION = { NONE: 0, ROTATE: 1, TRUCK: 2, DOLLY: 8 };
  static lastInstance: MockCameraControls | null = null;

  cam: any;
  mouseButtons = { left: 0, right: 0, middle: 0, wheel: 0 };
  enabled = true;
  azimuthRotateSpeed = 0;
  polarRotateSpeed = 0;
  dollySpeed = 0;
  smoothTime = 0;
  draggingSmoothTime = 0;
  minPolarAngle = 0;
  maxPolarAngle = Math.PI;
  minDistance = 0;
  maxDistance = Infinity;
  boundEl: any = null;
  target = new THREE.Vector3();
  listeners = new Map<string, Array<() => void>>();

  constructor(cam: any) {
    this.cam = cam;
    MockCameraControls.lastInstance = this;
  }

  static install() {}

  addEventListener(type: string, fn: () => void) {
    const list = this.listeners.get(type) ?? [];
    list.push(fn);
    this.listeners.set(type, list);
  }

  emit(type: string) {
    for (const fn of this.listeners.get(type) ?? []) fn();
  }

  connect(el: any) {
    this.boundEl = el;
  }

  disconnect() {
    this.boundEl = null;
  }

  setLookAt(ex: number, ey: number, ez: number, tx: number, ty: number, tz: number, _smooth = false) {
    this.cam.position.set(ex, ey, ez);
    this.target.set(tx, ty, tz);
    this.cam.lookAt(this.target);
  }

  getTarget(out: any) {
    return out.copy(this.target);
  }

  update(_dt: number) {}

  dispose() {
    this.boundEl = null;
  }
}

function loadDirectorApi(lens: MockLens | null) {
  const stripped = directorSource
    .replace(/^import .+?;\s*$/gm, "")
    .replace(/^export /gm, "");
  const mockDoc = {
    querySelector: (sel: string) => (sel === ".cityLens" ? lens : null),
  };
  const fn = new Function(
    "T",
    "CameraControls",
    "metre",
    "numFor",
    "document",
    `${stripped}\nreturn { HOME, LANDS, DIVE_TIME, REJOIN_TIME, TOUR_IN, TOUR_LAND, TOUR, TOUR_LENGTH, shot, divePose, tourPose, linkPose, cameraRig };`,
  );
  return fn(THREE, MockCameraControls, METRE, numFor, mockDoc);
}

function makeMockWorld(aspect = 1.6) {
  const cam = new THREE.PerspectiveCamera(40, aspect, 0.085, 175);
  let rotateZCalls = 0;
  const origRotateZ = cam.rotateZ.bind(cam);
  cam.rotateZ = (angle: number) => {
    rotateZCalls++;
    return origRotateZ(angle);
  };
  const U = {
    phase: { value: 0 },
    dive: { value: 0 },
    bank: { value: 0 },
    hero: { value: 0 },
    flare: { value: 0 },
  };
  return {
    cam,
    U,
    getRotateZCalls: () => rotateZCalls,
    resetRotateZCalls: () => {
      rotateZCalls = 0;
    },
  };
}

function makeBaseState(overrides: Record<string, any> = {}) {
  return {
    life: false,
    page: "",
    menu: "",
    composing: false,
    branch: -1,
    queue: [] as any[],
    ...overrides,
  };
}

const ALL_SLOTS = [
  { id: -1, idle: true },
  { id: -2, idle: true },
  { id: -3, idle: true },
];

describe("City-pulse & 4-skin UI bugfix property invariants", () => {
  it("P1: HOME keeps 0.6.0 oblique Huangpu panorama, dive eligibility, full pin visibility, and continuous cruise", () => {
    const api = loadDirectorApi(createMockLens());
    const { HOME, LANDS, TOUR, TOUR_LAND, TOUR_LENGTH, shot, tourPose } = api;

    const dx = HOME[3] - HOME[0];
    const dy = HOME[1] - HOME[4];
    const dz = HOME[5] - HOME[2];
    const horiz = Math.hypot(dx, dz);
    const pitchDeg = (Math.atan2(dy, horiz) * 180) / Math.PI;
    assert.ok(pitchDeg >= 15 && pitchDeg <= 40, `Expected oblique pitch 15..40 deg, got ${pitchDeg.toFixed(2)}`);

    for (let id = 0; id < 3; id++) {
      assert.ok(
        HOME[1] > LANDS[id][1] + 325,
        `HOME height ${HOME[1]} must exceed LANDS[${id}][1] + 325 (${LANDS[id][1] + 325}) for divePose`,
      );
    }

    for (let i = 0; i < 20; i++) {
      const aspect = 1.25 + (i / 19) * (2.2 - 1.25);
      const cam = new THREE.PerspectiveCamera(HOME[6], aspect, 0.085, 175);
      cam.position.set(HOME[0] * METRE, HOME[1] * METRE, HOME[2] * METRE);
      cam.lookAt(HOME[3] * METRE, HOME[4] * METRE, HOME[5] * METRE);
      cam.updateMatrixWorld();
      cam.updateProjectionMatrix();

      for (let pIdx = 0; pIdx < 3; pIdx++) {
        const p = new THREE.Vector3(pins[pIdx][0] * METRE, pins[pIdx][1] * METRE, pins[pIdx][2] * METRE).project(cam);
        assert.ok(
          Math.abs(p.x) <= 0.95 && Math.abs(p.y) <= 0.95 && p.z >= -1 && p.z <= 1,
          `Pin ${pIdx} out of bounds at aspect=${aspect.toFixed(2)}: (${p.x.toFixed(3)}, ${p.y.toFixed(3)}, ${p.z.toFixed(3)})`,
        );
      }
    }

    const start = tourPose(0);
    const end = tourPose(TOUR_LENGTH);
    for (let k = 0; k < 8; k++) {
      assert.ok(Math.abs(start[k] - HOME[k]) < 1e-4, `tourPose(0)[${k}] drifted from HOME`);
      assert.ok(Math.abs(end[k] - HOME[k]) < 1e-4, `tourPose(end)[${k}] drifted from HOME`);
    }
    for (let i = 0; i <= 200; i++) {
      const pose = tourPose((i / 200) * TOUR_LENGTH);
      assert.equal(pose.length, 8);
      for (const v of pose) assert.ok(Number.isFinite(v), `Non-finite tourPose value at sample ${i}`);
    }
    const atLand = tourPose(TOUR_LAND);
    const atShot = shot(TOUR, TOUR_LAND);
    for (let k = 0; k < 8; k++) {
      assert.ok(Math.abs(atLand[k] - atShot[k]) < 1e-3, `Cruise discontinuity at TOUR_LAND axis ${k}`);
    }
  });

  it("P2: city-pulse always exposes 3 distinct landmarks on page 0 and resolves idle slots cleanly", () => {
    assert.match(appSource, /import\s*\{numFor\}\s*from\s*'\.\/district\.js'/);
    assert.match(appSource, /s\.skin===2&&s\.group===0&&s\.queue\.length>0&&page\.length<3/);
    assert.match(appSource, /slots\.find\(v=>v\.id===s\.selected\)/);
    assert.match(appSource, /const slotHit=s\.skin===2&&idx<0\?slots\.find\(a=>a\.id===id\):null/);

    assert.match(urbanUiSource, /浦江全景/);
    assert.match(urbanUiSource, /if\(q\)return credit\+empty\+focused;/);
    assert.match(urbanUiSource, /entry\.idle\?names\[point\]:entry\.name/);
    assert.match(urbanUiSource, /restoreWrap/);

    const rng = mulberry32(20261230);
    const padPage0 = (queue: Array<{ id: number; reef?: number }>) => {
      const page = queue.slice(0, 3);
      if (queue.length > 0 && page.length < 3) {
        const used = new Set(page.map((entry, i) => numFor(entry, i)));
        const pad = ALL_SLOTS.filter((_, i) => !used.has(i));
        return page.concat(pad).slice(0, 3);
      }
      return queue.length ? page : ALL_SLOTS.slice();
    };

    for (let trial = 0; trial < 60; trial++) {
      const len = Math.floor(rng() * 13);
      // Mirror app.js addTask(): top 3 projects occupy distinct reef slots.
      const perm = [0, 1, 2].sort(() => rng() - 0.5);
      const queue = Array.from({ length: len }, (_, i) => ({
        id: i + 1,
        reef: i < 3 ? perm[i] : Math.floor(rng() * 3),
      }));
      const list = padPage0(queue);
      assert.equal(list.length, 3, `Trial ${trial} (len=${len}) must always show 3 landmarks`);
      if (len < 3) {
        const sites = new Set(list.map((entry, i) => numFor(entry, i)));
        assert.deepEqual([...sites].sort(), [0, 1, 2], `Trial ${trial} (len=${len}) missing landmark slots`);
      }
    }
  });

  it("P3: 1-click skin switching enters place=work directly across core and sculpture shells", () => {
    const coreSkinMatch = appSource.match(/case 'skin':\{[\s\S]*?\n \}/);
    assert.ok(coreSkinMatch, "Missing case 'skin' block in core/app.js");
    const coreSkin = coreSkinMatch[0];
    assert.match(coreSkin, /\/\?theme=sound-sculpture&place=work/);
    assert.doesNotMatch(coreSkin, /place='\+encodeURIComponent\(s\.place\)/);
    assert.match(coreSkin, /place=work/);
    assert.match(coreSkin, /if\(s\.place!=='work'\)go\('work',true\)/);

    const sculptSkinMatch = sculptureMainSource.match(/case 'switch-theme':\{[\s\S]*?\n \}/);
    assert.ok(sculptSkinMatch, "Missing case 'switch-theme' block in sculpture/main.js");
    const sculptSkin = sculptSkinMatch[0];
    assert.match(sculptSkin, /if\(idx===3\)\{[\s\S]*?to\('work'\)/);
    assert.match(sculptSkin, /&place=work/);
    assert.doesNotMatch(sculptSkin, /place='\+encodeURIComponent\(s\.mode\)/);
  });

  it("P4: close side-angle landmark poses are unobstructed on real pujiang.json and fully framed", () => {
    const { LANDS } = loadDirectorApi(createMockLens());
    const maxDist = [620, 750, 260];
    const roofHeights = [468, 632, bund.roof];
    const anchorCoords = [
      [pearl.x, pearl.observation, pearl.z],
      [shanghai.x, (shanghai.roof + shanghai.crown) / 2, shanghai.z],
      [bund.x, bund.roof / 2, bund.z],
    ];

    for (let id = 0; id < 3; id++) {
      const [ex, ey, ez, ax, ay, az, fov] = LANDS[id];
      const dx = ax - ex;
      const dy = ay - ey;
      const dz = az - ez;
      const dist = Math.hypot(dx, dy, dz);
      assert.ok(dist < maxDist[id], `LAND ${id} distance ${dist.toFixed(1)}m exceeds ${maxDist[id]}m`);

      const hits: Array<{ cx: number; cz: number; h: number; py: number; d: number }> = [];
      for (const b of pujiangData.b) {
        const h = b[0];
        if (h < 40) continue;
        let cx = 0;
        let cz = 0;
        const n = (b.length - 1) / 2;
        for (let i = 1; i < b.length; i += 2) {
          cx += b[i];
          cz += b[i + 1];
        }
        cx /= n;
        cz /= n;
        // Skip the landmark's own footprint block.
        if (Math.hypot(cx - ax, cz - az) < 90) continue;
        const t = ((cx - ex) * dx + (cz - ez) * dz) / (dx * dx + dz * dz);
        if (t > 0.02 && t < 0.92) {
          const px = ex + t * dx;
          const pz = ez + t * dz;
          const py = ey + t * dy;
          const d = Math.hypot(cx - px, cz - pz);
          // For tall towers (0, 1) require generous 55m vertical clearance; for low Bund clock (2) require no building above ray.
          const clearance = id === 2 ? 0 : 55;
          if (d < 90 && h > py - clearance) hits.push({ cx, cz, h, py, d });
        }
      }
      assert.equal(hits.length, 0, `LAND ${id} line-of-sight blocked by ${JSON.stringify(hits.slice(0, 3))}`);

      for (let i = 0; i < 20; i++) {
        const aspect = 1.33 + (i / 19) * (1.8 - 1.33);
        const cam = new THREE.PerspectiveCamera(fov, aspect, 0.085, 175);
        cam.position.set(ex * METRE, ey * METRE, ez * METRE);
        cam.lookAt(ax * METRE, ay * METRE, az * METRE);
        cam.updateMatrixWorld();
        cam.updateProjectionMatrix();

        const pinNdc = new THREE.Vector3(
          anchorCoords[id][0] * METRE,
          anchorCoords[id][1] * METRE,
          anchorCoords[id][2] * METRE,
        ).project(cam);
        assert.ok(Math.abs(pinNdc.x) < 0.05, `LAND ${id} pin not centered horizontally: ndc.x=${pinNdc.x.toFixed(3)}`);

        const topNdc = new THREE.Vector3(
          anchorCoords[id][0] * METRE,
          roofHeights[id] * METRE,
          anchorCoords[id][2] * METRE,
        ).project(cam);
        const topPct = (1 - topNdc.y) * 50;
        assert.ok(
          topPct >= 1 && topPct <= 35,
          `LAND ${id} roof topPct=${topPct.toFixed(1)}% out of [1, 35]% at aspect=${aspect.toFixed(2)}`,
        );

        if (id === 1) {
          const opNdc = new THREE.Vector3(
            pearl.x * METRE,
            pearl.observation * METRE,
            pearl.z * METRE,
          ).project(cam);
          assert.ok(
            Math.abs(opNdc.x) > 1.0,
            `Oriental Pearl should be outside Shanghai Tower close-up at aspect=${aspect.toFixed(2)}, got ndc.x=${opNdc.x.toFixed(3)}`,
          );
        }
      }
    }
  });

  it("P5: left-rotate / wheel-zoom / zero right-pan / right-click blank step-back across all 4 skins", () => {
    const lens = createMockLens();
    const api = loadDirectorApi(lens);
    const w = makeMockWorld(1.6);
    const rig = api.cameraRig(w);
    const ctrl = MockCameraControls.lastInstance!;

    assert.equal(ctrl.mouseButtons.left, MockCameraControls.ACTION.ROTATE);
    assert.equal(ctrl.mouseButtons.wheel, MockCameraControls.ACTION.DOLLY);
    assert.equal(ctrl.mouseButtons.right, MockCameraControls.ACTION.NONE);
    assert.equal(ctrl.mouseButtons.middle, MockCameraControls.ACTION.NONE);

    // Overview enabled
    rig.tick({ list: ALL_SLOTS, index: -1, s: makeBaseState(), time: 0, dt: 0.016, still: false });
    assert.equal(ctrl.enabled, true);

    // contextmenu on .cityLens suppressed
    const cm = lens.dispatch("contextmenu");
    assert.equal(cm.defaultPrevented, true);

    // Close-up enabled when branch < 0 (after settling, still=false), disabled when branch >= 0 / page / menu
    rig.tick({ list: ALL_SLOTS, index: 2, s: makeBaseState(), time: 0, dt: 0.016, still: true });
    rig.tick({ list: ALL_SLOTS, index: 2, s: makeBaseState(), time: 0.016, dt: 0.016, still: false });
    assert.equal(ctrl.enabled, true);
    const bundDist = Math.hypot(
      api.LANDS[2][0] - api.LANDS[2][3],
      api.LANDS[2][1] - api.LANDS[2][4],
      api.LANDS[2][2] - api.LANDS[2][5],
    ) * METRE;
    // Trigger manualOrbit branch to verify minDistance clamp
    lens.dispatch("pointerdown", { button: 0 }, true);
    ctrl.emit("controlstart");
    rig.tick({ list: ALL_SLOTS, index: 2, s: makeBaseState(), time: 0.02, dt: 0.016, still: false });
    assert.ok(ctrl.minDistance < bundDist, `Close-up minDistance ${ctrl.minDistance} must be < Bund dist ${bundDist.toFixed(2)}`);

    rig.tick({ list: ALL_SLOTS, index: 2, s: makeBaseState({ branch: 0 }), time: 0.04, dt: 0.016, still: false });
    assert.equal(ctrl.enabled, false);
    rig.tick({ list: ALL_SLOTS, index: 2, s: makeBaseState({ page: "progress" }), time: 0.06, dt: 0.016, still: false });
    assert.equal(ctrl.enabled, false);
    rig.tick({ list: ALL_SLOTS, index: 2, s: makeBaseState({ menu: "mode" }), time: 0.08, dt: 0.016, still: false });
    assert.equal(ctrl.enabled, false);

    // Source invariants for all 4 skins
    assert.doesNotMatch(appSource, /map\.pan\(/);
    assert.doesNotMatch(appSource, /mode==='pan'/);
    assert.match(appSource, /function isBlankRightClickTarget/);
    assert.match(appSource, /closeLayer\(\)/);
    assert.match(urbanUiSource, /左键拖动旋转 · 滚轮缩放 · 右键空白返回/);

    assert.match(sculptureMainSource, /if\(e\.button!==0\)return;/);
    assert.match(sculptureMainSource, /function isBlankRightTarget/);
    assert.match(sculptureMainSource, /back\(\)/);

    rig.dispose();
  });

  it("P6: right/middle-click drags never flip manualOrbit; left-drag and wheel do; reset clears it", () => {
    const lens = createMockLens();
    const api = loadDirectorApi(lens);
    const w = makeMockWorld(1.6);
    const rig = api.cameraRig(w);
    const ctrl = MockCameraControls.lastInstance!;
    const rng = mulberry32(99117);

    rig.tick({ list: ALL_SLOTS, index: -1, s: makeBaseState(), time: 0, dt: 0.016, still: false });
    assert.equal(rig.state().manualOrbit, false);

    for (let trial = 0; trial < 50; trial++) {
      const idx = trial % 2 === 0 ? -1 : Math.floor(rng() * 3);
      rig.tick({ list: ALL_SLOTS, index: idx, s: makeBaseState(), time: trial, dt: 0.016, still: true });

      const nonLeftBtn = trial % 2 === 0 ? 2 : 1;
      lens.dispatch("pointerdown", { button: nonLeftBtn }, true);
      ctrl.emit("controlstart");
      ctrl.emit("control");
      ctrl.emit("controlend");
      assert.equal(
        rig.state().manualOrbit,
        false,
        `Trial ${trial} button=${nonLeftBtn} erroneously triggered manualOrbit`,
      );

      if (trial % 2 === 0) {
        lens.dispatch("pointerdown", { button: 0 }, true);
        ctrl.emit("controlstart");
        assert.equal(rig.state().manualOrbit, true, `Trial ${trial} left-drag should trigger manualOrbit`);
      } else {
        lens.dispatch("wheel", {}, true);
        ctrl.emit("control");
        assert.equal(rig.state().manualOrbit, true, `Trial ${trial} wheel should trigger manualOrbit`);
      }

      rig.move("reset");
      for (let step = 0; step < 80; step++) {
        rig.tick({ list: ALL_SLOTS, index: idx, s: makeBaseState(), time: trial + step * 0.02, dt: 0.02, still: false });
      }
      assert.equal(rig.state().manualOrbit, false, `Trial ${trial} reset did not clear manualOrbit`);
    }

    rig.dispose();
  });

  it("P7: zero horizon Z-roll, zero aimY overshoot, and monotonic FOV across all dive/hop/portal transitions", () => {
    const lens = createMockLens();
    const api = loadDirectorApi(lens);
    const { HOME, LANDS, divePose, linkPose } = api;
    const rng = mulberry32(424242);

    // Property checks on divePose over 30 random level start poses × 3 landmarks × 101 samples
    for (let id = 0; id < 3; id++) {
      const b = LANDS[id];
      for (let p = 0; p < 30; p++) {
        const a = p === 0
          ? HOME.slice()
          : [
              -2600 + rng() * 3200,
              400 + rng() * 1400,
              -2000 + rng() * 3200,
              -800 + rng() * 1200,
              50 + rng() * 300,
              -800 + rng() * 1200,
              34 + rng() * 18,
              0,
            ];
        const minAimY = Math.min(a[4], b[4]) - 1e-6;
        const maxAimY = Math.max(a[4], b[4]) + 1e-6;
        const dirFov = Math.sign(b[6] - a[6]);
        let prevFov = a[6];

        for (let i = 0; i <= 100; i++) {
          const pose = divePose(i / 100, id, a, b);
          assert.equal(pose[7], 0, `divePose roll != 0 for id=${id} p=${p} t=${i / 100}`);
          assert.ok(pose[4] >= minAimY && pose[4] <= maxAimY, `aimY overshoot: ${pose[4]} outside [${minAimY}, ${maxAimY}]`);
          if (dirFov >= 0) assert.ok(pose[6] >= prevFov - 1e-9, `FOV non-monotonic up at t=${i / 100}`);
          else assert.ok(pose[6] <= prevFov + 1e-9, `FOV non-monotonic down at t=${i / 100}`);
          prevFov = pose[6];
        }
      }
    }

    // All 6 ordered landmark hops
    for (let a = 0; a < 3; a++) {
      for (let b = 0; b < 3; b++) {
        if (a === b) continue;
        for (let i = 0; i <= 100; i++) {
          const pose = linkPose(LANDS[a], LANDS[b], i / 100);
          assert.equal(pose[7], 0, `linkPose roll != 0 for ${a}->${b} t=${i / 100}`);
        }
      }
    }

    // Drive full cameraRig lifecycle: arrive -> dive -> hop -> reset -> dock
    const w = makeMockWorld(1.6);
    const rig = api.cameraRig(w);
    const assertLevel = (stat: any, label: string) => {
      assert.equal(stat.angle, 0, `${label}: stat.angle=${stat.angle}`);
      assert.equal(w.U.bank.value, 0, `${label}: U.bank.value=${w.U.bank.value}`);
      assert.equal(w.U.flare.value, 0, `${label}: U.flare.value=${w.U.flare.value}`);
      assert.equal(w.getRotateZCalls(), 0, `${label}: rotateZ called`);
    };

    rig.move("arrive");
    for (let i = 0; i < 40; i++) {
      assertLevel(rig.tick({ list: ALL_SLOTS, index: -1, s: makeBaseState(), time: i * 0.02, dt: 0.02 }), "arrive");
    }
    for (let id = 0; id < 3; id++) {
      for (let i = 0; i < 110; i++) {
        assertLevel(rig.tick({ list: ALL_SLOTS, index: id, s: makeBaseState(), time: i * 0.02, dt: 0.02 }), `dive-${id}`);
      }
      const next = (id + 1) % 3;
      for (let i = 0; i < 110; i++) {
        assertLevel(rig.tick({ list: ALL_SLOTS, index: next, s: makeBaseState(), time: i * 0.02, dt: 0.02 }), `hop-${id}->${next}`);
      }
      for (let i = 0; i < 95; i++) {
        assertLevel(rig.tick({ list: ALL_SLOTS, index: -1, s: makeBaseState(), time: i * 0.02, dt: 0.02 }), `reset-${id}`);
      }
    }
    rig.move("dock");
    for (let i = 0; i < 30; i++) {
      assertLevel(rig.tick({ list: ALL_SLOTS, index: -1, s: makeBaseState(), time: i * 0.02, dt: 0.02 }), "dock");
    }

    rig.dispose();
  });

  it("P8: post-settle & post-orbit pull-out uses reset without snap, while mid-dive cancel retraces smoothly", () => {
    const lens = createMockLens();
    const api = loadDirectorApi(lens);
    const { HOME, LANDS } = api;
    const rng = mulberry32(778899);
    const w = makeMockWorld(1.6);
    const rig = api.cameraRig(w);
    const ctrl = MockCameraControls.lastInstance!;

    for (let id = 0; id < 3; id++) {
      for (let trial = 0; trial < 10; trial++) {
        // Settle at landmark
        rig.tick({ list: ALL_SLOTS, index: id, s: makeBaseState(), time: 0, dt: 0.016, still: true });

        // Simulate user orbiting around the landmark close-up
        const az = rng() * Math.PI * 2;
        const r = (LANDS[id][0] - LANDS[id][3]) ** 2 + (LANDS[id][2] - LANDS[id][5]) ** 2;
        const dist = Math.sqrt(r) * (0.85 + rng() * 0.3);
        const tx = LANDS[id][3] * METRE;
        const ty = LANDS[id][4] * METRE;
        const tz = LANDS[id][5] * METRE;
        const ex = tx + Math.cos(az) * dist * METRE;
        const ey = ty + (rng() * 0.6 - 0.1) * dist * METRE;
        const ez = tz + Math.sin(az) * dist * METRE;

        lens.dispatch("pointerdown", { button: 0 }, true);
        ctrl.emit("controlstart");
        ctrl.setLookAt(ex, ey, ez, tx, ty, tz);
        ctrl.emit("control");
        const orbitedStat = rig.tick({ list: ALL_SLOTS, index: id, s: makeBaseState(), time: 0.1, dt: 0.016, still: false });
        const beforeEye = new THREE.Vector3(...orbitedStat.camera);

        // Return to overview: must use mode='reset' (NOT 'up'), zero roll, zero snap
        const firstBack = rig.tick({ list: ALL_SLOTS, index: -1, s: makeBaseState(), time: 0.12, dt: 0.02, still: false });
        const afterEye = new THREE.Vector3(...firstBack.camera);
        assert.equal(firstBack.mode, "reset", `Post-orbit pull-out for LAND ${id} must use mode='reset'`);
        assert.equal(firstBack.angle, 0);
        assert.ok(
          beforeEye.distanceTo(afterEye) < 1.5,
          `Post-orbit pull-out snapped by ${beforeEye.distanceTo(afterEye).toFixed(3)} units`,
        );

        let lastStat = firstBack;
        for (let step = 0; step < 80; step++) {
          lastStat = rig.tick({ list: ALL_SLOTS, index: -1, s: makeBaseState(), time: 0.14 + step * 0.02, dt: 0.02, still: false });
          assert.equal(lastStat.angle, 0);
        }
        assert.ok(Math.abs(lastStat.camera[0] - HOME[0] * METRE) < 1e-2);
        assert.ok(Math.abs(lastStat.camera[1] - HOME[1] * METRE) < 1e-2);
        assert.ok(Math.abs(lastStat.camera[2] - HOME[2] * METRE) < 1e-2);
      }
    }

    // Mid-dive cancel retraces via mode='up' continuously with zero roll
    rig.tick({ list: ALL_SLOTS, index: -1, s: makeBaseState(), time: 0, dt: 0.016, still: true });
    let midDive = null;
    for (let i = 0; i < 42; i++) {
      midDive = rig.tick({ list: ALL_SLOTS, index: 1, s: makeBaseState(), time: i * 0.02, dt: 0.02, still: false });
    }
    assert.equal(midDive.mode, "dive");
    assert.ok(midDive.flight > 0.2 && midDive.flight < 0.8);
    const midEye = new THREE.Vector3(...midDive.camera);

    const cancelStat = rig.tick({ list: ALL_SLOTS, index: -1, s: makeBaseState(), time: 1.0, dt: 0.001, still: false });
    assert.equal(cancelStat.mode, "up");
    assert.equal(cancelStat.angle, 0);
    assert.ok(
      midEye.distanceTo(new THREE.Vector3(...cancelStat.camera)) < 0.5,
      `Mid-dive cancel jumped by ${midEye.distanceTo(new THREE.Vector3(...cancelStat.camera)).toFixed(3)} units`,
    );

    rig.dispose();
  });
});
