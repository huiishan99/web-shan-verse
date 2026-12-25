// The homepage coastline and the Journey markers share one orthographic view.
const radians = Math.PI / 180;
const longitude = 120 * radians;
const north = Math.sin(22 * radians);
const equator = Math.cos(22 * radians);
const cos = Math.cos(-0.085);
const sin = Math.sin(-0.085);
const radius = 416;
const cx = 263;
const cy = 211;
const round = (number: number) => Math.round(number * 10) / 10;

export function projectPlace(lon: number, lat: number) {
  const delta = lon * radians - longitude;
  const latitude = lat * radians;
  const x = Math.cos(latitude) * Math.sin(delta);
  const y = north * Math.cos(latitude) * Math.cos(delta) - equator * Math.sin(latitude);
  return {
    x: round(cx + radius * (x * cos - y * sin)),
    y: round(cy + radius * (x * sin + y * cos)),
  };
}

// Map a dot back to normalized coordinates on the equirectangular Earth texture.
export function textureCoordinates(x: number, y: number) {
  const east = ((x - cx) * cos + (y - cy) * sin) / radius;
  const south = ((y - cy) * cos - (x - cx) * sin) / radius;
  const depth = Math.sqrt(1 - east * east - south * south);
  const lat = Math.asin(north * depth - equator * south);
  const lon = longitude + Math.atan2(east, equator * depth + north * south);
  return { u: 0.5 + lon / (2 * Math.PI), v: 0.5 - lat / Math.PI };
}
