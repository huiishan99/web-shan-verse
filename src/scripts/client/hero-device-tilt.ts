export interface Tilt {
  x: number;
  y: number;
  bank: number;
}

const neutral: Tilt = { x: 0, y: 0, bank: 0 };

function scaleTilt(sine: number) {
  // Give small tilts a clear response and smoothly level off at about 16°.
  const travel = Math.min(1, Math.max(0, Math.abs(sine) - 0.01) / 0.27);
  return Math.sign(sine) * travel * (2 - travel);
}

export function bindDeviceTilt(
  art: HTMLElement,
  motion: MediaQueryList,
  signal: AbortSignal,
  update: (tilt: Tilt | null, suspended?: boolean) => void,
) {
  const button = art.querySelector<HTMLButtonElement>('[data-ascii-tilt]');
  const status = art.querySelector<HTMLElement>('[data-tilt-status]');
  if (!button || !status || !isSecureContext || !navigator.maxTouchPoints
    || typeof DeviceOrientationEvent === 'undefined') return;
  const control = button;
  const notice = status;
  let enabled = false;
  let requesting = false;
  let attempt = 0;
  let inView = false;
  let listening = false;
  let timeout = 0;
  let baseline: DOMMatrix | undefined;
  let hadHeading = false;
  let lastAngle = 0;
  let lastTilt = neutral;

  function onSample({ alpha, beta, gamma }: DeviceOrientationEvent) {
    if (beta === null || gamma === null || !Number.isFinite(beta) || !Number.isFinite(gamma)) return;
    const angle = screen.orientation?.angle ?? (window as Window & { orientation?: number }).orientation ?? 0;
    // Z-X-Y is the sensor's rotation order. The relative screen normal stays
    // continuous across Euler angle wrap and works even when held upright.
    const hasHeading = alpha !== null && Number.isFinite(alpha);
    const heading = hasHeading ? alpha : 0;
    const pose = new DOMMatrix().rotateSelf(0, 0, heading).rotateSelf(beta, 0, 0).rotateSelf(0, gamma, 0);
    if (!baseline || angle !== lastAngle || hasHeading !== hadHeading) {
      window.clearTimeout(timeout);
      baseline = pose.inverse();
      lastAngle = angle;
      hadHeading = hasHeading;
      lastTilt = neutral;
      control.removeAttribute('aria-busy');
      control.setAttribute('aria-pressed', 'true');
      update(lastTilt);
      return;
    }
    const relative = baseline.multiply(pose);
    const degrees = angle * Math.PI / 180;
    const cos = Math.cos(degrees);
    const sin = Math.sin(degrees);
    const x = scaleTilt(relative.m31 * cos - relative.m32 * sin);
    const y = scaleTilt(-relative.m31 * sin - relative.m32 * cos);
    // Rolling the phone like a steering wheel leaves its screen normal unchanged.
    // The skew of the screen-plane rotation measures that wrist motion in either orientation.
    const bank = scaleTilt((relative.m12 - relative.m21) * 0.5);
    const atRest = x === 0 && y === 0 && bank === 0;
    if (atRest) {
      if (lastTilt === neutral) return;
      lastTilt = neutral;
    } else {
      if (Math.max(Math.abs(x - lastTilt.x), Math.abs(y - lastTilt.y), Math.abs(bank - lastTilt.bank)) < 0.012) return;
      lastTilt = { x, y, bank };
    }
    update(lastTilt);
  }

  function syncListening() {
    const active = enabled && inView && !document.hidden;
    if (listening === active) return;
    listening = active;
    baseline = undefined;
    if (active) {
      update(neutral);
      window.addEventListener('deviceorientation', onSample, { passive: true });
      timeout = window.setTimeout(() => disable(control.dataset.unavailable), 3000);
    } else {
      window.removeEventListener('deviceorientation', onSample);
      window.clearTimeout(timeout);
      update(null, !inView || document.hidden || signal.aborted);
    }
  }

  function disable(message = '') {
    attempt++;
    requesting = false;
    enabled = false;
    control.removeAttribute('aria-busy');
    control.setAttribute('aria-pressed', 'false');
    notice.textContent = message;
    syncListening();
  }

  control.hidden = !motion.matches;
  control.addEventListener('click', async () => {
    if (enabled) return disable();
    if (requesting || !motion.matches) return;
    const token = ++attempt;
    requesting = true;
    control.setAttribute('aria-busy', 'true');
    notice.textContent = '';
    const sensor = DeviceOrientationEvent as typeof DeviceOrientationEvent & {
      requestPermission?: () => Promise<PermissionState>;
    };
    try {
      // WebKit needs this call inside the original user gesture.
      const permission = sensor.requestPermission ? await sensor.requestPermission() : 'granted';
      if (signal.aborted || token !== attempt) return;
      if (permission !== 'granted') return disable(control.dataset.denied);
      requesting = false;
      enabled = true;
      syncListening();
    } catch {
      if (!signal.aborted && token === attempt) disable(control.dataset.unavailable);
    }
  }, { signal });

  const observer = new IntersectionObserver(([entry]) => {
    inView = entry.isIntersecting;
    syncListening();
  });
  observer.observe(art);
  const recenterOnRotation = () => {
    if (!listening) return;
    baseline = undefined;
    update(neutral);
  };
  if (screen.orientation) {
    screen.orientation.addEventListener('change', recenterOnRotation, { signal });
  } else {
    window.addEventListener('orientationchange', recenterOnRotation, { signal });
  }
  document.addEventListener('visibilitychange', syncListening, { signal });
  motion.addEventListener('change', () => {
    control.hidden = !motion.matches;
    if (!motion.matches) disable();
  }, { signal });
  signal.addEventListener('abort', () => {
    observer.disconnect();
    disable();
  }, { once: true });
}
