import { bindDeviceTilt, type Tilt } from './hero-device-tilt';

type Tone = 'ivory' | 'bronze' | 'blue' | 'violet';

interface Shade {
  light: number;
  tone: Tone;
  depth?: number;
}

interface Cell extends Shade {
  x: number;
  y: number;
  variation: number;
  glyph?: string;
  font?: string;
}

interface View {
  x: number;
  y: number;
  light: number;
  // Camera travel in CSS pixels, before each layer's depth is applied.
  tiltX: number;
  tiltY: number;
  bank: number;
}

const glyphs = ['.', ':', ':-', '-=;', '=~+', '+/x', '*xv', 'Xo0', '08O', '8#%', 'MW@', '@#%'];
const colors: Record<Tone, string> = {
  ivory: '#fff2cd',
  bronze: '#f3c78a',
  blue: '#9bc8f7',
  violet: '#a8a4e5',
};
const orbitAngle = -0.33;
const orbitCos = Math.cos(orbitAngle);
const orbitSin = Math.sin(orbitAngle);
const orbitPitch = 0.41;
const innerRadius = 1.16;
const outerRadius = 2.08;
const limbDepth = 0.48;
const motion = window.matchMedia('(prefers-reduced-motion: no-preference) and (forced-colors: none)');
const hover = window.matchMedia('(any-hover: hover) and (any-pointer: fine)');
let currentScene: HTMLElement | null = null;

function clamp(value: number) {
  return Math.max(0, Math.min(1, value));
}

function bell(distance: number) {
  return Math.exp(-distance * distance);
}

function sampleSurface(x: number, y: number, along: number, across: number): Shade | undefined {
  const distance = Math.hypot(x, y);
  const surfaceDepth = distance < 1 ? Math.sqrt(1 - distance * distance) : 0;

  if (distance < 1) {
    const lightAngle = clamp(-0.47 * x - 0.44 * y + 0.73 * surfaceDepth);
    const latitude = across * 0.87 + surfaceDepth * 0.48;
    const turbulence = Math.sin(along * 6.4 + surfaceDepth * 3.8) * 0.65
      + Math.sin(along * 15.0 - latitude * 7.0) * 0.19;
    const cloud = 0.57 + 0.22 * Math.sin(latitude * 41 + turbulence)
      + 0.14 * Math.cos(latitude * 17 - turbulence * 0.5);
    const rim = Math.pow(1 - surfaceDepth, 3.6) * (0.24 + 0.65 * lightAngle);
    const lit = Math.pow(lightAngle, 1.38);
    return {
      light: 0.115 + lit * (0.4 + cloud * 0.71) + rim,
      tone: lit < 0.16 ? 'violet' : cloud < 0.44 ? 'blue' : cloud > 0.72 ? 'ivory' : 'bronze',
      depth: limbDepth + surfaceDepth * 0.14,
    };
  }

  const moonX = (x - 1.4) / 0.23;
  const moonY = (y + 1.07) / 0.23;
  const moonRadius = Math.hypot(moonX, moonY);
  if (moonRadius < 1) {
    const depth = Math.sqrt(1 - moonRadius * moonRadius);
    return {
      light: 0.09 + clamp(-0.68 * moonX - 0.27 * moonY + 0.57 * depth) * 0.76,
      tone: 'blue',
      depth: 0.22,
    };
  }

  const halo = 0.24 * bell((distance - 1.01) / 0.12) * clamp(0.2 - 0.48 * x - 0.43 * y);
  if (halo > 0.042) return { light: halo, tone: 'blue', depth: 0.43 };
}

