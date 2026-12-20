// terrain.js : le modèle de données de la carte (aucun affichage ici).
// Carte carrée de SIZE × SIZE cellules, 1 cellule = 1 m. Indice i = y*SIZE + x.
// Les futurs animaux (et plus tard la végétation, le climat…) liront ces champs :
//   alt        altitude du sol en mètres (le fond de la rivière compris)
//   water      1 si la cellule est dans l'eau, sinon 0
//   depth      profondeur d'eau (m)
//   slope      pente du sol (degrés)
//   distWater  distance à l'eau la plus proche (m)
//   flow       surface drainée en amont de la cellule (m²), par écoulement D8
//   humidity   humidité du sol, de 0 (sec) à 1 (humide / dans l'eau)
//   grid       grille numérotée : par défaut 1 case = 1 m × 1 m, soit 4 000 000 cases.
//              Case n° id = y*cols + x + 1 (case 1 en haut à gauche). Résumé : Terrain.cellSummary.
(function (root) {
'use strict';

function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Bruit de valeur 2D, en octaves (fBm) : petites ondulations naturelles du sol.
function makeNoise(rand) {
  const p = new Uint16Array(512), v = new Float32Array(256);
  for (let i = 0; i < 256; i++) { p[i] = i; v[i] = rand() * 2 - 1; }
  for (let i = 255; i > 0; i--) { const j = (rand() * (i + 1)) | 0; const t = p[i]; p[i] = p[j]; p[j] = t; }
  for (let i = 0; i < 256; i++) p[i + 256] = p[i];
  const h = (x, y) => v[p[p[x & 255] + (y & 255)]];
  function n2(x, y) {
    const xi = Math.floor(x), yi = Math.floor(y), fx = x - xi, fy = y - yi;
    const u = fx * fx * (3 - 2 * fx), w = fy * fy * (3 - 2 * fy);
    const a = h(xi, yi), b = h(xi + 1, yi), c = h(xi, yi + 1), d = h(xi + 1, yi + 1);
    return a + (b - a) * u + (c - a) * w + (a - b - c + d) * u * w;
  }
  return function fbm(x, y, oct) {
    let a = 1, f = 1, s = 0, n = 0;
    for (let o = 0; o < oct; o++) { s += a * n2(x * f + o * 31.7, y * f - o * 17.3); n += a; a *= 0.5; f *= 2.02; }
    return s / n; // environ entre -1 et 1
  };
}

// Transformée de distance euclidienne exacte (Felzenszwalb & Huttenlocher, 2004).
// Entrée : masque (1 = source). Sortie : distance en cellules jusqu'à la source la plus proche.
function distanceTransform(mask, W, H) {
  const INF = 1e20, out = new Float32Array(W * H);
  const f = new Float64Array(Math.max(W, H)), d = new Float64Array(Math.max(W, H));
  const v = new Int32Array(Math.max(W, H)), z = new Float64Array(Math.max(W, H) + 1);
  function edt1(n) {
    let k = 0; v[0] = 0; z[0] = -INF; z[1] = INF;
    for (let q = 1; q < n; q++) {
      let s = ((f[q] + q * q) - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
      while (s <= z[k]) { k--; s = ((f[q] + q * q) - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]); }
      k++; v[k] = q; z[k] = s; z[k + 1] = INF;
    }
    k = 0;
    for (let q = 0; q < n; q++) { while (z[k + 1] < q) k++; d[q] = (q - v[k]) ** 2 + f[v[k]]; }
  }
  for (let x = 0; x < W; x++) {
    for (let y = 0; y < H; y++) f[y] = mask[y * W + x] ? 0 : INF;
    edt1(H);
    for (let y = 0; y < H; y++) out[y * W + x] = d[y];
  }
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) f[x] = out[y * W + x];
    edt1(W);
    for (let x = 0; x < W; x++) out[y * W + x] = Math.sqrt(d[x]);
  }
  return out;
}

