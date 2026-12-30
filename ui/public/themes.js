// 灵犀 · 数字生命 — 四套主题定义与轻量 2D Canvas 程序化动景（零外部依赖）
export const THEME_IDS = [
  "deep-echo",
  "floating-garden",
  "city-pulse",
  "sound-sculpture",
];

export const THEMES = {
  "deep-echo": {
    id: "deep-echo",
    name: "深海回响",
    subtitle: "银河与星云",
    badge: "v0.4 · 深海星河",
    logo: "/logos/deep-echo.png",
    logoShape: "wide",
    greeting: "我在，随时可以交代。",
    vars: {
      "--bg": "#020510",
      "--bg-rgb": "2,5,16",
      "--fog": "#07254e",
      "--fog-rgb": "7,37,78",
      "--deep": "#0949ae",
      "--deep-rgb": "9,73,174",
      "--beam": "#24deef",
      "--beam-rgb": "36,222,239",
      "--lit": "#d7ffff",
      "--hot": "#ffb364",
      "--accent": "#98ebff",
      "--accent-rgb": "152,235,255",
      "--fg": "236,247,255",
      "--glass": "6,14,28",
    },
  },
  "floating-garden": {
    id: "floating-garden",
    name: "浮游之庭",
    subtitle: "潮水中的月光",
    badge: "海湾浮光",
    logo: "/logos/floating-garden.png",
    logoShape: "wide",
    greeting: "潮水很静，交给我处理。",
    vars: {
      "--bg": "#020916",
      "--bg-rgb": "2,9,22",
      "--fog": "#062034",
      "--fog-rgb": "6,32,52",
      "--deep": "#0d7291",
      "--deep-rgb": "13,114,145",
      "--beam": "#59d9e4",
      "--beam-rgb": "89,217,228",
      "--lit": "#ddfffc",
      "--hot": "#ffb09b",
      "--accent": "#9fedeb",
      "--accent-rgb": "159,237,235",
      "--fg": "234,250,252",
      "--glass": "4,24,42",
    },
  },
  "city-pulse": {
    id: "city-pulse",
    name: "城市脉络",
    subtitle: "沿街而行的光 · 俯冲版",
    badge: "0.6.5 · 俯冲",
    logo: "/logos/city-pulse.png",
    logoShape: "tall",
    greeting: "城市信号在线，一句话直达。",
    vars: {
      "--bg": "#050910",
      "--bg-rgb": "5,9,16",
      "--fog": "#192a41",
      "--fog-rgb": "25,42,65",
      "--deep": "#33516e",
      "--deep-rgb": "51,81,110",
      "--beam": "#bbcde4",
      "--beam-rgb": "187,205,228",
      "--lit": "#fff1de",
      "--hot": "#ff602b",
      "--accent": "#ffc193",
      "--accent-rgb": "255,193,147",
      "--fg": "221,232,245",
      "--copper": "#ffb477",
      "--ice": "#e2ebf3",
      "--glass": "10,16,27",
    },
  },
  "sound-sculpture": {
    id: "sound-sculpture",
    name: "声音雕塑",
    subtitle: "声波与花蕾 · 回响版",
    badge: "0.7.6 · 回响",
    logo: "/logos/sound-sculpture.png",
    logoShape: "wide",
    greeting: "声场已就绪，随时开口或打断。",
    vars: {
      "--bg": "#070a16",
      "--bg-rgb": "7,10,22",
      "--fog": "#141933",
      "--fog-rgb": "20,25,51",
      "--deep": "#2b3452",
      "--deep-rgb": "43,52,82",
      "--beam": "#7be7ff",
      "--beam-rgb": "123,231,255",
      "--lit": "#eeefff",
      "--hot": "#f0bfe4",
      "--accent": "#acf0ff",
      "--accent-rgb": "172,240,255",
      "--fg": "230,234,247",
      "--orchid": "#c084fc",
      "--glass": "14,17,40",
    },
  },
};

export function applyTheme(id) {
  const safeId = THEME_IDS.includes(id) ? id : "deep-echo";
  const theme = THEMES[safeId];
  const root = document.documentElement;
  root.dataset.theme = safeId;
  for (const [k, v] of Object.entries(theme.vars)) {
    root.style.setProperty(k, v);
  }
  const favicon = document.getElementById("favicon");
  if (favicon) {
    favicon.setAttribute("href", theme.logo);
  }
  return theme;
}