function makeSceneCells(width: number, height: number, pitchX: number, pitchY: number) {
  const radius = Math.min(width * 0.228, height * 0.323);
  const surface: Cell[] = [];
  // Ring points live in the plane of the disk, in CSS pixels from its center.
  const nearRing: Cell[] = [];
  const farRing: Cell[] = [];
  for (let row = 0; (row + 0.5) * pitchY < height; row++) {
    const y = (row + 0.5) * pitchY - height * 0.53;
    for (let column = 0; (column + 0.5) * pitchX < width; column++) {
      const x = (column + 0.5) * pitchX - width * 0.51;
      const seed = (Math.imul(column + 31, 73856093) ^ Math.imul(row + 19, 19349663)) >>> 0;
      const variation = seed % 17;
      const along = (x * orbitCos + y * orbitSin) / radius;
      const across = (-x * orbitSin + y * orbitCos) / radius;
      const sample = sampleSurface(x / radius, y / radius, along, across);
      if (sample && sample.light > 0.035) {
        surface.push({ x, y, ...sample, variation });
      }
      const v = across / orbitPitch;
      const r = Math.hypot(along, v);
      if (r <= innerRadius || r >= outerRadius) continue;
      const bands = 0.65 * bell((r - 1.41) / 0.22) + 0.58 * bell((r - 1.75) / 0.105)
        + 0.28 * bell((r - 1.94) / 0.07);
      const division = 1 - 0.9 * bell((r - 1.59) / 0.036);
      const threads = 0.82 + 0.18 * Math.sin(r * 132);
      const facing = Math.max(-1, Math.min(1, v * 2));
      const light = bands * division * threads * (1.05 - 0.12 * along + 0.14 * facing);
      if (light > 0.035) {
        (v >= 0 ? nearRing : farRing).push({
          x: along * radius, y: v * radius, variation, light,
          tone: r > 1.82 ? 'blue' : r > 1.62 ? 'ivory' : 'bronze',
          depth: 0.645 + 0.355 * facing,
        });
      }
    }
  }
  return { surface, nearRing, farRing, radius };
}

function makeBackdrop(width: number, height: number, pitchX: number, pitchY: number): Cell[] {
  const symbols = ['.', ':', '.', '-', '+', '~'];
  const cells: Cell[] = [];
  const columns = Math.max(1, Math.round(width / pitchX));
  const rows = Math.max(1, Math.round(height / pitchY));
  for (let row = 0; row < rows; row++) {
    const v = (row + 0.5) / rows;
    const y = v * height;
    for (let column = 0; column < columns; column++) {
      const u = (column + 0.5) / columns;
      const x = u * width;
      const seed = (Math.imul(column + 3, 59365217) ^ Math.imul(row + 71, 83995403)) >>> 0;
      const lane = v - (0.47 + 0.23 * Math.cos(u * 5.4 - 0.9));
      const dust = bell(lane / 0.14) * 0.48 + bell((lane + 0.25) / 0.10) * 0.22;
      const margin = 0.13 * (bell(v / 0.11) + bell((1 - v) / 0.13));
      const underCopy = (0.57 + u * 0.43);
      if (seed % 101 / 101 > 0.11 + dust + margin) continue;
      cells.push({
        x, y, light: (0.043 + dust * 0.21 + margin * 0.24) * underCopy,
        tone: seed % 5 === 0 ? 'bronze' : 'blue',
        variation: 0,
        depth: 0.13 + dust * 0.08,
        glyph: symbols[seed % symbols.length],
      });
    }
  }
  return cells;
}

function makeGreetingCells(greeting: HTMLElement, origin: DOMRect, context: CanvasRenderingContext2D): Cell[] {
  const style = getComputedStyle(greeting);
  const bounds = greeting.getBoundingClientRect();
  const font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
  const tracking = Number.parseFloat(style.letterSpacing) || 0;
  let x = bounds.left - origin.left;
  const y = bounds.top - origin.top + bounds.height / 2;
  const cells: Cell[] = [];
  context.font = font;
  for (const glyph of greeting.textContent?.trim() ?? '') {
    const advance = context.measureText(glyph).width;
    if (glyph !== ' ') {
      cells.push({
        x: x + advance / 2,
        y,
        light: 0.85,
        tone: 'bronze',
        variation: 0,
        glyph,
        font,
      });
    }
    x += advance + tracking;
  }
  return cells;
}

