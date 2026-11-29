/** Satellite imagery (Esri World Imagery, no labels or road overlay, so only the scenario's own roads show) under the ecosystem fleet map. The story's km plane is anchored on Bengaluru (km 0,0 = top-left,
 *  y south); tiles are placed with the same projection, so they zoom and pan with the glyphs.
 *  ponytail: equirectangular km ↔ lat/lon (fine at city scale); a real geo projection if the plane ever spans a country. */
import { projX, projY, type Projection } from './projection';

const CENTER: readonly [number, number] = [12.9716, 77.5946]; // Bengaluru
const KM_LAT = 110.574;
const kmLon = (lat: number) => 111.32 * Math.cos((lat * Math.PI) / 180);
const tileLon = (x: number, z: number) => (x / 2 ** z) * 360 - 180;
const tileLat = (y: number, z: number) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / 2 ** z))) * 180) / Math.PI;
const lonTile = (lon: number, z: number) => Math.floor(((lon + 180) / 360) * 2 ** z);
const latTile = (lat: number, z: number) => {
  const r = (lat * Math.PI) / 180;
  return Math.floor(((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * 2 ** z);
};

export function OsmUnderlay({ p, widthKm, heightKm, streets = false }: { p: Projection; widthKm: number; heightKm: number; streets?: boolean }) {
  const lat0 = CENTER[0] + heightKm / 2 / KM_LAT;
  const lon0 = CENTER[1] - widthKm / 2 / kmLon(CENTER[0]);
  const toX = (lon: number) => projX(p, (lon - lon0) * kmLon(CENTER[0]));
  const toY = (lat: number) => projY(p, (lat0 - lat) * KM_LAT);
  // zoom whose 256 px tile roughly matches the current px-per-km
  const mPerPx = 1000 / p.scale;
  const z = Math.max(4, Math.min(17, Math.round(Math.log2((156543.03 * Math.cos((CENTER[0] * Math.PI) / 180)) / mPerPx))));
  // visible area in lat/lon (screen box → km → degrees), clamped to a generous margin around the plane
  const kmL = (0 - p.ox) / p.scale, kmR = (p.width - p.ox) / p.scale, kmT = (0 - p.oy) / p.scale, kmB = (p.height - p.oy) / p.scale;
  const west = lon0 + kmL / kmLon(CENTER[0]), east = lon0 + kmR / kmLon(CENTER[0]);
  const north = lat0 - kmT / KM_LAT, south = lat0 - kmB / KM_LAT;
  const tx0 = lonTile(west, z), tx1 = lonTile(east, z), ty0 = latTile(north, z), ty1 = latTile(south, z);
  if ((tx1 - tx0 + 1) * (ty1 - ty0 + 1) > 400) return null; // never flood the tile server
  const tiles = [];
  for (let x = tx0; x <= tx1; x++)
    for (let y = ty0; y <= ty1; y++) {
      const l = toX(tileLon(x, z)), r = toX(tileLon(x + 1, z)), t = toY(tileLat(y, z)), b = toY(tileLat(y + 1, z));
      tiles.push(<image key={`${z}/${x}/${y}`} href={streets ? `https://tile.openstreetmap.org/${z}/${x}/${y}.png` : `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${z}/${y}/${x}`} x={l} y={t} width={r - l + 0.5} height={b - t + 0.5} preserveAspectRatio="none" />);
    }
  return (
    <g pointerEvents="none">
      <g opacity={streets ? 0.7 : 0.6} style={{ filter: streets ? 'invert(1) hue-rotate(180deg) brightness(0.8) contrast(0.9)' : 'grayscale(0.35) brightness(0.55) contrast(1.05)' }}>{tiles}</g>
      <text x={p.width - 8} y={p.height - 6} textAnchor="end" fontSize={10} fill="#94a3b8">{streets ? '© OpenStreetMap contributors' : 'Imagery © Esri, Maxar, Earthstar Geographics'}</text>
    </g>
  );
}
