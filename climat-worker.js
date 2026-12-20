// climat-worker.js : génère la planète et calcule son climat en arrière-plan.
importScripts('planete.js', 'climat.js', 'biomes.js');
onmessage = e => {
  const t0 = performance.now();
  const planet = new Planete(e.data.planet);
  const clim = Climat.simulate(planet, e.data.climat, (f, msg) => postMessage({ progress: f, msg }));
  const cls = Biomes.classify(planet, clim);
  const M = clim.monthly, tr = [];
  const flat = name => { const out = new Float32Array(12 * clim.N); for (let m = 0; m < 12; m++) out.set(M[name][m], m * clim.N); tr.push(out.buffer); return out; };
  const monthly = {}; for (const n of ['T', 'P', 'snowfall', 'PET', 'AET', 'runoff', 'soil', 'snow', 'U', 'V', 'pressure', 'cloud']) monthly[n] = flat(n);
  M.discharge = clim.dischargeMonthly; monthly.discharge = flat('discharge');
  const annual = clim.annual; for (const n in annual) tr.push(annual[n].buffer);
  tr.push(planet.elev.buffer, planet.ocean.buffer, clim.discharge.buffer, clim.downstream.buffer, clim.basin.buffer, cls.koppen.buffer, cls.holdridge.buffer, cls.whittaker.buffer);
  postMessage({
    done: true, ms: performance.now() - t0,
    planet: { W: planet.W, H: planet.H, radius: planet.radius, params: planet.params, lat: planet.lat, lon: planet.lon, area: planet.area, elev: planet.elev, ocean: planet.ocean, landFraction: planet.landFraction, maxElev: planet.maxElev, minElev: planet.minElev },
    clim: { W: clim.W, H: clim.H, N: clim.N, params: clim.params, phiH: clim.phiH, phiF: clim.phiF, decl: clim.decl, monthly, annual, discharge: clim.discharge, downstream: clim.downstream, basin: clim.basin },
    cls,
  }, tr);
};