// Deterministic pseudo-random helper so starfields & dust stay stable across frames.
function hash(n) {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453123;
  return s - Math.floor(s);
}

// 1. 深海回响：午夜深空多臂螺旋星河 + 暖金星核 + 神经连线星尘
function drawDeepEcho(ctx, w, h, t, energy) {
  const bg = ctx.createRadialGradient(w * 0.5, h * 0.56, 0, w * 0.5, h * 0.5, Math.max(w, h) * 0.78);
  bg.addColorStop(0, "#0b244e");
  bg.addColorStop(0.45, "#04112c");
  bg.addColorStop(1, "#020510");
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);

  const cx = w * 0.5;
  const cy = h * 0.62;
  const maxR = Math.min(w * 0.58, h * 0.78);
  const spin = t * 0.045;

  // Warm golden galactic core
  const core = ctx.createRadialGradient(cx, cy, 0, cx, cy, maxR * 0.42);
  core.addColorStop(0, `rgba(255, 198, 130, ${0.42 + energy * 0.14})`);
  core.addColorStop(0.28, "rgba(255, 158, 86, 0.16)");
  core.addColorStop(0.65, "rgba(36, 222, 239, 0.08)");
  core.addColorStop(1, "rgba(2, 5, 16, 0)");
  ctx.fillStyle = core;
  ctx.fillRect(0, 0, w, h);

  // Subtle spiral nebula arms
  const arms = 3;
  const stars = [];
  for (let i = 0; i < 150; i += 1) {
    const arm = i % arms;
    const u = Math.pow(hash(i + 1.3), 0.78);
    const r = u * maxR;
    const spread = (hash(i * 3.1) - 0.5) * (0.48 + u * 0.5);
    const angle = (arm * Math.PI * 2) / arms + u * 3.1 + spread + spin;
    const x = cx + Math.cos(angle) * r * 1.28;
    const y = cy + Math.sin(angle) * r * 0.58;
    const twinkle = 0.55 + 0.45 * Math.sin(t * 1.3 + i * 0.9);
    const alpha = (1 - u * 0.6) * (0.28 + 0.55 * twinkle);
    const size = 0.7 + hash(i * 7.7) * 1.9 + (u < 0.25 ? 0.8 : 0);
    const warm = u < 0.22 || i % 9 === 0;
    ctx.fillStyle = warm
      ? `rgba(255, 196, 128, ${alpha})`
      : `rgba(152, 235, 255, ${alpha})`;
    ctx.beginPath();
    ctx.arc(x, y, size, 0, Math.PI * 2);
    ctx.fill();
    if (i % 12 === 0 && u > 0.12 && u < 0.85) {
      stars.push([x, y]);
    }
  }

  // Neural constellation filaments
  ctx.strokeStyle = `rgba(36, 222, 239, ${0.14 + energy * 0.1})`;
  ctx.lineWidth = 0.8;
  for (let i = 0; i < stars.length; i += 1) {
    const [x1, y1] = stars[i];
    for (let j = i + 1; j < stars.length; j += 1) {
      const [x2, y2] = stars[j];
      const d = Math.hypot(x2 - x1, y2 - y1);
      if (d < Math.min(w, h) * 0.3) {
        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.lineTo(x2, y2);
        ctx.stroke();
      }
    }
  }
}

