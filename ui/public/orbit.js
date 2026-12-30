// Luminous orbit ribbon adapted from R4 Orbit.jsx, harmonized with active LX-B1 skin CSS vars.
function parseHexRgb(raw, fallback) {
  const s = String(raw || "").trim();
  const m = s.match(/^#([0-9a-f]{6})$/i);
  if (!m) return fallback;
  const n = Number.parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export function mountOrbit(canvas) {
  const ctx = canvas.getContext("2d", { alpha: true });
  let phase = "idle";
  let energy = 0;
  let rafId = 0;
  let prev = 0;
  let t = 0;

  function paletteFor(p) {
    const cs = getComputedStyle(document.body);
    const tone = parseHexRgb(cs.getPropertyValue("--tone"), [136, 233, 252]);
    const alt = parseHexRgb(cs.getPropertyValue("--alt-beam"), [130, 186, 255]);
    const warn = parseHexRgb(cs.getPropertyValue("--warning"), [239, 189, 139]);
    if (p === "interrupted") return warn;
    if (p === "thinking") return alt;
    return tone;
  }

  function draw(now) {
    rafId = requestAnimationFrame(draw);
    if (document.hidden || now - prev < 32) return;
    const dt = Math.min(0.08, (now - prev) * 0.001 || 0.016);
    prev = now;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const w = Math.round(rect.width * dpr);
    const h = Math.round(rect.height * dpr);
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }

    const speed =
      phase === "thinking" ? 2.4 : phase === "speaking" ? 1.8 : phase === "listening" ? 1.4 : 0.7;
    t += dt * (speed + energy * 1.4);

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, rect.width, rect.height);

    const cx = rect.width / 2;
    const cy = rect.height / 2;
    const rx = rect.width * 0.39;
    const ry = rect.height * 0.27;
    const [r, g, b] = paletteFor(phase);

    const glow = ctx.createRadialGradient(cx, cy, 1, cx, cy, rect.width * 0.48);
    glow.addColorStop(0, `rgba(${r},${g},${b},0.3)`);
    glow.addColorStop(1, `rgba(${r},${g},${b},0)`);
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, rect.width, rect.height);

    for (let ring = 0; ring < 3; ring += 1) {
      ctx.beginPath();
      const segs = 44;
      for (let i = 0; i <= segs; i += 1) {
        const a = (i / segs) * Math.PI * 2;
        const wobble = Math.sin(a * (2 + ring) + t * (1.1 + ring * 0.25)) * (2.0 + energy * 2.8);
        const x = cx + Math.cos(a + ring * 0.5) * (rx - ring * 2.4);
        const y = cy + Math.sin(a) * (ry + wobble);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.strokeStyle = `rgba(${r},${g},${b},${0.88 - ring * 0.24})`;
      ctx.lineWidth = ring === 0 ? 1.55 : 0.9;
      ctx.stroke();
    }
  }

  rafId = requestAnimationFrame(draw);

  return {
    setState(nextPhase, nextEnergy = 0) {
      phase = nextPhase || "idle";
      energy = Math.max(0, Math.min(1, Number(nextEnergy) || 0));
    },
    destroy() {
      cancelAnimationFrame(rafId);
    },
  };
}
