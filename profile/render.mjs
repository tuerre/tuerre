// Draws every profile card twice (light + dark) into profile/cards/ and writes README.md.
// Everything is made of squares. Animation is CSS keyframes inside each SVG: no JavaScript, no outside files.
import { readFile, writeFile, mkdir, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import subsetFont from 'subset-font';
import * as simpleIcons from 'simple-icons';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const config = JSON.parse(await readFile(join(root, 'profile/config.json'), 'utf8'));
const outDir = join(root, 'profile/cards');

// ───────────────────────────────────────────────────────────── helpers

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const n1 = (v) => +Number(v).toFixed(1);
const CHAR_W = 0.6; // JetBrains Mono advance width in em
const textW = (s, size) => [...s].length * size * CHAR_W;

function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const hexToRgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const rgbToHex = (c) => '#' + c.map((v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0')).join('').toUpperCase();
const mix = (a, b, t) => {
  const A = hexToRgb(a);
  const B = hexToRgb(b);
  return rgbToHex(A.map((v, i) => v + (B[i] - v) * t));
};
const lum = (h) => {
  const [r, g, b] = hexToRgb(h).map((v) => {
    v /= 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a, b) => {
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
};
function ensureContrast(color, bg, min = 2.4) {
  const target = lum(bg) > 0.5 ? '#000000' : '#FFFFFF';
  let c = color;
  for (let i = 0; i < 20 && contrast(c, bg) < min; i++) c = mix(c, target, 0.12);
  return c;
}

function wrap(text, maxChars, maxLines = 99) {
  const words = text.split(/\s+/);
  const lines = [];
  let cur = '';
  for (const w of words) {
    if (!cur) cur = w;
    else if ((cur + ' ' + w).length <= maxChars) cur += ' ' + w;
    else {
      lines.push(cur);
      cur = w;
    }
  }
  if (cur) lines.push(cur);
  if (lines.length > maxLines) {
    lines.length = maxLines;
    lines[maxLines - 1] = lines[maxLines - 1].replace(/\s*\S*$/, '') + '...';
  }
  return lines;
}

const fmtDate = (iso, withYear = true) =>
  new Date(iso + 'T00:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', ...(withYear ? { year: 'numeric' } : {}), timeZone: 'UTC' });
const compact = (v) => (v >= 10000 ? Math.round(v / 1000) + 'k' : v >= 1000 ? (v / 1000).toFixed(1).replace(/\.0$/, '') + 'k' : String(v));
const addDays = (iso, d) => new Date(Date.parse(iso + 'T00:00:00Z') + d * 86400000).toISOString().slice(0, 10);
const diffDays = (a, b) => Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 86400000);

// ───────────────────────────────────────────────────────────── fonts

const fontFiles = {
  400: await readFile(join(root, 'node_modules/@fontsource/jetbrains-mono/files/jetbrains-mono-latin-400-normal.woff2')),
  700: await readFile(join(root, 'node_modules/@fontsource/jetbrains-mono/files/jetbrains-mono-latin-700-normal.woff2')),
};
const fontCache = new Map();
async function fontFace(weight, chars) {
  const text = [...chars].sort().join('') || ' ';
  const key = weight + text;
  if (!fontCache.has(key)) {
    const buf = await subsetFont(fontFiles[weight], text, { targetFormat: 'woff2' });
    fontCache.set(key, `@font-face{font-family:JB;font-weight:${weight};src:url(data:font/woff2;base64,${buf.toString('base64')}) format('woff2')}`);
  }
  return fontCache.get(key);
}

// ───────────────────────────────────────────────────────────── icons

const siBySlug = new Map(Object.values(simpleIcons).filter((v) => v && v.slug && v.path).map((v) => [v.slug, v]));
const LINE_ICONS = {
  csharp: '<path d="M12 2.5 20.5 7.25v9.5L12 21.5 3.5 16.75v-9.5Z"/><path d="M11 9.4a3.2 3.2 0 1 0 0 5.2"/><path d="M15.2 9.8v4.4M17.4 9.8v4.4M14.2 11.1h4.2M14.2 12.9h4.2"/>',
  linkedin: '<rect x="3" y="3" width="18" height="18" rx="3"/><path d="M8 11v6M12 17v-6M12 13.3c0-1.4 1.1-2.3 2.4-2.3 1.4 0 2.2.9 2.2 2.4V17"/><circle cx="8" cy="7.8" r=".6"/>',
  portfolio: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c3.2 3.2 3.2 14.8 0 18M12 3c-3.2 3.2-3.2 14.8 0 18"/>',
};
/** Returns svg markup for a 24x24 icon box (already coloured). */
function iconSvg(key, color) {
  if (LINE_ICONS[key] && !siBySlug.has(key))
    return `<g fill="none" stroke="${color}" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${LINE_ICONS[key]}</g>`;
  const si = siBySlug.get(key);
  if (si) return `<path fill="${color}" d="${si.path}"/>`;
  return `<g fill="none" stroke="${color}" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="3"/></g>`;
}
const brandHex = (key) => (siBySlug.get(key) ? '#' + siBySlug.get(key).hex.toUpperCase() : null);

// ───────────────────────────────────────────────────────────── data (real or sample)

async function loadData() {
  const file = join(root, 'profile/data/github.json');
  if (existsSync(file)) {
    const d = JSON.parse(await readFile(file, 'utf8'));
    return { ...d, sample: false };
  }
  // No fetched data: deterministic sample, always shown with a "Sample data" label.
  const r = rng(20260101);
  const today = new Date().toISOString().slice(0, 10);
  const calendar = [];
  for (let i = 400; i >= 0; i--) {
    const date = addDays(today, -i);
    const dow = new Date(date + 'T00:00:00Z').getUTCDay();
    const busy = Math.sin(i / 23) > -0.25;
    const p = (dow === 0 || dow === 6 ? 0.35 : 0.8) * (busy ? 1 : 0.4);
    const run = i > 12 && i < 30; // guarantees one visible long streak in the sample
    const count = run ? 1 + Math.floor(r() * 9) : r() < p ? 1 + Math.floor(r() * r() * 14) : 0;
    calendar.push({ date, count });
  }
  return {
    sample: true,
    login: config.username,
    commits: 482,
    pullRequests: 37,
    issues: 12,
    stars: 9,
    repos: 14,
    followers: 0,
    languages: [
      { name: 'TypeScript', size: 62 },
      { name: 'Python', size: 14 },
      { name: 'JavaScript', size: 11 },
      { name: 'CSS', size: 6 },
      { name: 'C#', size: 4 },
      { name: 'HTML', size: 3 },
    ],
    calendar,
  };
}

// ───────────────────────────────────────────────────────────── card builder

class Card {
  constructor(id, w, h, mode, T, label) {
    this.id = id;
    this.w = w;
    this.h = h;
    this.mode = mode;
    this.T = T;
    this.label = label;
    this.t = config.theme[mode];
    this.s = this.t.scale;
    this.parts = [];
    this.defs = [];
    this.css = [];
    this.chars = { 400: new Set(), 700: new Set() };
    this.delays = new Set();
    this.kfs = new Map();
  }
  add(s) {
    this.parts.push(s);
  }
  /** delay class for a time in seconds (0.05 s steps) */
  d(sec) {
    const k = Math.max(0, Math.round(sec * 20));
    this.delays.add(k);
    return 'd' + k;
  }
  /** keyframes for a loop: hidden → shown → hold → cleared. Returns the animation shorthand. */
  loop(name, from, to, inDur = 0.5, ease = 'cubic-bezier(.2,.8,.2,1.1)') {
    if (!this.kfs.has(name)) {
      const p = n1((inDur / this.T) * 100);
      this.kfs.set(name, `@keyframes ${name}{0%{${from}}${p}%{${to}}86%{${to}}92%{${from}}100%{${from}}}`);
    }
    return `animation:${name} ${this.T}s ${ease} infinite both`;
  }
  /** keyframes with absolute times (seconds) */
  timeline(name, steps) {
    const body = steps.map(([sec, decl]) => `${n1((sec / this.T) * 100)}%{${decl}}`).join('');
    this.kfs.set(name, `@keyframes ${name}{${body}}`);
  }
  text(x, y, str, { size = 20, weight = 400, fill, anchor = 'start', cls = '', opacity } = {}) {
    for (const ch of str) this.chars[weight].add(ch);
    const a = anchor === 'start' ? '' : ` text-anchor="${anchor}"`;
    const o = opacity != null ? ` opacity="${opacity}"` : '';
    return `<text${cls ? ` class="${cls}"` : ''} x="${n1(x)}" y="${n1(y)}" font-size="${size}"${weight === 700 ? ' font-weight="700"' : ''} fill="${fill ?? this.t.text}"${a}${o}>${esc(str)}</text>`;
  }
  rect(x, y, w, h, fill, { rx = 0, cls = '', stroke, sw = 1 } = {}) {
    return `<rect${cls ? ` class="${cls}"` : ''} x="${n1(x)}" y="${n1(y)}" width="${n1(w)}" height="${n1(h)}"${rx ? ` rx="${rx}"` : ''} fill="${fill}"${stroke ? ` stroke="${stroke}" stroke-width="${sw}"` : ''}/>`;
  }
  /** the usual card heading: accent square + bold label + muted command */
  title(label, cmd, extra = '') {
    this.add(this.rect(40, 34, 14, 14, this.s[3], { rx: 3, cls: 'a p ' + this.d(0.1) }));
    this.add(this.text(64, 48, label, { size: 22, weight: 700, cls: 'a f ' + this.d(0.2) }));
    if (cmd) this.add(this.text(64 + textW(label, 22) + 18, 48, cmd, { size: 17, fill: this.t.text2, cls: 'a f ' + this.d(0.3) }));
    if (extra) this.add(this.text(this.w - 40, 48, extra, { size: 17, fill: this.t.text2, anchor: 'end', cls: 'a f ' + this.d(0.3) }));
  }
  sampleBadge() {
    const label = 'Sample data';
    const wd = textW(label, 15) + 20;
    this.add(this.rect(this.w - 40 - wd, 30, wd, 26, 'none', { rx: 5, stroke: this.t.border, sw: 1.5 }));
    this.add(this.text(this.w - 40 - wd / 2, 48, label, { size: 15, fill: this.t.text2, anchor: 'middle' }));
  }
  async build() {
    const faces = [];
    for (const wgt of [400, 700]) if (this.chars[wgt].size) faces.push(await fontFace(wgt, this.chars[wgt]));
    const delayCss = [...this.delays].sort((a, b) => a - b).map((k) => `.d${k}{animation-delay:${n1(k / 20)}s}`).join('');
    const css =
      faces.join('') +
      `text{font-family:JB,'JetBrains Mono',ui-monospace,Menlo,Consolas,monospace}` +
      `.a{transform-box:fill-box;transform-origin:center}` +
      `@media (prefers-reduced-motion:no-preference){` +
      [...this.kfs.values()].join('') +
      this.css.join('') +
      delayCss +
      `}`;
    const defs = this.defs.length ? `<defs>${this.defs.join('')}</defs>` : '';
    return (
      `<svg xmlns="http://www.w3.org/2000/svg" width="${this.w}" height="${this.h}" viewBox="0 0 ${this.w} ${this.h}" role="img" aria-label="${esc(this.label)}">` +
      `<title>${esc(this.label)}</title><style>${css}</style>${defs}` +
      this.rect(0.75, 0.75, this.w - 1.5, this.h - 1.5, this.t.card, { rx: 14, stroke: this.t.border, sw: 1.5 }) +
      this.parts.join('') +
      `</svg>\n`
    );
  }
}

/** Registers the shared animation classes on a card. Each `a` element keeps its finished state by default. */
function standardAnims(c) {
  c.css.push(
    `.p{${c.loop('pop', 'opacity:0;transform:scale(.2)', 'opacity:1;transform:scale(1)', 0.45)}}`,
    `.f{${c.loop('fade', 'opacity:0', 'opacity:1', 0.6, 'ease-out')}}`,
    `.fl{${c.loop('flip', 'opacity:0;transform:scaleX(0)', 'opacity:1;transform:scaleX(1)', 0.6)}}`,
    `.dr{${c.loop('drop', 'opacity:0;transform:translateY(-46px)', 'opacity:1;transform:translateY(0)', 0.5, 'cubic-bezier(.3,.9,.4,1.15)')}}`,
  );
}

// ───────────────────────────────────────────────────────────── pixel font (5x7)

const GLYPHS = {
  A: '01110 10001 10001 11111 10001 10001 10001', B: '11110 10001 10001 11110 10001 10001 11110',
  C: '01110 10001 10000 10000 10000 10001 01110', D: '11110 10001 10001 10001 10001 10001 11110',
  E: '11111 10000 10000 11110 10000 10000 11111', F: '11111 10000 10000 11110 10000 10000 10000',
  G: '01110 10001 10000 10111 10001 10001 01111', H: '10001 10001 10001 11111 10001 10001 10001',
  I: '01110 00100 00100 00100 00100 00100 01110', J: '00111 00010 00010 00010 00010 10010 01100',
  K: '10001 10010 10100 11000 10100 10010 10001', L: '10000 10000 10000 10000 10000 10000 11111',
  M: '10001 11011 10101 10101 10001 10001 10001', N: '10001 11001 10101 10011 10001 10001 10001',
  O: '01110 10001 10001 10001 10001 10001 01110', P: '11110 10001 10001 11110 10000 10000 10000',
  Q: '01110 10001 10001 10001 10101 10010 01101', R: '11110 10001 10001 11110 10100 10010 10001',
  S: '01111 10000 10000 01110 00001 00001 11110', T: '11111 00100 00100 00100 00100 00100 00100',
  U: '10001 10001 10001 10001 10001 10001 01110', V: '10001 10001 10001 10001 10001 01010 00100',
  W: '10001 10001 10001 10101 10101 11011 10001', X: '10001 10001 01010 00100 01010 10001 10001',
  Y: '10001 10001 01010 00100 00100 00100 00100', Z: '11111 00001 00010 00100 01000 10000 11111',
  0: '01110 10001 10011 10101 11001 10001 01110', 1: '00100 01100 00100 00100 00100 00100 01110',
  2: '01110 10001 00001 00010 00100 01000 11111', 3: '11110 00001 00001 01110 00001 00001 11110',
  4: '00010 00110 01010 10010 11111 00010 00010', 5: '11111 10000 11110 00001 00001 10001 01110',
  6: '00110 01000 10000 11110 10001 10001 01110', 7: '11111 00001 00010 00100 01000 01000 01000',
  8: '01110 10001 10001 01110 10001 10001 01110', 9: '01110 10001 10001 01111 00001 00010 01100',
  '-': '00000 00000 00000 11111 00000 00000 00000', '.': '00000 00000 00000 00000 00000 01100 01100',
  ' ': '00000 00000 00000 00000 00000 00000 00000',
};
function pixelText(str) {
  const letters = [...str.toUpperCase()].map((ch) => (GLYPHS[ch] ?? GLYPHS[' ']).split(' '));
  const cols = letters.length * 5 + (letters.length - 1);
  const on = Array.from({ length: 7 }, () => new Array(cols).fill(false));
  letters.forEach((g, li) => g.forEach((row, r) => [...row].forEach((v, c) => (on[r][li * 6 + c] = v === '1'))));
  return { cols, on };
}

// ───────────────────────────────────────────────────────────── photo → 40x40 grid

async function photoGrid() {
  const size = 40;
  const file = join(root, config.photo);
  if (!existsSync(file)) {
    // simple placeholder silhouette so the card still renders without a photo
    const cells = [];
    for (let y = 0; y < size; y++)
      for (let x = 0; x < size; x++) {
        const head = ((x - 20) / 10) ** 2 + ((y - 15) / 12) ** 2 <= 1;
        const body = y > 28 && ((x - 20) / 17) ** 2 + ((y - 40) / 13) ** 2 <= 1;
        cells.push({ on: head || body, luma: 0.5 });
      }
    return { size, cells };
  }
  const { data, info } = await sharp(file).ensureAlpha().resize(size, size, { fit: 'fill', kernel: 'lanczos3' }).raw().toBuffer({ resolveWithObject: true });
  const ch = info.channels;
  const cells = [];
  for (let i = 0; i < size * size; i++) {
    const r = data[i * ch], g = data[i * ch + 1], b = data[i * ch + 2], a = data[i * ch + 3];
    cells.push({ on: a >= 128, luma: (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255 });
  }
  return { size, cells };
}

/** shade index 1..7 for each lit cell. Dark mode: brighter pixel = stronger shade. Light mode: darker pixel = stronger shade. */
function shadeCells(grid, mode) {
  const lit = grid.cells.map((c, i) => [c, i]).filter(([c]) => c.on);
  const sorted = [...lit].sort((a, b) => a[0].luma - b[0].luma);
  const rank = new Map(sorted.map(([, i], k) => [i, k / Math.max(1, sorted.length - 1)]));
  const lo = sorted[Math.floor(sorted.length * 0.03)]?.[0].luma ?? 0;
  const hi = sorted[Math.floor(sorted.length * 0.97)]?.[0].luma ?? 1;
  return grid.cells.map((c, i) => {
    if (!c.on) return 0;
    const lin = Math.min(1, Math.max(0, (c.luma - lo) / Math.max(0.001, hi - lo)));
    let v = 0.65 * rank.get(i) + 0.35 * lin;
    if (mode === 'light') v = 1 - v;
    return 1 + Math.min(6, Math.floor(v * 7));
  });
}

function shadeRamp(scale) {
  // 7 shades interpolated across scale[1] → scale[4]
  const stops = [scale[1], scale[2], scale[3], scale[4]];
  return Array.from({ length: 7 }, (_, i) => {
    const t = (i / 6) * 3;
    const k = Math.min(2, Math.floor(t));
    return mix(stops[k], stops[k + 1], t - k);
  });
}

// ───────────────────────────────────────────────────────────── cards

const cards = []; // {file, build(mode) → Card, alt}

// 1. HEADER ───────────────────────────────────────────────
cards.push({
  file: 'header',
  alt: `${config.shortName} - ${config.role}. ${config.location}.`,
  async build(mode, ctx) {
    const c = new Card('header', 1280, 420, mode, 13, `${config.shortName}: ${config.role}, ${config.location}`);
    standardAnims(c);
    const s = c.s;
    const r = rng(7);

    // photo as 40x40 rounded squares (7 shades, empty squares for the background)
    const grid = ctx.photo;
    const shades = shadeCells(grid, mode);
    const ramp = shadeRamp(s);
    const pitch = 8.5, cell = 7.2, px = 44, py = 40;
    let photo = '';
    for (let i = 0; i < shades.length; i++) {
      const gx = i % 40, gy = Math.floor(i / 40);
      const dist = Math.hypot(gx - 19.5, gy - 19.5) / 28; // 0 centre → 1 corner
      const delay = 0.15 + dist * 2.4 + r() * 0.25;
      photo += `<rect class="a p ${c.d(delay)}" x="${n1(px + gx * pitch)}" y="${n1(py + gy * pitch)}" width="${cell}" height="${cell}" rx="1.7" fill="${shades[i] ? ramp[shades[i] - 1] : s[0]}"/>`;
    }
    c.add(photo);

    // name on a random contribution graph
    const { cols: nameCols, on } = pixelText(config.shortName);
    const padC = 2, padR = 2;
    const cols = nameCols + padC * 2, rows = 7 + padR * 2;
    const gx0 = 440, gy0 = 40;
    const gp = Math.min(22, 800 / cols), gc = gp * 0.84;
    const nameCells = [];
    let base = '', lit = '';
    for (let y = 0; y < rows; y++)
      for (let x = 0; x < cols; x++) {
        const isName = y >= padR && y < padR + 7 && x >= padC && x < padC + nameCols && on[y - padR][x - padC];
        const roll = r();
        const level = roll < 0.62 ? 0 : roll < 0.94 ? 1 : 2;
        const X = n1(gx0 + x * gp), Y = n1(gy0 + y * gp);
        base += `<rect class="a p ${c.d(0.2 + x * 0.045 + r() * 0.2)}" x="${X}" y="${Y}" width="${n1(gc)}" height="${n1(gc)}" rx="3" fill="${s[level]}"/>`;
        if (isName) {
          nameCells.push([X, Y]);
          lit += `<rect class="a lit ${c.d(3.4 + (x - padC) * 0.085)}" x="${X}" y="${Y}" width="${n1(gc)}" height="${n1(gc)}" rx="3" fill="${s[3]}"/>`;
        }
      }
    c.add(base + lit);
    c.css.push(`.lit{${c.loop('lit', 'opacity:0', 'opacity:1', 0.35, 'ease-out')}}`);

    // soft light sweeping across the lit squares
    const gridW = cols * gp, gridH = rows * gp;
    c.defs.push(
      `<clipPath id="nm">${nameCells.map(([X, Y]) => `<rect x="${X}" y="${Y}" width="${n1(gc)}" height="${n1(gc)}" rx="3"/>`).join('')}</clipPath>`,
      `<linearGradient id="sw" x1="0" x2="1" y1="0" y2="0"><stop offset="0" stop-color="${mode === 'dark' ? '#CDEBFF' : '#FFFFFF'}" stop-opacity="0"/><stop offset=".5" stop-color="${mode === 'dark' ? '#CDEBFF' : '#FFFFFF'}" stop-opacity=".7"/><stop offset="1" stop-color="${mode === 'dark' ? '#CDEBFF' : '#FFFFFF'}" stop-opacity="0"/></linearGradient>`,
    );
    const sweepW = 170;
    c.timeline('sweep', [
      [0, 'opacity:0;transform:translateX(0)'],
      [6.4, 'opacity:0;transform:translateX(0)'],
      [6.5, 'opacity:1;transform:translateX(0)'],
      [9.0, `opacity:1;transform:translateX(${n1(gridW + sweepW)}px)`],
      [9.1, `opacity:0;transform:translateX(${n1(gridW + sweepW)}px)`],
      [13, `opacity:0;transform:translateX(${n1(gridW + sweepW)}px)`],
    ]);
    c.css.push(`.sweep{animation:sweep ${c.T}s ease-in-out infinite both}`);
    c.add(`<g clip-path="url(#nm)"><rect class="sweep" x="${n1(gx0 - sweepW)}" y="${gy0}" width="${sweepW}" height="${n1(gridH)}" fill="url(#sw)" opacity="0"/></g>`);

    // role + location
    const textX = 440;
    let ty = gy0 + gridH + 44;
    const roleLines = wrap(config.role, 58, 2);
    roleLines.forEach((line, i) => c.add(c.text(textX, ty + i * 30, line, { size: 23, weight: 700, cls: 'a f ' + c.d(2.6 + i * 0.2) })));
    ty += roleLines.length * 30 + 8;
    c.add(c.rect(textX, ty - 12, 13, 13, s[3], { rx: 3, cls: 'a p ' + c.d(3.0) }));
    c.add(c.text(textX + 26, ty, config.location, { size: 19, fill: c.t.text2, cls: 'a f ' + c.d(3.1) }));
    return c;
  },
});

// 2. ABOUT ────────────────────────────────────────────────
cards.push({
  file: 'about',
  alt: 'About, as a git log --graph: ' + config.about.map((a) => `${a.message} (${a.date})`).join('; '),
  async build(mode) {
    const rowH = 52, top = 104;
    const c = new Card('about', 1280, top + config.about.length * rowH + 20, mode, 12, 'About me as a git log graph');
    standardAnims(c);
    c.title('about', 'git log --graph');
    const n = config.about.length;
    const lineX = 56;
    const step = 0.7;
    // branch line draws down as the commits appear
    c.css.push(`.grow{transform-origin:50% 0;${c.loop('grow', 'transform:scaleY(0)', 'transform:scaleY(1)', n * step + 0.2, 'linear')}}`);
    c.add(`<rect class="a grow ${c.d(0.4)}" x="${lineX - 1.5}" y="${top}" width="3" height="${(n - 1) * rowH}" fill="${c.s[3]}" style="transform-box:fill-box"/>`);
    config.about.forEach((a, i) => {
      const y = top + i * rowH;
      const hash = createHash('sha1').update(a.message + '|' + a.date).digest('hex').slice(0, 7);
      const dl = 0.4 + i * step;
      const head = i === 0;
      // commit square: HEAD is hollow
      c.add(c.rect(lineX - 8, y - 8, 16, 16, head ? c.t.card : c.s[3], { rx: 3, cls: 'a p ' + c.d(dl), stroke: c.s[3], sw: 3 }));
      let x = 96;
      c.add(c.text(x, y + 6, hash, { size: 19, fill: c.t.text2, cls: 'a f ' + c.d(dl + 0.1) }));
      x += textW(hash, 19) + 16;
      if (head) {
        const tag = '(HEAD -> main)';
        c.add(c.text(x, y + 6, tag, { size: 19, weight: 700, fill: c.s[3], cls: 'a f ' + c.d(dl + 0.15) }));
        x += textW(tag, 19) + 14;
      }
      c.add(c.text(x, y + 6, a.message, { size: 21, cls: 'a f ' + c.d(dl + 0.2) }));
      c.add(c.text(1280 - 44, y + 6, a.date, { size: 17, fill: c.t.text2, anchor: 'end', cls: 'a f ' + c.d(dl + 0.25) }));
    });
    return c;
  },
});

// 3. STACK ────────────────────────────────────────────────
cards.push({
  file: 'stack',
  alt: 'Tech stack: ' + config.stack.map((t) => t.name).join(', '),
  async build(mode) {
    const per = 8, gap = 16, tw = (1280 - 80 - gap * (per - 1)) / per, th = 130;
    const rows = Math.ceil(config.stack.length / per);
    const c = new Card('stack', 1280, 100 + rows * th + (rows - 1) * gap + 36, mode, 12, 'Tech stack: ' + config.stack.map((t) => t.name).join(', '));
    standardAnims(c);
    c.title('stack', '~/stack | wc -l', String(config.stack.length));
    const bg = c.s[0];
    config.stack.forEach((t, i) => {
      const col = i % per, row = Math.floor(i / per);
      const x = 40 + col * (tw + gap), y = 84 + row * (th + gap);
      const brand = brandHex(t.icon);
      // very light brand colours (e.g. JavaScript yellow) turn muddy when darkened, so they use the text colour in light mode
      const color = brand ? (mode === 'light' && lum(brand) > 0.68 ? c.t.text : ensureContrast(brand, bg, 4.2)) : c.s[3];
      const iconSize = 48;
      const ix = x + (tw - iconSize) / 2, iy = y + 22;
      let g = c.rect(x, y, tw, th, bg, { rx: 10, stroke: c.t.border, sw: 1.5 });
      g += `<g transform="translate(${n1(ix)} ${n1(iy)}) scale(${iconSize / 24})">${iconSvg(t.icon, color)}</g>`;
      g += c.text(x + tw / 2, y + th - 20, t.name, { size: 17, weight: 700, anchor: 'middle', fill: c.t.text });
      c.add(`<g class="a fl ${c.d(0.4 + i * 0.17)}">${g}</g>`);
    });
    return c;
  },
});

// 4. STATS ────────────────────────────────────────────────
cards.push({
  file: 'stats',
  alt: 'GitHub stats as towers of blocks: commits, pull requests, issues, stars and repositories.',
  async build(mode, ctx) {
    const d = ctx.data;
    const c = new Card('stats', 630, 400, mode, 12, 'GitHub stats');
    standardAnims(c);
    c.title('stats', 'all time');
    if (d.sample) c.sampleBadge();
    const items = [
      ['commits', d.commits], ['PRs', d.pullRequests], ['issues', d.issues], ['stars', d.stars], ['repos', d.repos],
    ];
    const maxBlocks = 10, blk = 20, gap = 4;
    const maxV = Math.max(1, ...items.map(([, v]) => v));
    const colW = (630 - 60) / items.length;
    const baseY = 340;
    items.forEach(([label, v], i) => {
      const cx = 30 + colW * i + colW / 2;
      const blocks = v <= 0 ? 0 : Math.max(1, Math.round((Math.log(1 + v) / Math.log(1 + maxV)) * maxBlocks));
      const tx = cx - (blk * 2 + gap) / 2;
      for (let b = 0; b < blocks; b++) {
        const level = 1 + Math.min(2, Math.floor((b / Math.max(1, blocks - 1)) * 3));
        const colour = b === blocks - 1 && blocks > 1 ? c.s[4] : c.s[Math.min(3, level)];
        for (let k = 0; k < 2; k++) {
          const y = baseY - (b + 1) * (blk + gap) + gap;
          c.add(c.rect(tx + k * (blk + gap), y, blk, blk, colour, { rx: 4, cls: 'a dr ' + c.d(0.5 + i * 0.4 + b * 0.09 + k * 0.03) }));
        }
      }
      const topY = baseY - blocks * (blk + gap) - 10;
      c.add(c.text(cx, topY, compact(v), { size: 26, weight: 700, anchor: 'middle', cls: 'a f ' + c.d(0.9 + i * 0.4 + blocks * 0.09) }));
      c.add(c.text(cx, baseY + 28, label, { size: 17, fill: c.t.text2, anchor: 'middle', cls: 'a f ' + c.d(0.4 + i * 0.4) }));
    });
    return c;
  },
});

// 5. LANGUAGES ────────────────────────────────────────────
cards.push({
  file: 'languages',
  alt: 'Most used languages as a 10 by 10 grid where each square is one percent.',
  async build(mode, ctx) {
    const d = ctx.data;
    const c = new Card('languages', 630, 400, mode, 12, 'Most used languages');
    standardAnims(c);
    c.title('languages', '1 square = 1%');
    if (d.sample) c.sampleBadge();
    // top 5 + other, percentages by largest remainder so the grid always holds exactly 100 squares
    const total = d.languages.reduce((a, l) => a + l.size, 0) || 1;
    const top = d.languages.slice(0, 5).map((l) => ({ name: l.name, size: l.size }));
    const rest = d.languages.slice(5).reduce((a, l) => a + l.size, 0);
    if (rest > 0) top.push({ name: 'Other', size: rest });
    const raw = top.map((l) => (l.size / total) * 100);
    const counts = raw.map(Math.floor);
    let left = 100 - counts.reduce((a, b) => a + b, 0);
    raw.map((v, i) => [v - Math.floor(v), i]).sort((a, b) => b[0] - a[0]).forEach(([, i]) => { if (left-- > 0) counts[i]++; });
    const palette = [c.s[3], c.s[4], c.s[2], mix(c.s[2], c.s[4], 0.5), c.s[1], c.t.text2];
    const owner = [];
    counts.forEach((cnt, i) => { for (let k = 0; k < cnt; k++) owner.push(i); });
    const cell = 22, g = 4, x0 = 40, y0 = 86;
    owner.forEach((li, idx) => {
      // columns first, like the contribution graph
      const col = Math.floor(idx / 10), row = idx % 10;
      c.add(c.rect(x0 + col * (cell + g), y0 + row * (cell + g), cell, cell, palette[li], { rx: 4, cls: 'a p ' + c.d(0.3 + idx * 0.03) }));
    });
    const lx = x0 + 10 * (cell + g) + 30;
    top.forEach((l, i) => {
      const y = 112 + i * 44;
      c.add(c.rect(lx, y - 14, 16, 16, palette[i], { rx: 4, cls: 'a p ' + c.d(0.5 + i * 0.3) }));
      c.add(c.text(lx + 28, y, l.name, { size: 19, weight: 700, cls: 'a f ' + c.d(0.55 + i * 0.3) }));
      c.add(c.text(630 - 40, y, counts[i] + '%', { size: 19, fill: c.t.text2, anchor: 'end', cls: 'a f ' + c.d(0.6 + i * 0.3) }));
    });
    return c;
  },
});

// 6. STREAK ───────────────────────────────────────────────
function computeStreaks(cal) {
  if (!cal.length) return { total: 0, first: null, current: { len: 0 }, longest: { len: 0 } };
  const map = new Map(cal.map((x) => [x.date, x.count]));
  const first = (cal.find((x) => x.count > 0) ?? cal[0]).date, last = cal[cal.length - 1].date;
  const days = [];
  for (let d = cal[0].date; d <= last; d = addDays(d, 1)) days.push({ date: d, count: map.get(d) ?? 0 });
  let best = { len: 0 }, run = null;
  for (const day of days) {
    if (day.count > 0) {
      run = run ? { ...run, end: day.date, len: run.len + 1 } : { start: day.date, end: day.date, len: 1 };
      if (run.len >= best.len) best = run;
    } else run = null;
  }
  // current streak: today may still be empty, so it counts back from yesterday in that case
  let i = days.length - 1;
  if (days[i].count === 0) i--;
  let current = { len: 0 };
  if (i >= 0 && days[i].count > 0) {
    let j = i;
    while (j > 0 && days[j - 1].count > 0) j--;
    current = { start: days[j].date, end: days[i].date, len: i - j + 1 };
  }
  return { total: days.reduce((a, x) => a + x.count, 0), first, last, current, longest: best, days };
}

cards.push({
  file: 'streak',
  alt: 'Contribution graph for the last year, with total contributions, current streak and longest streak.',
  async build(mode, ctx) {
    const d = ctx.data;
    const st = computeStreaks(d.calendar);
    const c = new Card('streak', 1280, 330, mode, 14, 'Contribution graph and streaks');
    standardAnims(c);
    c.title('streak', 'contributions, last 12 months');
    if (d.sample) c.sampleBadge();

    const last = st.last ?? new Date().toISOString().slice(0, 10);
    const lastDow = new Date(last + 'T00:00:00Z').getUTCDay();
    const start = addDays(last, -(lastDow + 52 * 7));
    const map = new Map(d.calendar.map((x) => [x.date, x.count]));
    const counts = [];
    for (let k = 0; k <= diffDays(start, last); k++) counts.push(map.get(addDays(start, k)) ?? 0);
    const nz = counts.filter((v) => v > 0).sort((a, b) => a - b);
    const q = (p) => nz[Math.min(nz.length - 1, Math.floor(nz.length * p))] ?? 1;
    const [q1, q2, q3] = [q(0.25), q(0.5), q(0.75)];
    const level = (v) => (v === 0 ? 0 : v <= q1 ? 1 : v <= q2 ? 2 : v <= q3 ? 3 : 4);

    const cell = 13, gap = 3, pitch = cell + gap, gx = 40, gy = 118;
    const pos = (idx) => [gx + Math.floor(idx / 7) * pitch, gy + (idx % 7) * pitch];
    counts.forEach((v, idx) => {
      const [x, y] = pos(idx);
      c.add(c.rect(x, y, cell, cell, c.s[level(v)], { rx: 3, cls: 'a p ' + c.d(0.3 + Math.floor(idx / 7) * 0.045 + (idx % 7) * 0.01) }));
    });
    // month labels
    let lastMonth = -1, lastX = -99;
    for (let col = 0; col < 53; col++) {
      const date = addDays(start, col * 7);
      const m = new Date(date + 'T00:00:00Z').getUTCMonth();
      const x = gx + col * pitch;
      if (m !== lastMonth && x - lastX > 46) {
        c.add(c.text(x, 104, new Date(date + 'T00:00:00Z').toLocaleDateString('en-US', { month: 'short', timeZone: 'UTC' }), { size: 15, fill: c.t.text2, cls: 'a f ' + c.d(0.5) }));
        lastX = x;
      }
      lastMonth = m;
    }
    // legend
    const ly = gy + 7 * pitch + 30;
    c.add(c.text(gx, ly + 11, 'Less', { size: 15, fill: c.t.text2 }));
    for (let l = 0; l < 5; l++) c.add(c.rect(gx + 54 + l * 20, ly, 15, 15, c.s[l], { rx: 3 }));
    c.add(c.text(gx + 54 + 5 * 20 + 6, ly + 11, 'More', { size: 15, fill: c.t.text2 }));

    // the longest streak lights up one day at a time
    let hl = st.longest;
    const inWindow = (date) => date >= start && date <= last;
    if (hl.len && !(inWindow(hl.start) || inWindow(hl.end))) {
      // longest streak of all time is older than the graph: highlight the longest one that is visible
      let best = { len: 0 }, run = null;
      for (const day of st.days.filter((x) => inWindow(x.date))) {
        if (day.count > 0) { run = run ? { ...run, end: day.date, len: run.len + 1 } : { start: day.date, end: day.date, len: 1 }; if (run.len >= best.len) best = run; } else run = null;
      }
      hl = best;
    }
    if (hl.len) {
      const step = Math.min(0.12, 4.2 / hl.len);
      for (let k = 0; k < hl.len; k++) {
        const date = addDays(hl.start, k);
        if (!inWindow(date)) continue;
        const [x, y] = pos(diffDays(start, date));
        c.add(c.rect(x - 1.5, y - 1.5, cell + 3, cell + 3, c.s[3], { rx: 4, stroke: c.t.text, sw: 1.6, cls: 'a lit ' + c.d(3.0 + k * step) }));
      }
      c.css.push(`.lit{${c.loop('lit', 'opacity:0', 'opacity:1', 0.3, 'ease-out')}}`);
    }

    // numbers
    const px = 936;
    const total = st.total;
    const blocks = [
      [compact(total === d.calendar.reduce((a, x) => a + x.count, 0) ? total : total), 'Total contributions', st.first ? `${fmtDate(st.first)} - Present` : 'no contributions yet'],
      [String(st.current.len), 'Current streak', st.current.len ? `${fmtDate(st.current.start, false)} - ${fmtDate(st.current.end, false)}` : 'start one today'],
      [String(st.longest.len), 'Longest streak', st.longest.len ? `${fmtDate(st.longest.start, false)} - ${fmtDate(st.longest.end)}` : 'no streak yet'],
    ];
    blocks.forEach(([num, label, dates], i) => {
      const y = 108 + i * 78;
      const dl = 1.0 + i * 0.35;
      c.add(c.text(px, y + 14, num, { size: 44, weight: 700, fill: i === 0 ? c.t.text : c.s[3], cls: 'a f ' + c.d(dl) }));
      c.add(c.text(px + textW(num, 44) + 14, y + 14, label, { size: 17, weight: 700, cls: 'a f ' + c.d(dl + 0.1) }));
      c.add(c.text(px, y + 40, dates, { size: 16, fill: c.t.text2, cls: 'a f ' + c.d(dl + 0.2) }));
    });
    return c;
  },
});

// 7. PROJECTS ─────────────────────────────────────────────
cards.push({
  file: 'projects-title',
  alt: 'Projects',
  async build(mode) {
    const c = new Card('projects-title', 1280, 92, mode, 11, 'Projects');
    standardAnims(c);
    c.add(c.rect(40, 34, 14, 14, c.s[3], { rx: 3, cls: 'a p ' + c.d(0.1) }));
    c.add(c.text(64, 48, 'projects', { size: 22, weight: 700, cls: 'a f ' + c.d(0.2) }));
    c.add(c.text(64 + textW('projects', 22) + 18, 48, 'git ls-remote --heads origin', { size: 17, fill: c.t.text2, cls: 'a f ' + c.d(0.3) }));
    for (let i = 0; i < 24; i++) c.add(c.rect(1280 - 40 - 24 * 17 + i * 17, 36, 12, 12, c.s[1 + (i % 4 === 3 ? 2 : i % 3 === 0 ? 1 : 0)], { rx: 3, cls: 'a p ' + c.d(0.2 + i * 0.05) }));
    return c;
  },
});

const LANG_COLORS = { TypeScript: '#3178C6', JavaScript: '#F1E05A', Python: '#3572A5', 'C#': '#178600', 'C++': '#F34B7D', HTML: '#E34C26', CSS: '#663399' };
config.projects.forEach((p, idx) => {
  cards.push({
    file: `project-${idx + 1}`,
    alt: `${p.name}: ${p.description} Language: ${p.language}. Tags: ${p.tags.join(', ')}.`,
    async build(mode) {
      const c = new Card('project', 630, 250, mode, 12, `${p.name}: ${p.description}`);
      standardAnims(c);
      const o = idx * 0.35;
      c.add(c.rect(34, 34, 14, 14, c.s[3], { rx: 3, cls: 'a p ' + c.d(o + 0.1) }));
      c.add(c.text(58, 48, p.name, { size: 26, weight: 700, fill: c.t.text, cls: 'a f ' + c.d(o + 0.2) }));
      c.add(c.text(630 - 34, 48, 'repo', { size: 16, fill: c.t.text2, anchor: 'end', cls: 'a f ' + c.d(o + 0.2) }));
      wrap(p.description, Math.floor((630 - 68) / (18 * CHAR_W)), 3).forEach((line, i) =>
        c.add(c.text(34, 92 + i * 28, line, { size: 18, fill: c.t.text, cls: 'a f ' + c.d(o + 0.4 + i * 0.2) })),
      );
      // language square + tags
      const ly = 196;
      c.add(c.rect(34, ly - 13, 14, 14, LANG_COLORS[p.language] ?? c.s[3], { rx: 3.5, cls: 'a p ' + c.d(o + 1.0) }));
      c.add(c.text(56, ly, p.language, { size: 17, fill: c.t.text2, cls: 'a f ' + c.d(o + 1.05) }));
      let x = 34;
      p.tags.forEach((tag, i) => {
        const wd = textW(tag, 15) + 22;
        if (x + wd > 630 - 34) return;
        c.add(c.rect(x, 214, wd, 26, c.s[0], { rx: 6, stroke: c.t.border, sw: 1.2, cls: 'a p ' + c.d(o + 1.2 + i * 0.15) }));
        c.add(c.text(x + wd / 2, 232, tag, { size: 15, anchor: 'middle', cls: 'a f ' + c.d(o + 1.3 + i * 0.15) }));
        x += wd + 10;
      });
      // a little row of squares, like a contribution strip
      for (let i = 0; i < 9; i++) c.add(c.rect(630 - 34 - 9 * 15 + i * 15, 224, 11, 11, c.s[1 + ((i * 7 + idx * 3) % 3)], { rx: 3, cls: 'a p ' + c.d(o + 0.5 + i * 0.1) }));
      return c;
    },
  });
});

// 8. LINKS ────────────────────────────────────────────────
config.links.forEach((l, idx) => {
  cards.push({
    file: `link-${idx + 1}`,
    alt: `${l.label}: ${l.handle}`,
    async build(mode) {
      const c = new Card('link', 300, 96, mode, 11, `${l.label}: ${l.handle}`);
      standardAnims(c);
      const o = idx * 0.3;
      c.add(c.rect(26, 26, 44, 44, c.s[0], { rx: 9, stroke: c.t.border, sw: 1.5, cls: 'a p ' + c.d(o + 0.1) }));
      c.add(`<g class="a fl ${c.d(o + 0.3)}"><g transform="translate(34 34) scale(${28 / 24})">${iconSvg(l.icon, c.s[3])}</g></g>`);
      c.add(c.text(88, 47, l.label, { size: 22, weight: 700, cls: 'a f ' + c.d(o + 0.4) }));
      c.add(c.text(88, 71, l.handle, { size: 16, fill: c.t.text2, cls: 'a f ' + c.d(o + 0.5) }));
      for (let i = 0; i < 3; i++) c.add(c.rect(300 - 30 - i * 13, 30, 9, 9, c.s[i + 1], { rx: 2.5, cls: 'a p ' + c.d(o + 0.6 + i * 0.12) }));
      return c;
    },
  });
});

// 9. FOOTER ───────────────────────────────────────────────
cards.push({
  file: 'footer',
  alt: 'git push origin main: Everything up-to-date',
  async build(mode) {
    const c = new Card('footer', 1280, 190, mode, 12, 'git push origin main: Everything up-to-date');
    standardAnims(c);
    const cmd = 'git push origin main';
    c.add(c.text(40, 62, '$', { size: 24, weight: 700, fill: c.s[3], cls: 'a f ' + c.d(0.1) }));
    [...cmd].forEach((ch, i) => c.add(c.text(40 + 24 + i * 24 * CHAR_W, 62, ch, { size: 24, weight: 700, cls: 'a f ' + c.d(0.3 + i * 0.06) })));
    // progress bar of squares
    const N = 64, pitch = (1280 - 80) / N, cell = pitch * 0.78;
    for (let i = 0; i < N; i++) {
      const col = c.s[1 + Math.min(3, Math.floor((i / N) * 4))];
      c.add(c.rect(40 + i * pitch, 90, cell, 26, col, { rx: 4, cls: 'a p ' + c.d(1.8 + i * 0.045) }));
    }
    const done = 'Everything up-to-date';
    c.add(c.rect(40, 148, 14, 14, c.s[3], { rx: 3, cls: 'a p ' + c.d(5.0) }));
    c.add(c.text(66, 162, done, { size: 22, weight: 700, cls: 'a f ' + c.d(5.1) }));
    c.add(c.text(1280 - 40, 162, 'main -> main', { size: 17, fill: c.t.text2, anchor: 'end', cls: 'a f ' + c.d(5.3) }));
    return c;
  },
});

// ───────────────────────────────────────────────────────────── run

const data = await loadData();
const photo = await photoGrid();
const ctx = { data, photo };

await rm(outDir, { recursive: true, force: true });
await mkdir(outDir, { recursive: true });
for (const card of cards) {
  for (const mode of ['light', 'dark']) {
    const c = await card.build(mode, ctx);
    await writeFile(join(outDir, `${card.file}-${mode}.svg`), await c.build());
  }
}
console.log(`Rendered ${cards.length * 2} SVG cards into profile/cards/ ${data.sample ? '(sample data)' : '(real data)'}.`);

// ───────────────────────────────────────────────────────────── README + preview

const dir = 'profile/cards';
const pic = (file, alt, width) =>
  `<picture>\n  <source media="(prefers-color-scheme: dark)" srcset="${dir}/${file}-dark.svg">\n  <source media="(prefers-color-scheme: light)" srcset="${dir}/${file}-light.svg">\n  <img alt="${esc(alt)}" src="${dir}/${file}-light.svg" width="${width}">\n</picture>`;
const byFile = Object.fromEntries(cards.map((c) => [c.file, c]));
const P = (file, width) => pic(file, byFile[file].alt, width);
const link = (url, inner) => `<a href="${esc(url)}">\n${inner}\n</a>`;

const layout = [
  [P('header', '100%')],
  [P('about', '100%')],
  [P('stack', '100%')],
  [P('stats', '49%'), P('languages', '49%')],
  [P('streak', '100%')],
  [P('projects-title', '100%')],
  [config.projects.slice(0, 2).map((p, i) => link(p.url, P(`project-${i + 1}`, '49%'))).join('\n'),
   config.projects.slice(2, 4).map((p, i) => link(p.url, P(`project-${i + 3}`, '49%'))).join('\n')],
  [config.links.map((l, i) => link(l.url, P(`link-${i + 1}`, '23%'))).join('\n')],
  [P('footer', '100%')],
];
const readme =
  `<div align="center">\n\n` +
  layout.map((row) => (Array.isArray(row) ? row.join('\n') : row)).join('\n\n') +
  `\n\n</div>\n`;
await writeFile(join(root, 'README.md'), readme);
console.log('Wrote README.md');

// local preview page: both colour schemes at GitHub's README width
const previewRow = (mode) => {
  const img = (file, alt, width) => `<img alt="${esc(alt)}" src="../${dir}/${file}-${mode}.svg" style="width:${width}">`;
  const I = (file, width) => img(file, byFile[file].alt, width);
  const a = (url, inner) => `<a href="${esc(url)}" onclick="return false">${inner}</a>`;
  return [
    I('header', '100%'), I('about', '100%'), I('stack', '100%'),
    I('stats', '49%') + ' ' + I('languages', '49%'),
    I('streak', '100%'), I('projects-title', '100%'),
    config.projects.map((p, i) => a(p.url, I(`project-${i + 1}`, '49%'))).join(' '),
    config.links.map((l, i) => a(l.url, I(`link-${i + 1}`, '23%'))).join(' '),
    I('footer', '100%'),
  ].map((x) => `<p>${x}</p>`).join('\n');
};
await mkdir(join(root, 'preview'), { recursive: true });
await writeFile(
  join(root, 'preview/index.html'),
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Profile README preview</title>
<style>
body{margin:0;font:14px system-ui,sans-serif;background:#f6f8fa;color:#1f2328}
.wrap{display:flex;flex-wrap:wrap;gap:24px;justify-content:center;padding:24px}
.panel{width:896px;max-width:100%;box-sizing:border-box;border:1px solid #d0d7de;border-radius:6px;padding:16px 24px 8px}
.panel h2{margin:0 0 12px;font-size:13px;font-weight:600;opacity:.7}
.panel.dark{background:#0d1117;border-color:#30363d;color:#e6edf3}
.readme{width:100%;text-align:center}
.readme p{margin:0 0 16px;line-height:0}
.readme img{vertical-align:top}
.readme a{display:inline}
</style></head><body><div class="wrap">
<div class="panel"><h2>Light mode · README width 848px${data.sample ? ' · sample data' : ''}</h2><div class="readme" style="width:848px;max-width:100%">${previewRow('light')}</div></div>
<div class="panel dark"><h2>Dark mode · README width 848px${data.sample ? ' · sample data' : ''}</h2><div class="readme" style="width:848px;max-width:100%">${previewRow('dark')}</div></div>
</div></body></html>
`,
);
console.log('Wrote preview/index.html');