// 2. 浮游之庭：海湾透光焦散 + 多色半透明水母 + 轻柔微泡与礁影
function drawJellyfish(ctx, cx, cy, r, t, hueMain, hueCore, alpha) {
  ctx.save();
  ctx.translate(cx, cy + Math.sin(t * 0.9) * 8);
  ctx.rotate(Math.sin(t * 0.55) * 0.12);

  const pulse = 1 + Math.sin(t * 1.9) * 0.08;
  const rx = r * pulse;
  const ry = r * (0.72 / pulse);

  // Soft outer aura
  const aura = ctx.createRadialGradient(0, -ry * 0.15, 0, 0, 0, rx * 1.85);
  aura.addColorStop(0, `rgba(${hueMain}, ${0.26 * alpha})`);
  aura.addColorStop(1, `rgba(${hueMain}, 0)`);
  ctx.fillStyle = aura;
  ctx.beginPath();
  ctx.arc(0, 0, rx * 1.85, 0, Math.PI * 2);
  ctx.fill();

  // Flowing tentacles
  ctx.lineWidth = Math.max(0.8, r * 0.032);
  for (let k = -3; k <= 3; k += 1) {
    ctx.beginPath();
    const startX = k * rx * 0.21;
    ctx.moveTo(startX, ry * 0.15);
    const len = r * (1.8 + (Math.abs(k) % 2) * 0.65);
    for (let s = 1; s <= 12; s += 1) {
      const v = s / 12;
      const sway = Math.sin(v * 4.2 - t * 2.1 + k * 0.9) * r * (0.14 + v * 0.18);
      ctx.lineTo(startX + sway, ry * 0.15 + v * len);
    }
    ctx.strokeStyle = `rgba(${hueMain}, ${0.34 * alpha})`;
    ctx.stroke();
  }

  // Bell dome
  const dome = ctx.createRadialGradient(0, -ry * 0.35, ry * 0.08, 0, 0, rx);
  dome.addColorStop(0, `rgba(255, 255, 255, ${0.42 * alpha})`);
  dome.addColorStop(0.42, `rgba(${hueMain}, ${0.42 * alpha})`);
  dome.addColorStop(0.88, `rgba(${hueMain}, ${0.14 * alpha})`);
  dome.addColorStop(1, `rgba(${hueMain}, ${0.38 * alpha})`);
  ctx.fillStyle = dome;
  ctx.beginPath();
  ctx.moveTo(-rx, ry * 0.18);
  ctx.bezierCurveTo(-rx, -ry * 1.15, rx, -ry * 1.15, rx, ry * 0.18);
  ctx.quadraticCurveTo(0, ry * 0.48, -rx, ry * 0.18);
  ctx.closePath();
  ctx.fill();

  // Warm inner core
  const core = ctx.createRadialGradient(0, -ry * 0.18, 0, 0, -ry * 0.1, rx * 0.42);
  core.addColorStop(0, `rgba(${hueCore}, ${0.62 * alpha})`);
  core.addColorStop(1, `rgba(${hueCore}, 0)`);
  ctx.fillStyle = core;
  ctx.beginPath();
  ctx.arc(0, -ry * 0.12, rx * 0.42, 0, Math.PI * 2);
  ctx.fill();

  ctx.restore();
}

function drawFloatingGarden(ctx, w, h, t, energy) {
  const water = ctx.createLinearGradient(0, 0, 0, h);
  water.addColorStop(0, "#0b465c");
  water.addColorStop(0.35, "#06273f");
  water.addColorStop(1, "#020916");
  ctx.fillStyle = water;
  ctx.fillRect(0, 0, w, h);

  // Sunlit turquoise caustic shafts from top surface
  for (let i = 0; i < 6; i += 1) {
    const xBase = w * (0.1 + i * 0.16) + Math.sin(t * 0.25 + i * 1.4) * 26;
    const beamW = w * (0.06 + (i % 2) * 0.045);
    const grad = ctx.createLinearGradient(xBase, 0, xBase + beamW * 0.4, h * 0.85);
    grad.addColorStop(0, `rgba(159, 237, 235, ${0.14 + energy * 0.05})`);
    grad.addColorStop(0.55, "rgba(89, 217, 228, 0.045)");
    grad.addColorStop(1, "rgba(2, 9, 22, 0)");
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.moveTo(xBase - beamW * 0.5, 0);
    ctx.lineTo(xBase + beamW * 0.5, 0);
    ctx.lineTo(xBase + beamW * 1.4, h * 0.9);
    ctx.lineTo(xBase - beamW * 0.2, h * 0.9);
    ctx.closePath();
    ctx.fill();
  }

  // Pelagic jellyfish trio
  drawJellyfish(ctx, w * 0.2, h * 0.54, Math.min(w, h) * 0.075, t * 0.9 + 0.5, "187,250,254", "255,206,182", 0.92);
  drawJellyfish(ctx, w * 0.78, h * 0.48, Math.min(w, h) * 0.09, t * 0.78 + 2.1, "229,201,255", "255,176,155", 0.88);
  drawJellyfish(ctx, w * 0.52, h * 0.73, Math.min(w, h) * 0.055, t * 1.05 + 4.0, "255,204,219", "255,230,210", 0.78);

  // Rising micro-bubbles
  for (let i = 0; i < 42; i += 1) {
    const bx = hash(i * 5.7) * w + Math.sin(t * 0.6 + i) * 10;
    const speed = 10 + hash(i * 3.3) * 18;
    const by = h - ((t * speed + hash(i * 9.1) * h) % h);
    const br = 0.8 + hash(i * 1.9) * 2.1;
    ctx.fillStyle = `rgba(221, 255, 252, ${0.18 + 0.22 * hash(i * 4.4)})`;
    ctx.beginPath();
    ctx.arc(bx, by, br, 0, Math.PI * 2);
    ctx.fill();
  }

  // Soft distant coral silhouettes
  ctx.fillStyle = "rgba(3, 15, 28, 0.78)";
  ctx.beginPath();
  ctx.moveTo(0, h);
  for (let x = 0; x <= w; x += w / 24) {
    const ridge = h * (0.93 - 0.04 * Math.sin(x * 0.011) - 0.025 * Math.cos(x * 0.027));
    ctx.lineTo(x, ridge);
  }
  ctx.lineTo(w, h);
  ctx.closePath();
  ctx.fill();
}

