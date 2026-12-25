export {};

type Cell = {
  x: number;
  y: number;
  light: number;
  tone: 'bronze' | 'blue';
  depth: number;
  glyph: string;
};

const motion = window.matchMedia('(prefers-reduced-motion: no-preference) and (forced-colors: none)');
const colors = { bronze: '#f3c78a', blue: '#9bc8f7' };
let currentScene: HTMLElement | null = null;

function bell(distance: number) {
  return Math.exp(-distance * distance);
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
      const underCopy = 0.57 + u * 0.43;
      if (seed % 101 / 101 > 0.11 + dust + margin) continue;
      cells.push({
        x, y, light: (0.043 + dust * 0.21 + margin * 0.24) * underCopy,
        tone: seed % 5 === 0 ? 'bronze' : 'blue',
        depth: 0.13 + dust * 0.08,
        glyph: symbols[seed % symbols.length],
      });
    }
  }
  return cells;
}

function mountScene() {
  const scene = document.querySelector<HTMLElement>('[data-hero-ascii]');
  const canvas = scene?.querySelector('canvas');
  const ctx = canvas?.getContext('2d');
  if (!scene || !canvas || !ctx || currentScene === scene) return;
  currentScene = scene;
  const controller = new AbortController();
  const { signal } = controller;
  let cells: Cell[] = [];
  let width = 0, height = 0, radius = 0;
  let x = 0, y = 0, targetX = 0, targetY = 0;
  let light = 0, target = 0, frame = 0, last = 0, afterglow = 0;
  let touch: number | null = null;

  function draw() {
    if (!ctx) return;
    ctx.clearRect(0, 0, width, height);
    for (const cell of cells) {
      const distance = ((cell.x - x) ** 2 + (cell.y - y) ** 2) / (radius * radius);
      const boost = Math.max(0, 1 - distance) ** 2 * light;
      ctx.fillStyle = colors[cell.tone];
      ctx.globalAlpha = Math.pow(cell.light + boost * (0.14 + cell.depth * 0.15), 0.72);
      ctx.fillText(cell.glyph, cell.x, cell.y);
    }
  }

  function animate(now: number) {
    const elapsed = last ? Math.min(48, now - last) : 16;
    const follow = 1 - Math.exp(-elapsed / 68);
    x += (targetX - x) * follow;
    y += (targetY - y) * follow;
    light += (target - light) * (1 - Math.exp(-elapsed / 104));
    if (Math.abs(target - light) > 0.008 || (target && Math.hypot(targetX - x, targetY - y) > 0.3)) {
      last = now;
      frame = requestAnimationFrame(animate);
    } else {
      frame = last = 0;
      light = target;
    }
    draw();
  }

  function reset() {
    window.clearTimeout(afterglow);
    cancelAnimationFrame(frame);
    frame = last = light = target = 0;
    touch = null;
    if (!document.hidden) draw();
  }

  const observer = new ResizeObserver(() => {
    const bounds = scene.getBoundingClientRect();
    width = bounds.width;
    height = bounds.height;
    if (!width || !height) return;
    const density = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.ceil(width * density);
    canvas.height = Math.ceil(height * density);
    ctx.setTransform(density, 0, 0, density, 0, 0);
    const size = Math.max(6.7, Math.min(9.4, width / 131));
    ctx.font = '500 ' + size + 'px ui-monospace, Consolas, monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    radius = Math.max(60, Math.min(119, width * 0.12));
    cells = makeBackdrop(width, height, size * 0.69, size * 0.98);
    reset();
    scene.toggleAttribute('data-ascii-ready', true);
  });
  observer.observe(scene);

  function illuminate(event: PointerEvent) {
    if (!scene || !event.isPrimary || !motion.matches || !cells.length) return;
    if (event.pointerType === 'touch' && event.pointerId !== touch) return;
    const bounds = scene.getBoundingClientRect();
    window.clearTimeout(afterglow);
    targetX = event.clientX - bounds.left;
    targetY = event.clientY - bounds.top - (event.pointerType === 'touch' ? 16 : 0);
    if (light < 0.02) {
      x = targetX;
      y = targetY;
    }
    target = 1;
    if (!frame) frame = requestAnimationFrame(animate);
  }

  function fade() {
    if (!target) return;
    target = 0;
    if (!frame) frame = requestAnimationFrame(animate);
  }

  function release(event: PointerEvent) {
    if (event.pointerId !== touch) return;
    touch = null;
    if (event.type === 'pointercancel') fade();
    else afterglow = window.setTimeout(fade, 280);
  }

  scene.addEventListener('pointerdown', (event) => {
    if (!event.isPrimary || event.pointerType !== 'touch' || !motion.matches) return;
    if (event.target instanceof Element && event.target.closest('a,button')) return;
    touch = event.pointerId;
    illuminate(event);
  }, { signal, passive: true });
  scene.addEventListener('pointermove', illuminate, { signal, passive: true });
  scene.addEventListener('pointerleave', (event) => {
    if (event.pointerType !== 'touch') fade();
  }, { signal });
  scene.addEventListener('pointerup', release, { signal, passive: true });
  scene.addEventListener('pointercancel', release, { signal, passive: true });
  motion.addEventListener('change', reset, { signal });
  document.addEventListener('visibilitychange', reset, { signal });
  document.addEventListener('astro:before-swap', () => {
    controller.abort();
    observer.disconnect();
    window.clearTimeout(afterglow);
    cancelAnimationFrame(frame);
    currentScene = null;
  }, { signal, once: true });
}

mountScene();
document.addEventListener('astro:page-load', mountScene);