const DEFAULTS = {
  seed: 7,
  size: 2000,          // côté de la carte (m)
  baseAlt: 120,        // altitude de la plaine en amont (m)
  plainSlope: 0.0015,  // pente générale vers l'aval (1,5 m par km)
  hills: 2,            // nombre de collines (1 ou 2)
  hillHeight: 28,      // hauteur typique d'une colline (m)
  riverWidth: 22,      // largeur moyenne de la rivière (m)
  riverDepth: 2.5,     // profondeur maximale (m)
  meander: 1,          // force des méandres (0 = droite, 2 = très sinueuse)
  river: true,         // false : pas de cours d'eau permanent (la carte du monde n'en montre pas ici)
  flowAngle: 0,        // direction de l'écoulement (radians) : 0 = vers l'est, π/2 = vers le bas de la carte
  waterTable: 3,       // sans rivière : profondeur de la nappe sous le fond de vallée (m)
  roughness: 0,        // relief irrégulier en plus des collines (m) : 0 en plaine, plusieurs dizaines en montagne
  gridCell: 1,         // côté d'une case de la grille numérotée (m) : 1 case = 1 m²
};

class Terrain {
  constructor(params = {}) {
    this.params = Object.assign({}, DEFAULTS, params);
    this.generate();
  }

  generate() {
    const pr = this.params, S = pr.size, N = S * S;
    const rand = mulberry32(pr.seed >>> 0);
    const fbm = makeNoise(rand);
    this.size = S;
    const alt = this.alt = new Float32Array(N);
    const water = this.water = new Uint8Array(N);
    const depth = this.depth = new Float32Array(N);
    // Repère tourné : x' suit l'écoulement (vers l'aval), y' lui est perpendiculaire.
    const c0 = S / 2, ca = Math.cos(pr.flowAngle), sa = Math.sin(pr.flowAngle);
    const along = (xx, yy) => (xx - c0) * ca + (yy - c0) * sa + c0;
    this.along = along;

    // 1) Tracé de la rivière : courbe « engendrée par un sinus » (Langbein & Leopold, 1966),
    //    le modèle classique des méandres : la direction θ varie le long du cours
    //    selon θ(s) = ω·sin(2π·s / λ). La longueur d'onde λ vaut ~12 fois la largeur.
    const pts = [];
    const lambda = pr.riverWidth * (11 + 4 * rand()) * 2;
    const omega = 1.25 * pr.meander;                      // angle maximal (rad)
    const drift = (rand() - 0.5) * 0.5, ph = rand() * 6.283;
    const ext = c0 * Math.SQRT2 + 80;                     // le tracé couvre la carte quelle que soit sa direction
    let x = c0 - ext, y = S * (0.35 + 0.3 * rand()), sAcc = 0;
    while (pr.river && x < c0 + ext && pts.length < 60000) {
      const w = pr.riverWidth * (0.85 + 0.3 * (0.5 + 0.5 * fbm(sAcc / 300, 3.3, 2)));
      pts.push([x, y, w]);
      const om = omega * (0.55 + 0.9 * (0.5 + 0.5 * fbm(sAcc / 700, 7.1, 2)));
      const pull = -((y - S / 2) / S) * 1.6;              // reste dans la carte
      const th = drift + pull + om * Math.sin(2 * Math.PI * sAcc / lambda + ph + 5 * fbm(sAcc / 1100, 1.7, 2)) + 0.3 * fbm(sAcc / 250, 9.9, 3);
      x += Math.cos(th) * 2; y += Math.sin(th) * 2; sAcc += 2;
      if (x < c0 - ext) x = c0 - ext;
    }
    // du repère de l'écoulement au repère de la carte
    for (const p of pts) { const u = p[0] - c0, v = p[1] - c0; p[0] = c0 + u * ca - v * sa; p[1] = c0 + u * sa + v * ca; }
    this.river = pts;
    let s = 0;
    for (let k = 1; k < pts.length; k++) s += Math.hypot(pts[k][0] - pts[k - 1][0], pts[k][1] - pts[k - 1][1]);
    this.riverLength = s;

    // Masque de la rivière + niveau d'eau le plus proche pour chaque cellule (diffusé ensuite)
    for (let k = 0; k < pts.length; k++) {
      const [px, py, w] = pts[k], r = w / 2;
      for (let yy = Math.floor(py - r); yy <= Math.ceil(py + r); yy++) {
        if (yy < 0 || yy >= S) continue;
        for (let xx = Math.floor(px - r); xx <= Math.ceil(px + r); xx++) {
          if (xx < 0 || xx >= S) continue;
          if ((xx - px) ** 2 + (yy - py) ** 2 <= r * r) { const i = yy * S + xx; water[i] = 1; }
        }
      }
    }
    const dOut = this.distWater = distanceTransform(water, S, S);         // distance à l'eau
    for (let i = 0; i < N; i++) if (dOut[i] > 1e5) dOut[i] = 1e5;           // pas d'eau : 100 km
    const inv = new Uint8Array(N); for (let i = 0; i < N; i++) inv[i] = water[i] ? 0 : 1;
    const dIn = distanceTransform(inv, S, S);                              // distance à la berge (dans l'eau)

    // 2) Collines : bosses douces, déformées par du bruit, placées loin de la rivière.
    const hills = this.hills = [];
    for (let h = 0, tries = 0; h < pr.hills && tries < 500; tries++) {
      const hx = S * (0.12 + 0.76 * rand()), hy = S * (0.12 + 0.76 * rand());
      const r = 160 + 140 * rand(), e = 1.2 + 0.7 * rand();
      if (dOut[Math.floor(hy) * S + Math.floor(hx)] < r * e + 150) continue;
      if (hills.some(o => Math.hypot(o.x - hx, o.y - hy) < o.r * o.e + r * e + 80)) continue;
      hills.push({ x: hx, y: hy, r, e, h: pr.hillHeight * (0.6 + 0.8 * rand()), a: rand() * Math.PI });
      h++;
    }

    // 3) Altitude de chaque cellule
    for (let yy = 0; yy < S; yy++) {
      for (let xx = 0; xx < S; xx++) {
        const i = yy * S + xx;
        // niveau de l'eau local : il suit la pente générale de la vallée (ouest → est)
        const ax = along(xx, yy);
        const level = pr.baseAlt - 3 - pr.plainSlope * ax;
        // plaine : pente vers l'aval + ondulations de quelques dizaines de centimètres à ~1 m
        let g = pr.baseAlt - pr.plainSlope * ax
          + 1.2 * fbm(xx / 420, yy / 420, 3) + 0.25 * fbm(xx / 60, yy / 60, 3) + 0.05 * fbm(xx / 8, yy / 8, 2)
          + pr.roughness * fbm(xx / 350 + 7.7, yy / 350 - 3.1, 5);
        for (const hl of hills) {
          // colline allongée (ellipse orientée), bords déformés par un bruit à grande échelle
          const dx = xx - hl.x, dy = yy - hl.y, ca = Math.cos(hl.a), sa = Math.sin(hl.a);
          const u = (dx * ca + dy * sa) / hl.e, v = -dx * sa + dy * ca;
          const warp = 1 + 0.18 * fbm(xx / 400 + hl.x, yy / 400, 2);
          const q = (u * u + v * v) / (hl.r * hl.r * warp * warp);
          g += hl.h / (1 + q * q * 3) * (1 + 0.015 * fbm(xx / 40, yy / 40, 3));
        }
        const d = dOut[i];
        if (!water[i]) {
          // vallée : le sol descend en douceur vers la berge, qui domine l'eau de ~1 m
          const bank = level + 0.9 + 0.3 * fbm(xx / 25, yy / 25, 2);
          const t = 1 - Math.exp(-d / 140);
          alt[i] = bank + (g - bank) * t;
        } else {
          // lit en forme de cuvette : plus profond au milieu
          const half = pr.riverWidth / 2;
          const u = Math.min(1, dIn[i] / Math.max(2, half * 0.8));
          const dep = Math.max(0.15, pr.riverDepth * Math.pow(u, 0.7));
          depth[i] = dep;
          alt[i] = level - dep;
        }
      }
    }

    // 4) Pente (degrés), par différences centrées
    const slope = this.slope = new Float32Array(N);
    for (let yy = 0; yy < S; yy++) {
      const ym = Math.max(0, yy - 1), yp = Math.min(S - 1, yy + 1);
      for (let xx = 0; xx < S; xx++) {
        const xm = Math.max(0, xx - 1), xp = Math.min(S - 1, xx + 1);
        const gx = (alt[yy * S + xp] - alt[yy * S + xm]) / (xp - xm);
        const gy = (alt[yp * S + xx] - alt[ym * S + xx]) / (yp - ym);
        slope[yy * S + xx] = Math.atan(Math.hypot(gx, gy)) * 180 / Math.PI;
      }
    }

    // 5) Écoulement de surface (méthode D8) : chaque cellule envoie son eau vers sa voisine
    //    la plus basse. On parcourt les cellules de la plus haute à la plus basse
    //    (tri par paquets de 1 cm d'altitude) et on cumule la surface drainée.
    const flow = this.flow = new Float32Array(N).fill(1);
    {
      let lo = 1e9, hi = -1e9;
      for (let i = 0; i < N; i++) { if (alt[i] < lo) lo = alt[i]; if (alt[i] > hi) hi = alt[i]; }
      const nb = Math.ceil((hi - lo) * 100) + 1, cnt = new Uint32Array(nb + 1);
      const key = i => Math.min(nb - 1, Math.floor((alt[i] - lo) * 100));
      for (let i = 0; i < N; i++) cnt[key(i) + 1]++;
      for (let k = 1; k <= nb; k++) cnt[k] += cnt[k - 1];
      const order = new Uint32Array(N);
      for (let i = 0; i < N; i++) order[cnt[key(i)]++] = i;
      const DX = [-1, 0, 1, -1, 1, -1, 0, 1], DY = [-1, -1, -1, 0, 0, 1, 1, 1];
      const DL = [Math.SQRT2, 1, Math.SQRT2, 1, 1, Math.SQRT2, 1, Math.SQRT2];
      for (let n = N - 1; n >= 0; n--) {
        const i = order[n];
        if (water[i]) continue;                    // l'eau arrivée à la rivière s'en va avec elle
        const x0 = i % S, y0 = (i / S) | 0;
        let best = -1, drop = 0;
        for (let k = 0; k < 8; k++) {
          const xx = x0 + DX[k], yy = y0 + DY[k];
          if (xx < 0 || yy < 0 || xx >= S || yy >= S) continue;
          const j = yy * S + xx, dz = (alt[i] - alt[j]) / DL[k];
          if (dz > drop) { drop = dz; best = j; }
        }
        if (best >= 0) flow[best] += flow[i];
      }
    }

    // 6) Humidité du sol, de 0 (sec) à 1 (humide). Elle combine :
    //    - l'indice d'humidité topographique TWI = ln(a / tan β) (Beven & Kirkby, 1979) :
    //      beaucoup d'eau drainée (a) et une pente faible (β) → sol humide ;
    //    - la hauteur au-dessus de la rivière (HAND) : la nappe est proche dans la plaine basse ;
    //    - la proximité de l'eau (berges détrempées) ;
    //    - un peu de bruit pour les différences de sol.
    const hum = this.humidity = new Float32Array(N);
    for (let yy = 0; yy < S; yy++) {
      for (let xx = 0; xx < S; xx++) {
        const i = yy * S + xx;
        if (water[i]) { hum[i] = 1; continue; }
        const tanb = Math.max(Math.tan(slope[i] * Math.PI / 180), 0.002);
        const twi = Math.log(flow[i] / tanb);
        const fTwi = Math.min(1, Math.max(0, (twi - 4) / 10));
        const hand = Math.max(0, alt[i] - (pr.baseAlt - 3 - pr.plainSlope * along(xx, yy)) + (pr.river ? 0 : pr.waterTable));
        const fHand = Math.exp(-hand / 6);
        const fNear = Math.exp(-dOut[i] / 40);
        let h = 0.3 * fTwi + 0.5 * fHand + 0.25 * fNear + 0.1 * fbm(xx / 90 + 50, yy / 90, 3);
        hum[i] = Math.min(1, Math.max(0, h));
      }
    }

    // L'eau du sol diffuse un peu latéralement : on lisse sur une dizaine de mètres
    // (flou en boîte séparable, deux passes), sans toucher à la rivière.
    {
      const tmp = new Float32Array(N), R = 6;
      for (let pass = 0; pass < 2; pass++) {
        for (let yy = 0; yy < S; yy++) {
          let acc = 0; const row = yy * S;
          for (let k = -R; k <= R; k++) acc += hum[row + Math.min(S - 1, Math.max(0, k))];
          for (let xx = 0; xx < S; xx++) {
            tmp[row + xx] = acc / (2 * R + 1);
            acc += hum[row + Math.min(S - 1, xx + R + 1)] - hum[row + Math.max(0, xx - R)];
          }
        }
        for (let xx = 0; xx < S; xx++) {
          let acc = 0;
          for (let k = -R; k <= R; k++) acc += tmp[Math.min(S - 1, Math.max(0, k)) * S + xx];
          for (let yy = 0; yy < S; yy++) {
            const i = yy * S + xx;
            if (!water[i]) hum[i] = acc / (2 * R + 1);
            acc += tmp[Math.min(S - 1, yy + R + 1) * S + xx] - tmp[Math.max(0, yy - R) * S + xx];
          }
        }
      }
    }

    // 7) Grille numérotée : cases de gridCell × gridCell m, numérotées de 1 à n,
    //    de gauche à droite puis de haut en bas (case 1 en haut à gauche).
    //    Avec gridCell = 1, chaque case est exactement une cellule de données (1 m²) :
    //    son altitude, son humidité, etc. sont lues directement dans les tableaux.
    //    Le résumé d'une case est calculé à la demande (Terrain.cellSummary), pour ne pas
    //    créer 4 millions d'objets.
    const gc = pr.gridCell, cols = Math.ceil(S / gc), rows = Math.ceil(S / gc);
    this.grid = { cell: gc, cols, rows, count: cols * rows };

    // Statistiques
    let mn = 1e9, mx = -1e9, wa = 0;
    for (let i = 0; i < N; i++) { if (alt[i] < mn) mn = alt[i]; if (alt[i] > mx) mx = alt[i]; wa += water[i]; }
    this.minAlt = mn; this.maxAlt = mx; this.waterArea = wa;
    for (const hl of hills) hl.top = alt[Math.round(hl.y) * S + Math.round(hl.x)];
  }

