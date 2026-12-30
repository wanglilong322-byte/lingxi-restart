// Adapted from F:\新灵犀赛马\R4\app\Dolphin.jsx (read-only source)
const dots = Array.from({ length: 90 }, (_, i) => {
  const f = (n) => Math.abs(Math.sin((i + 1) * n) * 103.331) % 1;
  return [40 + f(45) * 680, 35 + f(12) * 181, 0.2 + f(38) * 1.35, f(55)];
});

export function renderDolphinSvg() {
  const dotMarkup = dots
    .map(
      ([x, y, r, a]) =>
        `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${r.toFixed(2)}" opacity="${(a * 0.61).toFixed(3)}" />`,
    )
    .join("");

  const waveTop = Array.from({ length: 14 }, (_, i) => {
    const d = `M6 ${140 + i * 3.2} C161 ${175 - i * 3.8} 204 ${223 - i * 4} 351 ${179 + i * 1.6} S556 ${126 + i * 5.2} 754 ${177 - i * 2.4}`;
    return `<path d="${d}" opacity="${(0.28 - i * 0.013).toFixed(3)}" stroke-width=".72" />`;
  }).join("");

  const meshLines = Array.from({ length: 20 }, (_, i) => {
    const d = `M249 ${176 + i * 2} C327 ${150 + i * 0.9} 349 ${8 + i * 6} 509 ${73 + i * 1.8}`;
    return `<path d="${d}" fill="none" stroke="#b7ffff" stroke-width=".7" opacity="${(0.55 - i * 0.017).toFixed(3)}" />`;
  }).join("");

  const waveBottom = Array.from({ length: 7 }, (_, i) => {
    const d = `M0 ${194 + i * 2} Q161 ${229 - i * 6} 320 ${201 + i * 0.7} T760 ${175 + i * 6}`;
    return `<path d="${d}" opacity="${(0.43 - i * 0.045).toFixed(3)}" stroke-width=".75" />`;
  }).join("");

  return `<svg aria-hidden="true" class="dolphin" viewBox="0 0 760 260">
  <defs>
    <radialGradient id="bloom">
      <stop stop-color="#27cdca" stop-opacity=".14" />
      <stop offset="1" stop-color="#1b7981" stop-opacity="0" />
    </radialGradient>
    <linearGradient id="cean" x1="0" x2=".85" y2="1">
      <stop stop-color="#61bac9" stop-opacity=".14" />
      <stop offset=".35" stop-color="#253f61" stop-opacity=".85" />
      <stop offset=".81" stop-color="#1da398" stop-opacity=".39" />
      <stop offset="1" stop-color="#5effd1" stop-opacity=".75" />
    </linearGradient>
    <linearGradient id="edge" x1=".26" x2=".64" y2="1">
      <stop stop-color="#aff8f7" />
      <stop offset=".59" stop-color="#44c7cc" />
      <stop offset=".98" stop-color="#386e9a" />
    </linearGradient>
    <linearGradient id="surf">
      <stop stop-color="#609cbc" stop-opacity="0" />
      <stop offset=".34" stop-color="#79e4e8" />
      <stop offset=".68" stop-color="#66edc4" />
      <stop offset="1" stop-color="#448eb9" stop-opacity="0" />
    </linearGradient>
    <linearGradient id="white" x1=".1" x2=".8" y2=".8">
      <stop stop-color="#bffffa" stop-opacity=".86" />
      <stop offset="1" stop-color="#53d4df" stop-opacity=".2" />
    </linearGradient>
    <pattern id="mesh" width="4.3" height="4.3" patternUnits="userSpaceOnUse" patternTransform="rotate(28)">
      <circle cx="1.6" cy="1.6" r=".89" fill="#c1fffa" />
    </pattern>
    <filter id="soft" x="-50%" y="-50%" width="200%" height="200%">
      <feGaussianBlur stdDeviation="3.2" />
    </filter>
    <path id="body" d="M270 171C291 149 297 114 340 79Q337 62 313 49Q306 44 319 44Q349 42 367 63C400 47 459 43 481 74Q484 78 485 82Q500 85 518 92Q524 95 515 99Q499 102 478 99Q456 112 423 116Q406 138 374 146Q368 148 376 141L394 118C351 113 319 147 285 175Q299 183 298 205Q282 203 271 184Q257 195 231 183Q244 173 270 171Z" />
    <clipPath id="delphinus"><use href="#body" /></clipPath>
  </defs>
  <ellipse cx="383" cy="132" rx="320" ry="130" fill="url(#bloom)" />
  <g fill="#93e0e5">${dotMarkup}</g>
  <g fill="none" stroke="url(#surf)">${waveTop}</g>
  <g class="leap" transform="rotate(-8 380 133)">
    <use href="#body" fill="url(#cean)" stroke="url(#edge)" stroke-width="1.65" />
    <use href="#body" fill="none" stroke="#4cfff4" opacity=".39" stroke-width="4" filter="url(#soft)" />
    <g clip-path="url(#delphinus)">
      <path d="M258 194Q322 108 398 105Q466 101 520 96L479 171L274 202Z" fill="url(#white)" />
      <path d="M242 161Q307 141 350 73Q401 7 454 46Q377 90 348 133Z" fill="url(#mesh)" opacity=".55" />
      ${meshLines}
      <path d="M332 89Q391 40 455 60Q410 53 357 83Z" fill="#ddfffc" opacity=".85" />
      <path d="M409 101Q395 116 374 145Q407 138 424 113Z" fill="#164352" opacity=".8" />
      <path d="M424 104Q416 129 375 145" stroke="#abfcfc" stroke-width="1.35" fill="none" />
      <path d="M468 96Q482 100 513 97" fill="none" stroke="#164056" stroke-width="1.7" />
    </g>
    <circle cx="459" cy="83" r="4.4" fill="#0d2536" />
    <circle cx="460" cy="82" r="1.7" fill="#ebfffc" />
  </g>
  <g fill="none" stroke="url(#surf)">${waveBottom}</g>
</svg>`;
}
