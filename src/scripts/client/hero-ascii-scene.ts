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
  tiltX: number;
  tiltY: number;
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
const motion = window.matchMedia('(any-hover: hover) and (any-pointer: fine) and (prefers-reduced-motion: no-preference)');
let currentScene: HTMLElement | null = null;

function clamp(value: number) {
  return Math.max(0, Math.min(1, value));
}

function bell(distance: number) {
  return Math.exp(-distance * distance);
}

function sampleScene(x: number, y: number): Shade | undefined {
  const along = x * orbitCos + y * orbitSin;
  const across = -x * orbitSin + y * orbitCos;
  const distance = Math.hypot(x, y);
  const surfaceDepth = distance < 1 ? Math.sqrt(1 - distance * distance) : 0;
  const orbitRadius = Math.hypot(along, across / orbitPitch);
  const diskDepth = across * 2.22;

  // The near half of the rings crosses the globe; the globe hides the far half.
  if (orbitRadius > 1.16 && orbitRadius < 2.08 && (distance >= 1 || diskDepth > surfaceDepth)) {
    const rings = 0.65 * bell((orbitRadius - 1.41) / 0.22)
      + 0.58 * bell((orbitRadius - 1.75) / 0.105)
      + 0.28 * bell((orbitRadius - 1.94) / 0.07);
    const divisions = 1 - 0.9 * bell((orbitRadius - 1.59) / 0.036);
    const threads = 0.82 + 0.18 * Math.sin(orbitRadius * 132);
    const illumination = 1.05 - 0.12 * along + 0.14 * Math.sign(diskDepth);
    return {
      light: rings * divisions * threads * illumination,
      tone: orbitRadius > 1.82 ? 'blue' : orbitRadius > 1.62 ? 'ivory' : 'bronze',
      depth: diskDepth > 0 ? 1 : 0.29,
    };
  }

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
      depth: 0.48 + surfaceDepth * 0.14,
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

function makeSceneCells(width: number, height: number, pitchX: number, pitchY: number): Cell[] {
  const radius = Math.min(width * 0.228, height * 0.323);
  const cells: Cell[] = [];
  for (let row = 0; (row + 0.5) * pitchY < height; row++) {
    const y = (row + 0.5) * pitchY;
    for (let column = 0; (column + 0.5) * pitchX < width; column++) {
      const x = (column + 0.5) * pitchX;
      const seed = (Math.imul(column + 31, 73856093) ^ Math.imul(row + 19, 19349663)) >>> 0;
      const variation = seed % 17;
      const sample = sampleScene((x - width * 0.51) / radius, (y - height * 0.53) / radius);
      if (sample && sample.light > 0.035) {
        cells.push({ x, y, ...sample, variation });
      }
    }
  }
  return cells;
}

function makeBackdrop(width: number, height: number, pitchX: number, pitchY: number): Cell[] {
  const symbols = ['.', ':', '.', '-', '+', '~'];
  const cells: Cell[] = [];
  const inset = 10;
  const columns = Math.max(2, Math.round((width - inset * 2) / pitchX));
  const rows = Math.max(2, Math.round((height - inset * 2) / pitchY));
  for (let row = 0; row <= rows; row++) {
    const v = row / rows;
    const y = inset + v * (height - inset * 2);
    for (let column = 0; column <= columns; column++) {
      const u = column / columns;
      const x = inset + u * (width - inset * 2);
      const horizontal = row === 0 || row === rows;
      const vertical = column === 0 || column === columns;
      if (horizontal || vertical) {
        cells.push({
          x, y, tone: 'bronze', variation: 0,
          glyph: horizontal && vertical ? '+' : horizontal ? '-' : '|',
          light: horizontal && vertical ? 0.71 : 0.145,
        });
        continue;
      }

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
  let target: View = { x: 0, y: 0, light: 0, tiltX: 0, tiltY: 0 };
  let view: View = { ...target };
  let width = 0;
  let height = 0;
  let frame = 0;
  let previousFrame = 0;
  let focusRadius = 80;
  let gridFont = '';

  function render() {
    if (!context) return;
    context.clearRect(0, 0, width, height);
    context.font = gridFont;
    let font = gridFont;
    const radiusSquared = focusRadius * focusRadius;
    for (const cell of cells) {
      const depth = cell.depth ?? 0;
      const x = cell.x + view.tiltX * depth * 5;
      const y = cell.y + view.tiltY * depth * 3.5;
      const dx = x - view.x;
      const dy = y - view.y;
      const falloff = Math.max(0, 1 - (dx * dx + dy * dy) / radiusSquared);
      const reveal = depth > 0 ? falloff * falloff * view.light : 0;
      const light = clamp(cell.light + reveal * (0.14 + depth * 0.15));
      const group = glyphs[Math.min(glyphs.length - 1, Math.floor(light * glyphs.length))];
      const nextFont = cell.font ?? gridFont;
      if (nextFont !== font) {
        context.font = nextFont;
        font = nextFont;
      }
      context.globalAlpha = Math.pow(light, 0.72);
      context.fillStyle = colors[cell.tone];
      context.fillText(cell.glyph ?? group[cell.variation % group.length], x, y);
    }
    context.globalAlpha = 1;
  }

  function animate(now: number) {
    frame = 0;
    const elapsed = previousFrame ? Math.min(48, now - previousFrame) : 16;
    const tracking = 1 - Math.exp(-elapsed / 68);
    const depthTracking = 1 - Math.exp(-elapsed / 104);
    view.x += (target.x - view.x) * tracking;
    view.y += (target.y - view.y) * tracking;
    view.light += (target.light - view.light) * depthTracking;
    view.tiltX += (target.tiltX - view.tiltX) * depthTracking;
    view.tiltY += (target.tiltY - view.tiltY) * depthTracking;

    const moving = Math.abs(target.light - view.light) > 0.008
      || Math.abs(target.tiltX - view.tiltX) > 0.008
      || Math.abs(target.tiltY - view.tiltY) > 0.008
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

  function settle() {
    cancelAnimationFrame(frame);
    frame = 0;
    previousFrame = 0;
    target = { ...target, light: 0, tiltX: 0, tiltY: 0 };
    view = { ...target };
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
    const orbitCells = makeSceneCells(orbit.width, orbit.height, pitchX, pitchY);
    for (const cell of orbitCells) {
      cell.x += orbit.left - bounds.left;
      cell.y += orbit.top - bounds.top;
    }
    const frameCells = makeBackdrop(width, height, pitchX, pitchY);
    const greetingCells = makeGreetingCells(greeting, bounds, context);
    cells = [...frameCells, ...orbitCells, ...greetingCells];
    settle();
    scene.toggleAttribute('data-ascii-ready', greetingCells.length > 0);
  }

  const observer = new ResizeObserver(prepareScene);
  observer.observe(scene);
  observer.observe(artwork);
  observer.observe(heading);
  document.fonts.addEventListener('loadingdone', prepareScene, { signal });

  function trackPointer(event: PointerEvent) {
    if (!scene) return;
    if (!motion.matches || event.pointerType === 'touch' || !cells.length) return;
    const bounds = scene.getBoundingClientRect();
    const x = event.clientX - bounds.left;
    const y = event.clientY - bounds.top;
    if (target.light === 0 && view.light < 0.02) view = { ...view, x, y };
    target = {
      x,
      y,
      light: 1,
      tiltX: clamp(x / width) * 2 - 1,
      tiltY: clamp(y / height) * 2 - 1,
    };
    if (!frame) frame = requestAnimationFrame(animate);
  }

  scene.addEventListener('pointermove', trackPointer, { signal, passive: true });
  scene.addEventListener('pointerleave', () => {
    if (!target.light) return;
    target = { ...target, light: 0, tiltX: 0, tiltY: 0 };
    if (!frame) frame = requestAnimationFrame(animate);
  }, { signal });

  motion.addEventListener('change', settle, { signal });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) settle();
  }, { signal });

  document.addEventListener('astro:before-swap', () => {
    listeners.abort();
    observer.disconnect();
    cancelAnimationFrame(frame);
    currentScene = null;
  }, { signal, once: true });
}

mountScene();
document.addEventListener('astro:page-load', mountScene);
