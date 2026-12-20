// environnement.js : les conditions de vie sur la carte locale, jour après jour (aucun affichage ici).
//
// La carte locale (terrain.js) est placée sur la planète (Biomes.lieuLocal). Ce module prend le
// climat du lieu (12 mois calculés par climat.js) et calcule, case par case :
//   1. la température (altitude, exposition de la pente, météo du jour) ;
//   2. la pluie et la neige ;
//   3. l'eau du sol (réserve, évapotranspiration, nappe, ruissellement qui suit la pente) ;
//   4. le manteau neigeux (accumulation et fonte) ;
//   5. le débit et le niveau de la rivière, et les crues qui débordent dans la plaine ;
//   6. la lumière reçue par le sol.
// Le sol (pH, azote) et la végétation viendront ensuite, sur les mêmes cases.
//
// Deux modes de temps :
//   'mensuel'   : un pas = un mois, avec les valeurs moyennes du climat ;
//   'quotidien' : un pas = un jour, météo tirée au hasard autour des moyennes (générateur de
//                 type WGEN, Richardson 1981) : jours de pluie en chaîne de Markov, quantités en loi
//                 gamma, températures avec écarts qui persistent quelques jours.
// Résolution : cases de `cell` mètres (5 ou 10 m par défaut) ; cell = 1 donne le calcul exact au
// mètre, case par case (plus lent).
(function (root) {
'use strict';

const DEG = Math.PI / 180;
const MOIS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];

function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function normal(rand) { let u = 0; while (u === 0) u = rand(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * rand()); }
// loi gamma (Marsaglia & Tsang 2000), forme k, échelle θ
function gamma(rand, k, theta) {
  if (k < 1) return gamma(rand, k + 1, theta) * Math.pow(rand(), 1 / k);
  const d = k - 1 / 3, c = 1 / Math.sqrt(9 * d);
  for (;;) {
    let x, v; do { x = normal(rand); v = 1 + c * x; } while (v <= 0);
    v = v * v * v; const u = rand();
    if (u < 1 - 0.0331 * x * x * x * x || Math.log(u) < 0.5 * x * x + d * (1 - v + Math.log(v))) return d * v * theta;
  }
}

const DEFAULTS = {
  cell: 5,              // côté d'une case de calcul (m) ; 1 = calcul exact au mètre
  mode: 'quotidien',    // 'quotidien' ou 'mensuel'
  seed: 1,
  yearDays: 365,
  lapseRate: 6.5,       // °C par km
  meltFactor: 3.0,      // fonte de la neige (mm par °C et par jour), augmentée par le soleil
  soilBase: 80,         // réserve utile minimale du sol (mm)
  soilExtra: 140,       // réserve en plus dans les fonds humides (mm)
};

class Environnement {
  // terrain : { size, alt, water, depth, slope, humidity } (un Terrain, ou les tableaux du worker)
  // lieu    : résultat de Biomes.lieuLocal (climat du lieu et rivière)
  constructor(terrain, lieu, opts = {}) {
    this.opts = Object.assign({}, DEFAULTS, opts);
    this.lieu = lieu; this.clim = lieu.climat;
    this.rand = mulberry32((this.opts.seed >>> 0) || 1);
    this.build(terrain);
    this.reset();
  }

  // Cases de calcul : moyenne des cellules de 1 m qu'elles contiennent.
  build(t) {
    const S = t.size, c = this.opts.cell, n = Math.ceil(S / c), N = n * n;
    this.n = n; this.N = N; this.cell = c; this.size = S;
    const alt = this.alt = new Float32Array(N), wfr = new Float32Array(N), dep = new Float32Array(N), hum = this.topo = new Float32Array(N), cnt = new Float32Array(N);
    for (let y = 0; y < S; y++) {
      const row = ((y / c) | 0) * n;
      for (let x = 0; x < S; x++) {
        const i = y * S + x, k = row + ((x / c) | 0);
        alt[k] += t.alt[i]; wfr[k] += t.water[i]; dep[k] += t.depth[i]; hum[k] += t.humidity[i]; cnt[k]++;
      }
    }
    const river = this.river = new Uint8Array(N), rdepth = this.rdepth = new Float32Array(N);
    for (let k = 0; k < N; k++) {
      alt[k] /= cnt[k]; hum[k] /= cnt[k];
      const f = wfr[k] / cnt[k];
      if (f >= 0.5) { river[k] = 1; rdepth[k] = dep[k] / Math.max(1, wfr[k]); }
    }
    // dans le lit, alt est le fond moyen ; le niveau de l'eau vaut alt + rdepth
    // pente (°) et orientation (azimut depuis le nord, sens horaire) de chaque case
    const slope = this.slope = new Float32Array(N), aspect = this.aspect = new Float32Array(N);
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
      const k = y * n + x, xm = Math.max(0, x - 1), xp = Math.min(n - 1, x + 1), ym = Math.max(0, y - 1), yp = Math.min(n - 1, y + 1);
      const gx = (alt[y * n + xp] - alt[y * n + xm]) / ((xp - xm) * c);   // vers l'est
      const gy = (alt[yp * n + x] - alt[ym * n + x]) / ((yp - ym) * c);   // vers le sud (bas de la carte)
      slope[k] = Math.atan(Math.hypot(gx, gy)) / DEG;
      // la pente « regarde » vers le bas : direction −∇z ; azimut 0 = nord, 90 = est
      aspect[k] = (Math.atan2(-gx, gy) / DEG + 360) % 360;
    }
    // réserve utile du sol : sols minces sur les pentes fortes, épais dans les fonds
    const smax = this.smax = new Float32Array(N);
    for (let k = 0; k < N; k++) smax[k] = (this.opts.soilBase + this.opts.soilExtra * hum[k]) * Math.max(0.25, 1 - slope[k] / 45);
    // écoulement de surface : chaque case envoie vers sa voisine la plus basse (D8),
    // traitée de la plus haute à la plus basse
    const recv = this.recv = new Int32Array(N).fill(-1);
    const DX = [-1, 0, 1, -1, 1, -1, 0, 1], DY = [-1, -1, -1, 0, 0, 1, 1, 1], DL = [Math.SQRT2, 1, Math.SQRT2, 1, 1, Math.SQRT2, 1, Math.SQRT2];
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
      const k = y * n + x; if (river[k]) continue;
      let best = -1, drop = 0;
      for (let d = 0; d < 8; d++) {
        const xx = x + DX[d], yy = y + DY[d]; if (xx < 0 || yy < 0 || xx >= n || yy >= n) continue;
        const j = yy * n + xx, dz = (alt[k] - alt[j]) / DL[d]; if (dz > drop) { drop = dz; best = j; }
      }
      recv[k] = best;
    }
    this.order = Uint32Array.from(Array.from({ length: N }, (_, k) => k).sort((a, b) => alt[b] - alt[a]));
    // niveau de la rivière la plus proche (propagation depuis les cases d'eau) : hauteur au-dessus de l'eau
    const lev = this.riverLevel = new Float32Array(N).fill(NaN), dist = new Float32Array(N).fill(1e9);
    const q = [];
    for (let k = 0; k < N; k++) if (river[k]) { lev[k] = alt[k] + rdepth[k]; dist[k] = 0; q.push(k); }
    for (let h = 0; h < q.length; h++) {
      const k = q[h], x = k % n, y = (k / n) | 0;
      for (let d = 0; d < 8; d++) {
        const xx = x + DX[d], yy = y + DY[d]; if (xx < 0 || yy < 0 || xx >= n || yy >= n) continue;
        const j = yy * n + xx; if (dist[j] <= dist[k] + 1) continue;
        dist[j] = dist[k] + 1; lev[j] = lev[k]; q.push(j);
      }
    }
    this.hand = new Float32Array(N);
    for (let k = 0; k < N; k++) this.hand[k] = Number.isNaN(lev[k]) ? 99 : Math.max(0, alt[k] - lev[k]);
    this.hasRiver = q.length > 0;
    this.DX = DX; this.DY = DY;
  }

  reset() {
    const N = this.N;
    this.day = 0; this.year = 1; this.step = 0;
    this.soil = new Float32Array(N); for (let k = 0; k < N; k++) this.soil[k] = 0.7 * this.smax[k];
    this.snow = new Float32Array(N);
    this.temp = new Float32Array(N);       // température de l'air du pas (°C)
    this.light = new Float32Array(N);      // rayonnement solaire reçu (MJ/m²/jour)
    this.runoff = new Float32Array(N);     // eau qui ruisselle à travers la case (mm du pas)
    this.flood = new Float32Array(N);      // hauteur d'eau de crue hors du lit (m)
    this.waterDepth = new Float32Array(N); // eau libre : rivière + crue (m)
    this.aet = new Float32Array(N);
    this.Tanom = 0; this.wetYesterday = false; this.qz = 0;
    this.history = [];
    this.weather = null;
  }

  // ---------------- climat moyen du jour (interpolé entre les milieux des mois) ----------------
  climatJour(doy) {
    const c = this.clim, L = this.opts.yearDays, f = doy / L * 12 - 0.5;
    const m0 = ((Math.floor(f) % 12) + 12) % 12, m1 = (m0 + 1) % 12, t = f - Math.floor(f);
    const lerp = (a) => a[m0] * (1 - t) + a[m1] * t;
    const md = L / 12;
    return { T: lerp(c.T), Pday: lerp(c.P) / md, Pmonth: lerp(c.P), PETday: lerp(c.PET) / md, month: Math.min(11, Math.floor(doy / L * 12)) };
  }

  // ensoleillement au sommet de l'atmosphère (MJ/m²/jour) et déclinaison du jour
  soleil(doy) {
    const decl = 23.44 * DEG * Math.sin(2 * Math.PI * (doy - 80) / this.opts.yearDays);
    const phi = this.clim.lat * DEG, tt = -Math.tan(phi) * Math.tan(decl);
    const h0 = tt >= 1 ? 0 : tt <= -1 ? Math.PI : Math.acos(tt);
    const Ra = 37.6 * (h0 * Math.sin(phi) * Math.sin(decl) + Math.cos(phi) * Math.cos(decl) * Math.sin(h0));   // 1361 W/m² × 86400 s / π
    return { Ra: Math.max(0, Ra), decl, dayLen: 24 * h0 / Math.PI };
  }

  // ---------------- météo du pas ----------------
  // DTR : écart jour-nuit, plus grand en climat sec et par temps clair
  tirerMeteo(doy, days) {
    const cj = this.climatJour(doy), r = this.rand, c = this.clim;
    const arid = Math.min(1, c.MAP / Math.max(1, c.PETann));
    if (this.opts.mode === 'mensuel') {
      const P = cj.Pmonth, wetFrac = P / (P + 75);
      return { T: cj.T, P, wet: wetFrac > 0.4, cloud: 0.25 + 0.6 * wetFrac, DTR: 6 + 8 * (1 - arid), PET: cj.PETday * days };
    }
    // jour de pluie ? chaîne de Markov d'ordre 1 : la pluie appelle la pluie (persistance r = 0,3)
    const f = cj.Pmonth / (cj.Pmonth + 75), rho = 0.3;
    const p = this.wetYesterday ? f + rho * (1 - f) : f * (1 - rho);
    const wet = r() < p;
    let P = 0;
    if (wet) {
      const mean = cj.Pday / Math.max(0.03, f);           // pluie moyenne d'un jour de pluie
      P = gamma(r, 0.75, mean / 0.75);                    // forme 0,75 : beaucoup de petites pluies, quelques averses fortes
    }
    this.wetYesterday = wet;
    // température : écart qui persiste quelques jours (autorégressif, φ = 0,7)
    const sd = 2 + 0.06 * Math.max(0, c.Thot - c.Tcold);
    this.Tanom = 0.7 * this.Tanom + Math.sqrt(1 - 0.49) * sd * normal(r);
    const T = cj.T + this.Tanom + (wet ? -0.8 : 0.4);
    return { T, P, wet, cloud: wet ? 0.85 : 0.15 + 0.3 * f, DTR: (wet ? 4 : 8) + 6 * (1 - arid), PET: null };
  }

  // ---------------- un pas de temps ----------------
  avancer() {
    const o = this.opts, L = o.yearDays, n = this.n, N = this.N, c = this.clim;
    const monthly = o.mode === 'mensuel';
    const days = monthly ? L / 12 : 1;
    const doy = monthly ? (this.step % 12) * days + days / 2 : this.day;
    const w = this.tirerMeteo(doy, days);
    const sun = this.soleil(doy);
    const tau = 0.75 - 0.5 * w.cloud;                       // part du rayonnement qui traverse l'air
    const zen = (c.lat - sun.decl / DEG) * DEG;             // hauteur du Soleil à midi (angle zénithal)
    const sunAz = zen >= 0 ? 180 : 0;                       // midi : plein sud (ou nord) selon l'hémisphère
    let rainSum = 0, snowSum = 0, meltSum = 0, aetSum = 0, toRiver = 0, landN = 0;
    const elevRef = c.elevRef || this.lieu.elev || 0;
    for (let k = 0; k < N; k++) {
      // 1. température : altitude et exposition
      const s = this.slope[k] * DEG, az = (this.aspect[k] - sunAz) * DEG;
      const cz = Math.max(0.05, Math.cos(zen));
      const ci = Math.cos(zen) * Math.cos(s) + Math.sin(Math.abs(zen)) * Math.sin(s) * Math.cos(az);
      const ratio = Math.min(2.5, Math.max(0, ci) / cz);
      const T = w.T - o.lapseRate * (this.alt[k] - elevRef) / 1000 + 2.5 * (ratio - 1) * (1 - w.cloud);
      this.temp[k] = T;
      // 6. lumière
      const rad = sun.Ra * tau * (0.3 + 0.7 * ratio);
      this.light[k] = rad;
      if (this.river[k]) { this.runoff[k] = 0; continue; }
      landN++;
      // 2. pluie ou neige (entre +2 °C et −1 °C, part de neige croissante)
      const fsnow = Math.min(1, Math.max(0, (2 - T) / 3));
      const snowfall = w.P * fsnow, rain = w.P - snowfall;
      this.snow[k] += snowfall;
      // 4. fonte (méthode degrés-jours, renforcée par le soleil)
      const melt = Math.min(this.snow[k], Math.max(0, T) * o.meltFactor * (0.6 + 0.4 * ratio) * days);
      this.snow[k] -= melt;
      // 3. eau du sol
      const smax = this.smax[k];
      let input = rain + melt;
      // ruissellement immédiat quand la pluie est trop forte pour s'infiltrer (sol gelé : tout ruisselle)
      const infCap = (T < -2 && this.snow[k] < 5 ? 5 : 60) * days * (1 - Math.min(0.6, this.slope[k] / 50));
      let ro = Math.max(0, input - infCap); input -= ro;
      let S = this.soil[k] + input;
      if (S > smax) { ro += S - smax; S = smax; }
      // ETP de Hargreaves (1985) avec le rayonnement de la pente : 0,0023·Ra·(T + 17,8)·√(Tmax − Tmin)
      let pet;
      if (w.PET != null) pet = w.PET * (0.5 + 0.5 * ratio) * Math.max(0, 1 + 0.06 * (T - w.T));
      else pet = Math.max(0, 0.0023 * 0.408 * sun.Ra * (0.5 + 0.5 * ratio) * (T + 17.8) * Math.sqrt(w.DTR)) * days;
      if (this.snow[k] > 5) pet *= 0.2;                    // sous la neige, presque rien ne s'évapore
      const aet = Math.min(S, pet * Math.min(1, S / (0.6 * smax)));
      S -= aet;
      // remontée de la nappe près de la rivière : sol réalimenté par le bas
      const gw = Math.max(0, 1 - this.hand[k] / 2.5) * 0.25 + Math.max(0, this.topo[k] - 0.75) * 0.3;
      if (gw > 0) S += (smax - S) * Math.min(1, gw * days / 4);
      // drainage lent vers la profondeur au-dessus de la capacité au champ
      if (S > 0.8 * smax) S -= (S - 0.8 * smax) * Math.min(1, 0.05 * days);
      this.soil[k] = S; this.aet[k] = aet;
      this.runoff[k] = ro;
      rainSum += rain; snowSum += snowfall; meltSum += melt; aetSum += aet;
    }
    // 3b. l'eau qui ruisselle suit la pente ; elle s'infiltre en partie plus bas (sols secs)
    const flowAcc = this.runoff;                          // mm sur la case, puis cumulé (en volume équivalent)
    for (let h = 0; h < N; h++) {
      const k = this.order[h]; if (this.river[k]) continue;
      const qv = flowAcc[k]; if (qv <= 0) continue;
      const r = this.recv[k];
      if (r < 0) continue;                                // sort de la carte ou cuvette
      if (this.river[r]) { toRiver += qv; continue; }
      const deficit = this.smax[r] - this.soil[r], take = Math.min(deficit * 0.5, qv * 0.3);
      this.soil[r] += take; flowAcc[r] += qv - take;
    }
    // 3c. l'eau circule aussi lentement dans le sol, d'une case à l'autre (écoulement hypodermique) :
    //     on mélange un peu le taux de remplissage avec les 4 voisines
    {
      const fr = this._fr || (this._fr = new Float32Array(N)), out = this._fo || (this._fo = new Float32Array(N));
      const a = Math.min(0.2, 0.02 * days * 5 / this.cell);
      for (let k = 0; k < N; k++) fr[k] = this.soil[k] / this.smax[k];
      for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
        const k = y * n + x; if (this.river[k]) { out[k] = fr[k]; continue; }
        let s = 0, m = 0;
        if (x > 0 && !this.river[k - 1]) { s += fr[k - 1]; m++; } if (x < n - 1 && !this.river[k + 1]) { s += fr[k + 1]; m++; }
        if (y > 0 && !this.river[k - n]) { s += fr[k - n]; m++; } if (y < n - 1 && !this.river[k + n]) { s += fr[k + n]; m++; }
        out[k] = m ? fr[k] + a * (s / m - fr[k]) : fr[k];
      }
      for (let k = 0; k < N; k++) if (!this.river[k]) this.soil[k] = out[k] * this.smax[k];
    }
    // 5. rivière : débit du mois venu de la planète, varie avec la météo du bassin
    let Q = 0, dh = 0, flooded = 0;
    const rv = this.lieu.river;
    if (rv && this.hasRiver) {
      const cj = this.climatJour(doy);
      const f = doy / L * 12 - 0.5, m0 = ((Math.floor(f) % 12) + 12) % 12, m1 = (m0 + 1) % 12, t = f - Math.floor(f);
      const Qclim = Math.max(0.05 * rv.Q, rv.Qm[m0] * (1 - t) + rv.Qm[m1] * t);
      if (!monthly) {
        // crue : la pluie du bassin fait monter le débit, qui redescend en quelques jours (réservoir linéaire)
        const anomaly = Math.min(8, w.P / Math.max(0.3, cj.Pday) - 1);
        this.qz = 0.88 * this.qz + 0.04 * anomaly + 0.03 * normal(this.rand);
        Q = Qclim * Math.max(0.3, 1 + this.qz);
      } else Q = Qclim;
      // apport de la carte elle-même (ruissellement qui atteint la rivière)
      Q += toRiver / 1000 * this.cell * this.cell / (days * 86400);
      // niveau : la profondeur suit Q^0,4 (géométrie hydraulique « en station »)
      const d0 = rv.depth;
      dh = d0 * (Math.pow(Q / Math.max(1e-6, rv.Q), 0.4) - 1);
    }
    this.Q = Q; this.dh = dh;
    // inondation : l'eau monte au-dessus des berges et se répand dans les cases basses reliées à la rivière
    const fl = this.flood; fl.fill(0);
    if (dh > 0 && this.hasRiver) {
      const seen = new Uint8Array(N), q = [];
      for (let k = 0; k < N; k++) if (this.river[k]) { seen[k] = 1; q.push(k); }
      for (let h = 0; h < q.length; h++) {
        const k = q[h], x = k % n, y = (k / n) | 0;
        const surf = this.riverLevel[k] + dh;
        for (let d = 0; d < 8; d++) {
          const xx = x + this.DX[d], yy = y + this.DY[d]; if (xx < 0 || yy < 0 || xx >= n || yy >= n) continue;
          const j = yy * n + xx; if (seen[j]) continue;
          if (this.alt[j] < surf) { seen[j] = 1; fl[j] = surf - this.alt[j]; this.soil[j] = this.smax[j]; flooded++; q.push(j); }
        }
      }
    }
    for (let k = 0; k < N; k++) this.waterDepth[k] = this.river[k] ? Math.max(0, this.rdepth[k] + dh) : fl[k];
    // statistiques et calendrier
    const cell2 = this.cell * this.cell;
    let soilAvg = 0, snowAvg = 0, tAvg = 0;
    for (let k = 0; k < N; k++) { tAvg += this.temp[k]; if (!this.river[k]) { soilAvg += this.soil[k] / this.smax[k]; snowAvg += this.snow[k]; } }
    const month = monthly ? this.step % 12 : Math.min(11, Math.floor(this.day / L * 12));
    const rec = {
      step: this.step, year: this.year, day: monthly ? null : this.day + 1, month, label: monthly ? MOIS[month] + ' an ' + this.year : (this.day + 1) + 'e jour, ' + MOIS[month] + ', an ' + this.year,
      Tair: w.T, Tmap: tAvg / N, P: w.P, snowfall: snowSum / Math.max(1, landN), wet: w.wet,
      soil: soilAvg / Math.max(1, landN), snow: snowAvg / Math.max(1, landN), aet: aetSum / Math.max(1, landN),
      Q, dh, floodedArea: flooded * cell2, light: sun.Ra * tau, dayLength: sun.dayLen,
    };
    this.weather = rec;
    this.history.push(rec); if (this.history.length > 800) this.history.shift();
    this.step++;
    if (monthly) { if (this.step % 12 === 0) this.year++; }
    else { this.day++; if (this.day >= L) { this.day = 0; this.year++; } }
    return rec;
  }

  // valeurs d'une case pour le survol (x, y en mètres)
  infoCase(x, y) {
    const n = this.n, k = Math.min(n - 1, Math.floor(y / this.cell)) * n + Math.min(n - 1, Math.floor(x / this.cell));
    return { k, temp: this.temp[k], soil: this.river[k] ? 1 : this.soil[k] / this.smax[k], soilMm: this.soil[k], smax: this.smax[k], snow: this.snow[k],
      light: this.light[k], runoff: this.runoff[k], water: this.waterDepth[k], flood: this.flood[k], slope: this.slope[k], aspect: this.aspect[k], hand: this.hand[k], river: !!this.river[k] };
  }
}

Environnement.DEFAULTS = DEFAULTS;
Environnement.MOIS = MOIS;
root.Environnement = Environnement;
if (typeof module !== 'undefined') module.exports = Environnement;
})(typeof self !== 'undefined' ? self : globalThis);
