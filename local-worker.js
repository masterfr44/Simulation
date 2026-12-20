// local-worker.js : crée la carte locale d'un lieu de la planète et fait avancer le temps, en arrière-plan.
importScripts('terrain.js', 'environnement.js');
let terrain = null, env = null, lieu = null;

function etat() {
  const e = env, copy = a => Float32Array.from(a);
  const f = { temp: copy(e.temp), soil: new Float32Array(e.N), snow: copy(e.snow), water: copy(e.waterDepth), runoff: copy(e.runoff), light: copy(e.light) };
  for (let k = 0; k < e.N; k++) f.soil[k] = e.river[k] ? 1 : e.soil[k] / e.smax[k];
  return { fields: f, weather: e.weather, history: e.history.slice(-365) };
}
function post(msg) {
  const tr = Object.values(msg.fields).map(a => a.buffer);
  postMessage(msg, tr);
}

onmessage = ev => {
  const d = ev.data;
  if (d.type === 'init') {
    lieu = d.lieu;
    const t0 = performance.now();
    terrain = new Terrain(lieu.terrain);
    env = new Environnement(terrain, lieu, d.opts);
    const first = env.avancer();
    const alt = Float32Array.from(terrain.alt), water = Uint8Array.from(terrain.water), hum = Float32Array.from(terrain.humidity);
    postMessage({ type: 'terrain', size: terrain.size, alt, water, humidity: hum, minAlt: terrain.minAlt, maxAlt: terrain.maxAlt,
      n: env.n, cell: env.cell, smax: env.smax, river: env.river, hasRiver: env.hasRiver, ms: performance.now() - t0 }, [alt.buffer, water.buffer, hum.buffer]);
    post(Object.assign({ type: 'state' }, etat()));
  } else if (d.type === 'options') {
    env = new Environnement(terrain, lieu, d.opts);
    env.avancer();
    postMessage({ type: 'grid', n: env.n, cell: env.cell, smax: env.smax, river: env.river });
    post(Object.assign({ type: 'state' }, etat()));
  } else if (d.type === 'step') {
    const t0 = performance.now();
    for (let i = 0; i < d.count; i++) env.avancer();
    post(Object.assign({ type: 'state', ms: performance.now() - t0 }, etat()));
  }
};