  idx(x, y) { return Math.floor(y) * this.size + Math.floor(x); }
  // numéro de la case de la grille qui contient le point (x, y)
  cellId(x, y) { const g = this.grid; return Math.floor(y / g.cell) * g.cols + Math.floor(x / g.cell) + 1; }
  cell(id) { return Terrain.cellSummary(this, id); }
  info(x, y) {
    const i = this.idx(x, y);
    return { cell: this.cellId(x, y), alt: this.alt[i], water: !!this.water[i], depth: this.depth[i], slope: this.slope[i], distWater: this.distWater[i], humidity: this.humidity[i] };
  }
}

// Résumé d'une case de la grille (fonctionne avec un Terrain ou avec les données envoyées par le worker).
Terrain.cellSummary = function (t, id) {
  const g = t.grid, S = t.size, c = (id - 1) % g.cols, r = Math.floor((id - 1) / g.cols);
  const x0 = c * g.cell, y0 = r * g.cell, x1 = Math.min(S, x0 + g.cell), y1 = Math.min(S, y0 + g.cell);
  let sa = 0, sh = 0, sw = 0, ss = 0, n = 0, amin = 1e9, amax = -1e9, dmin = 1e9;
  for (let yy = y0; yy < y1; yy++) for (let xx = x0; xx < x1; xx++) {
    const i = yy * S + xx; sa += t.alt[i]; sh += t.humidity[i]; sw += t.water[i]; ss += t.slope[i]; n++;
    if (t.alt[i] < amin) amin = t.alt[i]; if (t.alt[i] > amax) amax = t.alt[i];
    if (t.distWater[i] < dmin) dmin = t.distWater[i];
  }
  return { id, col: c + 1, row: r + 1, x0, y0, size: g.cell, area: n,
    alt: sa / n, altMin: amin, altMax: amax, slope: ss / n, humidity: sh / n, water: sw / n, distWater: dmin };
};

Terrain.DEFAULTS = DEFAULTS;
root.Terrain = Terrain;
if (typeof module !== 'undefined') module.exports = Terrain;
})(typeof self !== 'undefined' ? self : globalThis);