// 3. 城市脉络：陆家嘴线框天际线 + 琥珀地平线光晕 + 黄浦江波纹 + 橙红信标
function drawCityPulse(ctx, w, h, t, energy) {
  const sky = ctx.createLinearGradient(0, 0, 0, h);
  sky.addColorStop(0, "#050910");
  sky.addColorStop(0.55, "#0f1c2e");
  sky.addColorStop(0.76, "#1f2733");
  sky.addColorStop(1, "#070c14");
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, w, h);

  const horizon = h * 0.74;

  // Warm amber-copper atmospheric horizon glow
  const glow = ctx.createRadialGradient(w * 0.52, horizon, 0, w * 0.52, horizon, w * 0.55);
  glow.addColorStop(0, `rgba(255, 162, 92, ${0.24 + energy * 0.1})`);
  glow.addColorStop(0.45, "rgba(255, 96, 43, 0.08)");
  glow.addColorStop(1, "rgba(5, 9, 16, 0)");
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, w, h);

  // Subtle fine-line skyline silhouettes (Shanghai Lujiazui motif)
  ctx.strokeStyle = "rgba(203, 220, 239, 0.25)";
  ctx.fillStyle = "rgba(10, 18, 30, 0.65)";
  ctx.lineWidth = 1;
  const towers = [
    [0.08, 0.04, 0.12],
    [0.14, 0.05, 0.22],
    [0.21, 0.035, 0.17],
    [0.27, 0.045, 0.28],
    [0.34, 0.04, 0.19],
    [0.44, 0.055, 0.34], // Jin Mao / tower block
    [0.54, 0.05, 0.42],  // SWFC
    [0.62, 0.055, 0.5],  // Shanghai Tower
    [0.71, 0.04, 0.21],
    [0.79, 0.05, 0.26],
    [0.86, 0.045, 0.16],
    [0.92, 0.04, 0.11],
  ];
  for (const [ux, uw, uh] of towers) {
    const x = w * ux;
    const bw = w * uw;
    const bh = h * uh * 0.72;
    ctx.fillRect(x, horizon - bh, bw, bh);
    ctx.strokeRect(x, horizon - bh, bw, bh);
  }

  // Oriental Pearl iconic wireframe spheres & needle spire
  const px = w * 0.39;
  const spireTop = horizon - h * 0.44;
  ctx.beginPath();
  ctx.moveTo(px, horizon);
  ctx.lineTo(px, spireTop);
  ctx.strokeStyle = "rgba(226, 235, 243, 0.38)";
  ctx.stroke();
  for (const [dy, sr] of [[0.14, 0.022], [0.27, 0.017], [0.35, 0.009]]) {
    ctx.beginPath();
    ctx.arc(px, horizon - h * dy, Math.min(w, h) * sr, 0, Math.PI * 2);
    ctx.fillStyle = "rgba(18, 30, 46, 0.9)";
    ctx.fill();
    ctx.strokeStyle = "rgba(255, 193, 147, 0.48)";
    ctx.stroke();
  }

  // Perspective river / avenue grid below horizon
  ctx.strokeStyle = "rgba(203, 220, 239, 0.12)";
  for (let i = 1; i <= 7; i += 1) {
    const y = horizon + Math.pow(i / 7, 1.5) * (h - horizon);
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(w, y);
    ctx.stroke();
  }
  for (let j = -6; j <= 6; j += 1) {
    ctx.beginPath();
    ctx.moveTo(w * 0.5 + j * (w * 0.03), horizon);
    ctx.lineTo(w * 0.5 + j * (w * 0.14), h);
    ctx.stroke();
  }

  // Flowing golden light streaks along horizon
  for (let i = 0; i < 6; i += 1) {
    const u = ((t * (0.08 + i * 0.015) + hash(i * 4.7)) % 1.2) - 0.1;
    const lx = u * w;
    const ly = horizon + 4 + (i % 3) * 14;
    const seg = ctx.createLinearGradient(lx - 45, ly, lx + 45, ly);
    seg.addColorStop(0, "rgba(255, 180, 119, 0)");
    seg.addColorStop(0.5, "rgba(255, 224, 188, 0.65)");
    seg.addColorStop(1, "rgba(255, 96, 43, 0)");
    ctx.strokeStyle = seg;
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(lx - 45, ly);
    ctx.lineTo(lx + 45, ly);
    ctx.stroke();
  }

  // Fiery orange-red pulsing beacon nodes
  const beacons = [
    [0.29, horizon - h * 0.19],
    [0.39, horizon - h * 0.27],
    [0.56, horizon - h * 0.29],
    [0.64, horizon - h * 0.35],
    [0.81, horizon - h * 0.16],
  ];
  for (let i = 0; i < beacons.length; i += 1) {
    const [ux, by] = beacons[i];
    const bx = w * ux;
    const p = (t * 0.6 + i * 0.33) % 1;
    ctx.beginPath();
    ctx.arc(bx, by, 4 + p * 18, 0, Math.PI * 2);
    ctx.strokeStyle = `rgba(255, 120, 56, ${(1 - p) * 0.65})`;
    ctx.lineWidth = 1.2;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(bx, by, 3, 0, Math.PI * 2);
    ctx.fillStyle = "#ffde9e";
    ctx.fill();
  }
}