function mountScene() {
  const scene = document.querySelector<HTMLElement>('[data-hero-ascii]');
  const canvas = scene?.querySelector('canvas');
  const context = canvas?.getContext('2d');
  const artwork = scene?.querySelector<HTMLElement>('[data-ascii-artwork]');
  const heading = scene?.querySelector<HTMLElement>('[data-ascii-heading]');
  const greeting = heading?.querySelector<HTMLElement>('[data-ascii-greeting]');
  if (!scene || !canvas || !context || !artwork || !heading || !greeting || scene === currentScene) return;
  currentScene = scene;

  const listeners = new AbortController();
  const { signal } = listeners;
  let cells: Cell[] = [];
  let planet: ReturnType<typeof makeSceneCells> | undefined;
  let centerX = 0;
  let centerY = 0;
  let target: View = { x: 0, y: 0, light: 0, tiltX: 0, tiltY: 0, bank: 0 };
  let view: View = { ...target };
  let width = 0;
  let height = 0;
  let frame = 0;
  let previousFrame = 0;
  let focusRadius = 80;
  let gridFont = '';
  let touchId: number | null = null;
  let afterglow = 0;
  let deviceTilt: Tilt | null = null;

  function render() {
    if (!context || !planet) return;
    const ctx = context;
    ctx.clearRect(0, 0, width, height);
    ctx.font = gridFont;
    let font = gridFont;
    const radiusSquared = focusRadius * focusRadius;
    const moveX = view.tiltX;
    const moveY = view.tiltY;
    const cx = centerX + limbDepth * moveX;
    const cy = centerY + limbDepth * moveY;
    const { radius, surface, nearRing, farRing } = planet;
    const tiltRadius = Math.max(radius, 40);
    const angle = orbitAngle + view.bank + (moveX * orbitCos + moveY * orbitSin) * 0.33 / tiltRadius;
    const pitch = orbitPitch + (-moveX * orbitSin + moveY * orbitCos) * 0.38 / tiltRadius;
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    const bankCos = Math.cos(view.bank);
    const bankSin = Math.sin(view.bank);

    function draw(cell: Cell, x: number, y: number) {
      const depth = cell.depth ?? 0;
      const dx = x - view.x;
      const dy = y - view.y;
      const falloff = Math.max(0, 1 - (dx * dx + dy * dy) / radiusSquared);
      const reveal = depth > 0 ? falloff * falloff * view.light : 0;
      const light = clamp(cell.light + reveal * (0.14 + depth * 0.15));
      const group = glyphs[Math.min(glyphs.length - 1, Math.floor(light * glyphs.length))];
      const nextFont = cell.font ?? gridFont;
      if (nextFont !== font) {
        ctx.font = nextFont;
        font = nextFont;
      }
      ctx.globalAlpha = Math.pow(light, 0.72);
      ctx.fillStyle = colors[cell.tone];
      ctx.fillText(cell.glyph ?? group[cell.variation % group.length], x, y);
    }
    // The same orthographic projection positions the two halves and their occlusion mask.
    function drawRing(points: Cell[]) {
      for (const point of points) {
        const projectedY = point.y * pitch;
        draw(point, cx + point.x * cos - projectedY * sin, cy + point.x * sin + projectedY * cos);
      }
    }

    for (const cell of cells) {
      draw(cell, cell.x + moveX * (cell.depth ?? 0), cell.y + moveY * (cell.depth ?? 0));
    }
    // All planet glyphs use this font. save/restore below only scopes the clip.
    ctx.font = gridFont;
    font = gridFont;
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, width, height);
    ctx.moveTo(cx + radius, cy);
    ctx.arc(cx, cy, radius, 0, 2 * Math.PI);
    ctx.clip('evenodd');
    drawRing(farRing);
    ctx.restore();

    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, width, height);
    const outer = outerRadius * radius;
    const inner = innerRadius * radius;
    ctx.moveTo(cx + outer * cos, cy + outer * sin);
    ctx.ellipse(cx, cy, outer, outer * pitch, angle, 0, Math.PI);
    ctx.lineTo(cx - inner * cos, cy - inner * sin);
    ctx.ellipse(cx, cy, inner, inner * pitch, angle, Math.PI, 0, true);
    ctx.closePath();
    ctx.clip('evenodd');
    for (const cell of surface) {
      const depthFromLimb = (cell.depth ?? 0) - limbDepth;
      const x = cell.x + moveX * depthFromLimb;
      const y = cell.y + moveY * depthFromLimb;
      draw(cell, cx + x * bankCos - y * bankSin, cy + x * bankSin + y * bankCos);
    }
    ctx.restore();
    drawRing(nearRing);
    ctx.globalAlpha = 1;
  }

  function animate(now: number) {
    frame = 0;
    // Small sensor updates can arrive faster than the glyphs need repainting.
    if (deviceTilt && !target.light && view.light < 0.008 && previousFrame && now - previousFrame < 32) {
      frame = requestAnimationFrame(animate);
      return;
    }
    const elapsed = previousFrame ? Math.min(48, now - previousFrame) : 16;
    const tracking = 1 - Math.exp(-elapsed / 68);
    const depthTracking = 1 - Math.exp(-elapsed / 104);
    view.x += (target.x - view.x) * tracking;
    view.y += (target.y - view.y) * tracking;
    view.light += (target.light - view.light) * depthTracking;
    view.tiltX += (target.tiltX - view.tiltX) * depthTracking;
    view.tiltY += (target.tiltY - view.tiltY) * depthTracking;
    view.bank += (target.bank - view.bank) * depthTracking;

    const moving = Math.abs(target.light - view.light) > 0.008
      || Math.abs(target.tiltX - view.tiltX) > 0.04
      || Math.abs(target.tiltY - view.tiltY) > 0.028
      || Math.abs(target.bank - view.bank) > 0.0003
      || (target.light > 0 && Math.hypot(target.x - view.x, target.y - view.y) > 0.3);
    if (moving) {
      previousFrame = now;
      frame = requestAnimationFrame(animate);
    } else {
      previousFrame = 0;
      view = { ...target };
    }
    render();
  }

  function resetView() {
    window.clearTimeout(afterglow);
    touchId = null;
    cancelAnimationFrame(frame);
    frame = 0;
    previousFrame = 0;
    target = { ...target, light: 0, tiltX: deviceTilt?.x ?? 0, tiltY: deviceTilt?.y ?? 0, bank: deviceTilt?.bank ?? 0 };
    view = { ...target };
  }

  function settle() {
    resetView();
    render();
  }

  function prepareScene() {
    if (!scene || !canvas || !context || !artwork || !greeting) return;
    const bounds = scene.getBoundingClientRect();
    const orbit = artwork.getBoundingClientRect();
    width = bounds.width;
    height = bounds.height;
    if (!width || !height || !orbit.width || !orbit.height) return;
    const density = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.ceil(width * density);
    canvas.height = Math.ceil(height * density);
    context.setTransform(density, 0, 0, density, 0, 0);
    const fontSize = Math.max(6.7, Math.min(9.4, orbit.width / 65));
    const pitchX = fontSize * 0.69;
    const pitchY = fontSize * 0.98;
    focusRadius = Math.max(60, Math.min(119, orbit.width * 0.23));
    gridFont = `500 ${fontSize}px ui-monospace, Consolas, monospace`;
    context.textAlign = 'center';
    context.textBaseline = 'middle';
    planet = makeSceneCells(orbit.width, orbit.height, pitchX, pitchY);
    centerX = orbit.left - bounds.left + orbit.width * 0.51;
    centerY = orbit.top - bounds.top + orbit.height * 0.53;
    const backdropCells = makeBackdrop(width, height, pitchX, pitchY);
    const greetingCells = makeGreetingCells(greeting, bounds, context);
    cells = [...backdropCells, ...greetingCells];
    settle();
    scene.toggleAttribute('data-ascii-ready', greetingCells.length > 0);
  }

  const observer = new ResizeObserver(prepareScene);
  observer.observe(scene);
  observer.observe(artwork);
  observer.observe(heading);
  document.fonts.addEventListener('loadingdone', prepareScene, { signal });

  function illuminate(event: PointerEvent) {
    if (!scene || !motion.matches || !cells.length) return;
    window.clearTimeout(afterglow);
    const bounds = scene.getBoundingClientRect();
    const x = event.clientX - bounds.left;
    // Keep part of the lit area visible above the fingertip.
    const y = event.clientY - bounds.top - (event.pointerType === 'touch' ? 16 : 0);
    if (view.light < 0.02) view = { ...view, x, y };
    target = {
      x,
      y,
      light: 1,
      tiltX: deviceTilt?.x ?? ((clamp(x / width) * 2 - 1) * 5),
      tiltY: deviceTilt?.y ?? ((clamp(y / height) * 2 - 1) * 3.5),
      bank: deviceTilt?.bank ?? 0,
    };
    if (!frame) frame = requestAnimationFrame(animate);
  }

  function fade() {
    if (!target.light) return;
    target = { ...target, light: 0, tiltX: deviceTilt?.x ?? 0, tiltY: deviceTilt?.y ?? 0 };
    if (!frame) frame = requestAnimationFrame(animate);
  }

  function releaseTouch(event: PointerEvent) {
    if (event.pointerId !== touchId) return;
    touchId = null;
    // Native scrolling cancels the pointer. Finish the glint as the page moves.
    target.x += 18 * orbitCos;
    target.y += 18 * orbitSin;
    if (!frame) frame = requestAnimationFrame(animate);
    afterglow = window.setTimeout(fade, 280);
  }

  scene.addEventListener('pointerdown', (event) => {
    if (event.pointerType !== 'touch' || !event.isPrimary || !motion.matches || !cells.length) return;
    if (event.target instanceof Element && event.target.closest('a, button')) return;
    touchId = event.pointerId;
    illuminate(event);
  }, { signal, passive: true });
  scene.addEventListener('pointermove', (event) => {
    if (event.pointerType === 'touch' ? event.pointerId === touchId : hover.matches && touchId === null) {
      illuminate(event);
    }
  }, { signal, passive: true });
  scene.addEventListener('pointerleave', (event) => {
    if (event.pointerType !== 'touch' && touchId === null) fade();
  }, { signal });
  scene.addEventListener('pointerup', releaseTouch, { signal, passive: true });
  scene.addEventListener('pointercancel', releaseTouch, { signal, passive: true });

  bindDeviceTilt(artwork, motion, signal, (tilt, suspended) => {
    // Scale with the artwork so the orbit has room to swing on narrow phones.
    const travel = Math.min(44, (planet?.radius ?? 0) * 0.55);
    deviceTilt = tilt && { x: tilt.x * travel, y: tilt.y * travel * 0.78, bank: tilt.bank * 0.13 };
    target.tiltX = deviceTilt?.x ?? 0;
    target.tiltY = deviceTilt?.y ?? 0;
    target.bank = deviceTilt?.bank ?? 0;
    if (suspended || document.hidden) resetView();
    else if (!motion.matches) settle();
    else if (!signal.aborted && !frame) frame = requestAnimationFrame(animate);
  });
  motion.addEventListener('change', settle, { signal });
  hover.addEventListener('change', settle, { signal });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) resetView();
    else render();
  }, { signal });

  document.addEventListener('astro:before-swap', () => {
    listeners.abort();
    observer.disconnect();
    window.clearTimeout(afterglow);
    cancelAnimationFrame(frame);
    currentScene = null;
  }, { signal, once: true });
}

mountScene();
document.addEventListener('astro:page-load', mountScene);
