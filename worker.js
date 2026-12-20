// worker.js : génère le terrain en arrière-plan pour ne pas figer la page.
importScripts('terrain.js');
onmessage = e => {
  const t0 = performance.now();
  const t = new Terrain(e.data);
  const out = {
    size: t.size, params: t.params, hills: t.hills, riverLength: t.riverLength,
    grid: t.grid, minAlt: t.minAlt, maxAlt: t.maxAlt, waterArea: t.waterArea, ms: performance.now() - t0,
    alt: t.alt, water: t.water, depth: t.depth, slope: t.slope, distWater: t.distWater, humidity: t.humidity, flow: t.flow,
  };
  postMessage(out, [t.alt.buffer, t.water.buffer, t.depth.buffer, t.slope.buffer, t.distWater.buffer, t.humidity.buffer, t.flow.buffer]);
};