// 4. 声音雕塑：蓝紫点彩星尘云 + 中央 3D 粒子网格花蕾 + 声波涟漪光环
function drawSoundSculpture(ctx, w, h, t, energy) {
  const bg = ctx.createRadialGradient(w * 0.5, h * 0.6, 0, w * 0.5, h * 0.55, Math.max(w, h) * 0.8);
  bg.addColorStop(0, "#1c1f48");
  bg.addColorStop(0.5, "#0d1028");
  bg.addColorStop(1, "#060814");
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);

  const cx = w * 0.5;
  const cy = h * 0.62;
  const baseR = Math.min(w, h) * (0.19 + energy * 0.04);

  // Expanding acoustic ripple halos
  for (let k = 0; k < 3; k += 1) {
    const phase = (t * 0.28 + k / 3) % 1;
    const rr = baseR * (0.9 + phase * 1.9);
    ctx.beginPath();
    ctx.ellipse(cx, cy, rr * 1.4, rr * 0.56, 0, 0, Math.PI * 2);
    ctx.strokeStyle =
      k % 2 === 0
        ? `rgba(123, 231, 255, ${(1 - phase) * 0.24})`
        : `rgba(240, 191, 228, ${(1 - phase) * 0.22})`;
    ctx.lineWidth = 1.1;
    ctx.stroke();
  }

  // Cyan-to-orchid pointillist stardust cloud
  for (let i = 0; i < 120; i += 1) {
    const u = hash(i * 2.1);
    const ang = u * Math.PI * 2 + t * 0.08;
    const dist = baseR * (0.95 + hash(i * 5.9) * 2.4);
    const x = cx + Math.cos(ang) * dist * 1.55;
    const y = cy + Math.sin(ang) * dist * 0.68;
    const a = 0.2 + 0.55 * (0.5 + 0.5 * Math.sin(t * 1.7 + i));
    ctx.fillStyle =
      i % 3 === 0
        ? `rgba(240, 191, 228, ${a})`
        : i % 3 === 1
          ? `rgba(166, 178, 255, ${a})`
          : `rgba(123, 231, 255, ${a})`;
    ctx.beginPath();
    ctx.arc(x, y, 0.8 + hash(i * 8.3) * 1.6, 0, Math.PI * 2);
    ctx.fill();
  }

  // 3D-projected particle-mesh sound bud (花蕾)
  const rings = 7;
  const segs = 22;
  for (let r = 1; r <= rings; r += 1) {
    const v = r / (rings + 1);
    const phi = v * Math.PI;
    const sinP = Math.sin(phi);
    const cosP = Math.cos(phi);
    for (let s = 0; s < segs; s += 1) {
      const theta = (s / segs) * Math.PI * 2 + t * 0.35 + v * 0.7;
      const petal = 1 + 0.16 * Math.sin(theta * 5 + t * 1.8) * (0.5 + energy * 1.4);
      const px3 = sinP * Math.cos(theta) * baseR * petal;
      const py3 = cosP * baseR * 0.78;
      const pz3 = sinP * Math.sin(theta) * baseR * petal;
      const depth = 1 / (1 + pz3 / (baseR * 4.2));
      const sx = cx + px3 * depth;
      const sy = cy + py3 * depth;
      const mix = v;
      const cr = Math.round(123 + mix * 117);
      const cg = Math.round(231 - mix * 40);
      const cb = Math.round(255 - mix * 27);
      ctx.fillStyle = `rgba(${cr}, ${cg}, ${cb}, ${0.32 + 0.52 * depth})`;
      ctx.beginPath();
      ctx.arc(sx, sy, (1.1 + depth * 1.2) * (1 + energy * 0.25), 0, Math.PI * 2);
      ctx.fill();
    }
  }
}

