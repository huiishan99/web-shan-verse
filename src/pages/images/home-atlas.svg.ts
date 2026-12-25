import type { APIRoute } from 'astro';
import sharp from 'sharp';
import { projectPlace, textureCoordinates } from '../../utils/home-atlas';

export const prerender = true;

function graticule() {
  let path = '';
  for (let lat = 0; lat <= 60; lat += 15) {
    for (let lon = 54; lon < 182; lon += 2) {
      const { x, y } = projectPlace(lon, lat);
      path += `${lon === 54 ? 'M' : 'L'}${x} ${y}`;
    }
  }
  for (let lon = 75; lon <= 165; lon += 15) {
    for (let lat = -19; lat <= 64; lat += 2) {
      const { x, y } = projectPlace(lon, lat);
      path += `${lat === -19 ? 'M' : 'L'}${x} ${y}`;
    }
  }
  return path;
}

// Render once at build time. The homepage never needs the full globe texture.
export const GET: APIRoute = async () => {
  const { data, info } = await sharp('public/images/earth-natural-muted-4096.jpg')
    .raw().toBuffer({ resolveWithObject: true });

  function landAt(x: number, y: number) {
    const { u, v } = textureCoordinates(x, y);
    const column = Math.floor(u * info.width) % info.width;
    const row = Math.floor(v * info.height);
    const index = (row * info.width + column) * info.channels;
    const green = data[index + 1];
    const blue = data[index + 2];
    if (green <= blue + 1 || green < 32) return 0;
    return Math.min(1, 0.34 + (green - 34) / 120);
  }

  // Seed the variations so the dot pattern stays the same across builds and locales.
  let seed = 17;
  const random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 2 ** 32;
  };
  const groups: string[] = Array(9).fill('');
  const step = 3.55;
  for (let row = 0; row * step < 420; row++) {
    for (let col = 0; col * step < 520; col++) {
      const x = Math.round(col * step * 10) / 10;
      const y = Math.round(row * step * 10) / 10;
      const land = landAt(x, y);
      if (!land) continue;
      const coast = !landAt(x + step, y) || !landAt(x - step, y)
        || !landAt(x, y + step) || !landAt(x, y - step);
      const tone = coast ? 6 + Math.floor(random() * 3) : Math.floor(1.3 + 3 * land + random() * 2);
      groups[tone] += `M${x} ${y}v.05`;
    }
  }

  const dots = groups.map((path, tone) => {
    const color = tone < 6 ? '#91b6d9' : '#c3d8e9';
    const opacity = (0.1 + tone * 0.071).toFixed(2);
    const width = (1.05 + tone * 0.115).toFixed(2);
    return `<path stroke="${color}" opacity="${opacity}" stroke-width="${width}" stroke-linecap="round" d="${path}"/>`;
  }).join('');
  return new Response(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 520 420" fill="none">
    <path d="${graticule()}" stroke="#9ab0ca" opacity=".21" stroke-width=".65" stroke-dasharray="2.1 4"/>
    ${dots}
  </svg>`, { headers: { 'Content-Type': 'image/svg+xml' } });
};