export function drawThemeScene(ctx, w, h, id, t, energy = 0) {
  if (id === "floating-garden") {
    drawFloatingGarden(ctx, w, h, t, energy);
  } else if (id === "city-pulse") {
    drawCityPulse(ctx, w, h, t, energy);
  } else if (id === "sound-sculpture") {
    drawSoundSculpture(ctx, w, h, t, energy);
  } else {
    drawDeepEcho(ctx, w, h, t, energy);
  }
}

export function renderThemePreview(id, canvas, time = 2.4) {
  const ctx = canvas.getContext("2d", { alpha: false });
  if (!ctx) return;
  drawThemeScene(ctx, canvas.width, canvas.height, id, time, 0.2);
}

export function createAmbientRenderer(canvas) {
  const ctx = canvas.getContext("2d", { alpha: false });
  let themeId = "deep-echo";
  let energy = 0.12;
  let targetEnergy = 0.12;
  let rafId = 0;
  let start = 0;
  const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches ?? false;

  function resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(1, Math.round(window.innerWidth * dpr));
    const h = Math.max(1, Math.round(window.innerHeight * dpr));
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    return { w, h, dpr };
  }

  function frame(now) {
    rafId = requestAnimationFrame(frame);
    if (document.hidden || !ctx) return;
    if (!start) start = now;
    energy += (targetEnergy - energy) * 0.08;
    const { w, h, dpr } = resize();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const lw = w / dpr;
    const lh = h / dpr;
    const t = reduced ? 2.4 : (now - start) * 0.001;
    drawThemeScene(ctx, lw, lh, themeId, t, energy);
  }

  rafId = requestAnimationFrame(frame);

  return {
    setTheme(nextId) {
      themeId = THEME_IDS.includes(nextId) ? nextId : "deep-echo";
    },
    setState(phase, nextEnergy = 0.12) {
      const base =
        phase === "thinking"
          ? 0.58
          : phase === "speaking"
            ? 0.48
            : phase === "listening"
              ? 0.42
              : phase === "interrupted"
                ? 0.72
                : 0.12;
      targetEnergy = Math.max(base, Math.min(1, Number(nextEnergy) || 0));
    },
    destroy() {
      cancelAnimationFrame(rafId);
    },
  };
}
