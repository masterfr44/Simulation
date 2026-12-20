// climat.js : moteur climatique de la planète (aucun affichage ici).
//
// Il calcule, mois par mois, le climat de chaque case de la grille de planete.js :
//   1. l'ensoleillement reçu (orbite, inclinaison de l'axe, latitude, saison) ;
//   2. la température, par un modèle de bilan d'énergie 2D (EBM) avec saisons,
//      inertie de l'océan, glace et neige qui renvoient la lumière, transport de chaleur ;
//   3. la pression au sol et les vents (cellules de Hadley, Ferrel et polaire,
//      dépressions et anticyclones thermiques des continents, force de Coriolis) ;
//   4. l'humidité de l'air : évaporation, transport par le vent, pluie et neige
//      (convection, convergence, relief, fronts) ;
//   5. le bilan hydrique du sol (ETP de Thornthwaite, réserve du sol, fonte des neiges),
//      l'écoulement et le débit des fleuves ;
//   6. la productivité végétale (modèle de Miami).
// La classification en biomes (Köppen, Holdridge, Whittaker) est dans biomes.js.
//
// Tous les paramètres de la planète (taille, rotation, orbite, CO2, pression…) sont réglables :
// les équations tiennent compte de leur effet, voir CLIMAT.md pour les sources.
(function (root) {
'use strict';

const DEG = Math.PI / 180;

const DEFAULTS = {
  // Étoile et orbite
  S0: 1361,              // constante solaire au rayon moyen de l'orbite (W/m²)
  obliquity: 23.44,      // inclinaison de l'axe (°)
  eccentricity: 0.0167,  // excentricité de l'orbite
  perihelion: 282.9,     // longitude du périhélie mesurée depuis l'équinoxe de printemps (°)
  yearDays: 365.25,      // durée de l'année (jours terrestres)
  dayHours: 24,          // durée du jour sidéral (h) : règle la force de Coriolis
  // Atmosphère
  pressure: 1013,        // pression au sol au niveau de la mer (hPa)
  co2: 280,              // CO2 (ppm) : 280 = ère préindustrielle
  lapseRate: 6.5,        // baisse de température avec l'altitude (°C par km)
  // Modèle d'énergie (North et al. 1981, ajusté sur la Terre)
  A: 211.2,              // rayonnement infrarouge sortant à 0 °C (W/m²)
  B: 2.09,               // hausse du rayonnement sortant par °C (W/m²/°C)
  D: 0.55,               // transport de chaleur (W/m²/°C, pour une planète de 6 371 km)
  transport: 1,          // multiplicateur libre du transport de chaleur
  Cocean: 6.3,           // inertie de l'océan, couche de mélange de 50 m (W·an/m²/°C)
  Cland: 0.35,           // inertie des terres et de l'air (W·an/m²/°C)
  Cice: 1.2,             // inertie de la banquise (isolante)
  // Eau
  soilCapacity: 150,     // réserve utile du sol (mm)
  meltRate: 3.5,         // fonte de la neige (mm par °C et par jour)
  eddyK: 4e6,            // mélange de la vapeur par les tourbillons (m²/s)
  // Calcul
  substeps: 4,           // pas de temps par mois pour la température
  spinupYears: 3,        // années de mise en route des saisons
  years: 3,              // années couplées (pluie ↔ nuages ↔ sol) ; la dernière est gardée
  moistSteps: 48,        // pas de 6 h par mois pour l'humidité de l'air
};

// ---------------------------------------------------------------------------
// 1. Ensoleillement (Berger 1978) : moyenne journalière au sommet de l'atmosphère
// ---------------------------------------------------------------------------
// Q = S0/π · (r0/r)² · (h0·sinφ·sinδ + cosφ·cosδ·sin h0), avec cos h0 = −tanφ·tanδ
// δ (déclinaison) = asin(sin ε · sin λs), λs longitude du Soleil, obtenue par l'équation de Kepler.
function solarLongitude(t, pr) {
  // t en fraction d'année depuis le 1er janvier ; équinoxe de printemps le 20 mars (t = 0,217)
  const e = pr.eccentricity, w = pr.perihelion * DEG;
  const nuEq = -w;                                                    // anomalie vraie à l'équinoxe
  const Eeq = 2 * Math.atan(Math.sqrt((1 - e) / (1 + e)) * Math.tan(nuEq / 2));
  const Meq = Eeq - e * Math.sin(Eeq);
  const M = Meq + 2 * Math.PI * (t - 79.3 / 365.25);
  let E = M; for (let it = 0; it < 8; it++) E -= (E - e * Math.sin(E) - M) / (1 - e * Math.cos(E));
  const nu = 2 * Math.atan2(Math.sqrt(1 + e) * Math.sin(E / 2), Math.sqrt(1 - e) * Math.cos(E / 2));
  return { lambda: nu + w, rho: (1 + e * Math.cos(nu)) / (1 - e * e) };  // rho = r0/r (r0 : demi-grand axe)
}

function dailyInsolation(phi, decl, rho, S0) {
  const t = -Math.tan(phi) * Math.tan(decl);
  const h0 = t >= 1 ? 0 : t <= -1 ? Math.PI : Math.acos(t);
  const q = S0 / Math.PI * rho * rho * (h0 * Math.sin(phi) * Math.sin(decl) + Math.cos(phi) * Math.cos(decl) * Math.sin(h0));
  return { q: Math.max(0, q), dayFrac: h0 / Math.PI };
}

// Ensoleillement moyen de chaque mois (12) et de chaque latitude (H), et durée du jour.
function insolation(lat, pr) {
  const H = lat.length, Q = [], dayFrac = [], decl = [];
  const eps = pr.obliquity * DEG, ns = 10;
  for (let m = 0; m < 12; m++) {
    const q = new Float64Array(H), df = new Float64Array(H); let dm = 0;
    for (let s = 0; s < ns; s++) {
      const t = (m + (s + 0.5) / ns) / 12;
      const { lambda, rho } = solarLongitude(t, pr);
      const d = Math.asin(Math.sin(eps) * Math.sin(lambda)); dm += d / ns;
      for (let j = 0; j < H; j++) { const r = dailyInsolation(lat[j] * DEG, d, rho, pr.S0); q[j] += r.q / ns; df[j] += r.dayFrac / ns; }
    }
    Q.push(q); dayFrac.push(df); decl.push(dm / DEG);
  }
  return { Q, dayFrac, decl };
}

// ---------------------------------------------------------------------------
// Outils numériques
// ---------------------------------------------------------------------------
// Système tridiagonal (algorithme de Thomas) : a·x[i-1] + b·x[i] + c·x[i+1] = d
function thomas(a, b, c, d, x, n, cp, dp) {
  cp[0] = c[0] / b[0]; dp[0] = d[0] / b[0];
  for (let i = 1; i < n; i++) { const m = b[i] - a[i] * cp[i - 1]; cp[i] = c[i] / m; dp[i] = (d[i] - a[i] * dp[i - 1]) / m; }
  x[n - 1] = dp[n - 1];
  for (let i = n - 2; i >= 0; i--) x[i] = dp[i] - cp[i] * x[i + 1];
}
// Système tridiagonal cyclique (le long d'un parallèle, la longitude fait le tour) : Sherman-Morrison
function cyclic(a, b, c, d, x, n, w) {
  const alpha = c[n - 1], beta = a[0], gamma = -b[0];
  const bb = w.bb, u = w.u, z = w.z;
  for (let i = 0; i < n; i++) bb[i] = b[i];
  bb[0] = b[0] - gamma; bb[n - 1] = b[n - 1] - alpha * beta / gamma;
  thomas(a, bb, c, d, x, n, w.cp, w.dp);
  for (let i = 0; i < n; i++) u[i] = 0; u[0] = gamma; u[n - 1] = alpha;
  thomas(a, bb, c, u, z, n, w.cp, w.dp);
  const f = (x[0] + beta * x[n - 1] / gamma) / (1 + z[0] + beta * z[n - 1] / gamma);
  for (let i = 0; i < n; i++) x[i] -= f * z[i];
}

// Diffusion implicite sur la sphère (méthode des directions alternées) :
//   cap·∂X/∂t = Kz·(1/cos²φ)·∂²X/∂λ² + Km·(1/cosφ)·∂/∂φ(cosφ·∂X/∂φ)
// cap[k] : inertie de chaque case ; kx, ky : coefficients (même unité que cap/dt).
// Stable quel que soit le pas de temps ; conserve la quantité totale.
function makeDiffuser(W, H, lat) {
  const n = Math.max(W, H);
  const a = new Float64Array(n), b = new Float64Array(n), c = new Float64Array(n), d = new Float64Array(n), x = new Float64Array(n);
  const w = { bb: new Float64Array(n), u: new Float64Array(n), z: new Float64Array(n), cp: new Float64Array(n), dp: new Float64Array(n) };
  const dl = 2 * Math.PI / W, dp = Math.PI / H;
  const cosc = new Float64Array(H), cosN = new Float64Array(H), cosS = new Float64Array(H);
  for (let j = 0; j < H; j++) {
    cosc[j] = Math.max(Math.cos(lat[j] * DEG), 1e-4);
    cosN[j] = j === 0 ? 0 : Math.cos((90 - j * 180 / H) * DEG);
    cosS[j] = j === H - 1 ? 0 : Math.cos((90 - (j + 1) * 180 / H) * DEG);
  }
  // X : champ à diffuser (modifié sur place) ; capOverDt : tableau ou nombre ; K : coefficient
  return function diffuse(X, capOverDt, K) {
    const arr = typeof capOverDt !== 'number';
    // le long des parallèles
    for (let j = 0; j < H; j++) {
      const cx = K / (cosc[j] * cosc[j] * dl * dl), row = j * W;
      for (let i = 0; i < W; i++) {
        const cd = arr ? capOverDt[row + i] : capOverDt;
        a[i] = -cx; c[i] = -cx; b[i] = cd + 2 * cx; d[i] = cd * X[row + i];
      }
      cyclic(a, b, c, d, x, W, w);
      for (let i = 0; i < W; i++) X[row + i] = x[i];
    }
    // le long des méridiens (aucun flux à travers les pôles)
    for (let i = 0; i < W; i++) {
      for (let j = 0; j < H; j++) {
        const cn = K * cosN[j] / (cosc[j] * dp * dp), cs = K * cosS[j] / (cosc[j] * dp * dp);
        const cd = arr ? capOverDt[j * W + i] : capOverDt;
        a[j] = -cn; c[j] = -cs; b[j] = cd + cn + cs; d[j] = cd * X[j * W + i];
      }
      thomas(a, b, c, d, x, H, w.cp, w.dp);
      for (let j = 0; j < H; j++) X[j * W + i] = x[j];
    }
  };
}

// Flou séparable (moyenne glissante) sur la sphère, rayon en degrés.
function blurSphere(X, W, H, lat, radiusDeg, passes = 2) {
  const tmp = new Float32Array(W * H), out = X;
  const ry = Math.max(1, Math.round(radiusDeg / 180 * H));
  for (let p = 0; p < passes; p++) {
    for (let j = 0; j < H; j++) {
      const rx = Math.min((W / 2) | 0, Math.max(1, Math.round(radiusDeg / Math.max(0.05, Math.cos(lat[j] * DEG)) / 360 * W)));
      const row = j * W; let acc = 0;
      for (let k = -rx; k <= rx; k++) acc += out[row + ((k % W) + W) % W];
      for (let i = 0; i < W; i++) {
        tmp[row + i] = acc / (2 * rx + 1);
        acc += out[row + (i + rx + 1) % W] - out[row + ((i - rx) % W + W) % W];
      }
    }
    for (let i = 0; i < W; i++) {
      for (let j = 0; j < H; j++) {
        let s = 0, n = 0;
        for (let k = Math.max(0, j - ry); k <= Math.min(H - 1, j + ry); k++) { s += tmp[k * W + i]; n++; }
        out[j * W + i] = s / n;
      }
    }
  }
  return out;
}

// Pression de vapeur saturante (hPa), formule de Magnus (Alduchov & Eskridge 1996)
const esat = T => T >= 0 ? 6.1094 * Math.exp(17.625 * T / (T + 243.04)) : 6.1121 * Math.exp(22.587 * T / (T + 273.86));

// ---------------------------------------------------------------------------
// 5. ETP de Thornthwaite (1948), avec la correction de Willmott et al. (1985) au-dessus de 26,5 °C
// ---------------------------------------------------------------------------
function heatIndex(Tm) { let I = 0; for (const t of Tm) if (t > 0) I += Math.pow(t / 5, 1.514); return I; }
function thornthwaite(T, I, dayFrac, monthDays) {
  if (T <= 0 || I <= 0) return 0;
  const a = 6.75e-7 * I * I * I - 7.71e-5 * I * I + 1.792e-2 * I + 0.49239;
  const pet = T >= 26.5 ? -415.85 + 32.24 * T - 0.43 * T * T : 16 * Math.pow(10 * T / I, a);
  return pet * (dayFrac * 24 / 12) * (monthDays / 30);
}

// ---------------------------------------------------------------------------
// Le moteur
// ---------------------------------------------------------------------------
function simulate(planet, params = {}, onProgress) {
  const pr = Object.assign({}, DEFAULTS, params);
  const W = planet.W, H = planet.H, N = W * H, lat = planet.lat, elev = planet.elev, ocean = planet.ocean;
  const R = planet.radius, Rearth = 6.371e6;
  const Omega = 2 * Math.PI / (pr.dayHours * 3600);
  const yearScale = pr.yearDays / 365.25;                       // durée de l'année par rapport à la Terre
  const monthDays = pr.yearDays / 12, monthSec = monthDays * 86400;
  const dl = 2 * Math.PI / W, dph = Math.PI / H;
  const sinl = new Float64Array(H), cosl = new Float64Array(H);
  for (let j = 0; j < H; j++) { sinl[j] = Math.sin(lat[j] * DEG); cosl[j] = Math.max(0.01, Math.cos(lat[j] * DEG)); }
  const progress = (f, msg) => onProgress && onProgress(f, msg);

  // Altitude du sol (0 sur la mer), pente du relief et pression de surface
  const zs = new Float32Array(N); for (let k = 0; k < N; k++) zs[k] = ocean[k] ? 0 : Math.max(0, elev[k]);

  const ins = insolation(lat, pr);
  // Effet de serre du CO2 : forçage radiatif ΔF = 5,35·ln(C/280) W/m² (Myhre et al. 1998)
  const A = pr.A - 5.35 * Math.log(pr.co2 / 280);
  const B = pr.B;
  // Transport de chaleur : proportionnel à la masse d'atmosphère, et plus efficace sur une petite planète
  // (le coefficient sans dimension vaut D_physique / rayon²).
  const D = pr.D * pr.transport * (pr.pressure / 1013) * (Rearth / R) * (Rearth / R);
  const diffuse = makeDiffuser(W, H, lat);

  // État
  const Tsl = new Float64Array(N);                // température ramenée au niveau de la mer
  for (let k = 0; k < N; k++) { const s = sinl[(k / W) | 0]; Tsl[k] = 28 - 45 * s * s; }
  const cap = new Float64Array(N), capDt = new Float64Array(N);
  let cloud = new Float32Array(N).fill(0.55);     // nébulosité (0-1), mise à jour par le cycle de l'eau
  let wet = new Float32Array(N).fill(0.5);        // AET/ETP de l'année d'avant : couvert végétal (albédo)
  const snow = new Float32Array(N);               // neige au sol (mm d'eau)
  const soil = new Float32Array(N).fill(pr.soilCapacity * 0.6);
  let Wv = new Float32Array(N);                   // eau précipitable dans l'air (mm)
  const lapse = pr.lapseRate / 1000;

  const surfT = k => Tsl[k] - lapse * zs[k];
  function albedo(k, j) {
    const T = surfT(k); let as;
    if (ocean[k]) {
      const fi = Math.min(1, Math.max(0, (0.7 - Tsl[k]) / 5));             // part de banquise
      as = (0.06 + 0.04 * sinl[j] * sinl[j]) * (1 - fi) + 0.55 * fi;
    } else {
      const veg = wet[k];
      const bare = 0.14 + 0.2 * (1 - veg);                                  // désert clair, forêt sombre
      const fs = Math.min(1, Math.max(0, (1 - T) / 6)) * (snow[k] > 5 || T < -2 ? 1 : 0.5);
      const asn = 0.75 - 0.3 * veg * Math.min(1, Math.max(0, (T + 30) / 20));   // la forêt masque la neige
      as = bare * (1 - fs) + asn * fs;
    }
    // atmosphère : réflexion par les nuages et l'air (plus forte quand le Soleil est bas),
    // puis la lumière transmise (t) atteint le sol, s'y réfléchit et retraverse l'atmosphère :
    // α = αa + αs·t², t = 1 − αa − 0,12 (0,12 : part absorbée par l'air)
    const aa = 0.06 + 0.28 * cloud[k] + 0.08 * sinl[j] * sinl[j];
    const t = 1 - aa - 0.12;
    return aa + as * t * t;
  }
  function setCap(dt) {
    for (let k = 0; k < N; k++) {
      let c;
      if (ocean[k]) { const fi = Math.min(1, Math.max(0, (0.7 - Tsl[k]) / 5)); c = pr.Cocean * (1 - fi) + pr.Cice * fi; }
      else c = pr.Cland;
      cap[k] = c; capDt[k] = c / dt;
    }
  }
  // Un pas du modèle d'énergie : C·dT/dt = Q·(1 − α) − (A + B·T) + D·∇²T
  function ebmStep(Qrow, dt, capOverride) {
    if (capOverride) { capDt.fill(capOverride / dt); } else setCap(dt);
    for (let j = 0; j < H; j++) {
      const q = Qrow[j];
      for (let i = 0; i < W; i++) {
        const k = j * W + i;
        const asr = q * (1 - albedo(k, j));
        Tsl[k] = (capDt[k] * Tsl[k] + asr - A) / (capDt[k] + B);
      }
    }
    diffuse(Tsl, capDt, D);
  }

  // a) Équilibre annuel rapide (inertie faible) pour partir d'un état proche
  const Qann = new Float64Array(H);
  for (let m = 0; m < 12; m++) for (let j = 0; j < H; j++) Qann[j] += ins.Q[m][j] / 12;
  for (let s = 0; s < 80; s++) ebmStep(Qann, 1 / 48, 0.4);
  progress(0.05, 'Équilibre radiatif');

  // b) Saisons : quelques années de mise en route
  const dtYr = yearScale / (12 * pr.substeps);
  const Tmon = []; for (let m = 0; m < 12; m++) Tmon.push(new Float32Array(N));
  function runMonthEBM(m) {
    const acc = Tmon[m]; acc.fill(0);
    for (let s = 0; s < pr.substeps; s++) {
      ebmStep(ins.Q[m], dtYr);
      for (let k = 0; k < N; k++) acc[k] += surfT(k) / pr.substeps;
    }
  }
  for (let y = 0; y < pr.spinupYears; y++) {
    for (let m = 0; m < 12; m++) runMonthEBM(m);
    progress(0.05 + 0.15 * (y + 1) / pr.spinupYears, 'Saisons');
  }

  // ---------------------------------------------------------------------
  // 3. Pression et vents
  // ---------------------------------------------------------------------
  // Largeur des cellules de Hadley (Held & Hou 1980) : φH ∝ √(g·H·Δh / (Ω²·a²)).
  // Réglée pour donner ~30° sur la Terre ; une planète petite ou lente a des cellules plus larges.
  const phiH = Math.min(60, 0.85 * Math.sqrt(5 * 9.81 * 15000 * (1 / 3) / (3 * Omega * Omega * R * R)) / DEG);
  const phiF = Math.min(88, 2 * phiH);
  const anchors = [[0, -5], [1.1 * phiH, 7], [phiF, -10], [90, 3]].filter((p, i, a) => i === 0 || p[0] > a[i - 1][0] + 1);
  function beltPressure(x) {
    x = Math.abs(x); if (x >= 90) x = 90;
    for (let n = 1; n < anchors.length; n++) {
      if (x <= anchors[n][0]) {
        const [x0, p0] = anchors[n - 1], [x1, p1] = anchors[n];
        const t = (x - x0) / (x1 - x0), s = (1 - Math.cos(Math.PI * t)) / 2;
        return p0 + (p1 - p0) * s;
      }
    }
    return anchors[anchors.length - 1][1];
  }
  const itcz = new Float32Array(W);
  const press = new Float32Array(N), U = new Float32Array(N), V = new Float32Array(N), div = new Float32Array(N);
  function computeWinds(m) {
    const T = Tmon[m];
    // ZCIT (zone de convergence intertropicale) : suit l'équateur thermique, longitude par longitude
    const tsl = new Float32Array(N); for (let k = 0; k < N; k++) tsl[k] = T[k] + lapse * zs[k];
    const raw = new Float32Array(W);
    for (let i = 0; i < W; i++) {
      let mx = -1e9;
      for (let j = 0; j < H; j++) if (Math.abs(lat[j]) <= 30) mx = Math.max(mx, tsl[j * W + i]);
      let sw = 0, sl = 0;
      for (let j = 0; j < H; j++) if (Math.abs(lat[j]) <= 30) { const w = Math.exp((tsl[j * W + i] - mx) / 1.5) * cosl[j]; sw += w; sl += w * lat[j]; }
      raw[i] = sl / sw;
    }
    const rx = Math.round(W / 24);
    for (let i = 0; i < W; i++) { let s = 0; for (let k = -rx; k <= rx; k++) s += raw[((i + k) % W + W) % W]; itcz[i] = Math.max(-25, Math.min(25, s / (2 * rx + 1))); }
    // Anomalie thermique : air chaud → dépression, air froid → anticyclone (~0,9 hPa/°C), lissée sur ~8°
    const zm = new Float64Array(H);
    for (let j = 0; j < H; j++) { let s = 0; for (let i = 0; i < W; i++) s += tsl[j * W + i]; zm[j] = s / W; }
    const th = new Float32Array(N);
    for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) { const k = j * W + i; th[k] = -0.9 * (tsl[k] - zm[j]); }
    blurSphere(th, W, H, lat, 8, 2);
    for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
      const k = j * W + i;
      const s = lat[j] - itcz[i] * (1 - Math.abs(lat[j]) / 90);
      press[k] = pr.pressure + (beltPressure(s) + th[k]) * pr.pressure / 1013;   // écarts ∝ masse de l'atmosphère
    }
    // Vent de surface : équilibre gradient de pression + Coriolis + frottement
    //   r·v + f·k×v = −∇p/ρ  ⇒  u = (r·gx + f·gy)/(r² + f²), v = (r·gy − f·gx)/(r² + f²)
    // Près de l'équateur (f → 0), le vent va des hautes vers les basses pressions ;
    // aux latitudes moyennes, il longe les isobares (vent géostrophique) en les coupant de ~20°.
    const rho = 1.2 * pr.pressure / 1013;
    for (let j = 0; j < H; j++) {
      const f = 2 * Omega * sinl[j], jn = Math.max(0, j - 1), js = Math.min(H - 1, j + 1);
      for (let i = 0; i < W; i++) {
        const k = j * W + i, ie = (i + 1) % W, iw = (i - 1 + W) % W;
        const dpdx = (press[j * W + ie] - press[j * W + iw]) * 100 / (2 * R * cosl[j] * dl);
        const dpdy = (press[jn * W + i] - press[js * W + i]) * 100 / ((js - jn) * R * dph);
        const gx = -dpdx / rho, gy = -dpdy / rho;
        const r = ocean[k] ? 2.5e-5 : 4.5e-5, den = r * r + f * f;
        let u = (r * gx + f * gy) / den, v = (r * gy - f * gx) / den;
        const sp = Math.hypot(u, v); if (sp > 25) { u *= 25 / sp; v *= 25 / sp; }
        U[k] = u; V[k] = v;
      }
    }
    // divergence du vent (s⁻¹) : négative = convergence = air qui monte
    for (let j = 0; j < H; j++) {
      const jn = Math.max(0, j - 1), js = Math.min(H - 1, j + 1);
      for (let i = 0; i < W; i++) {
        const k = j * W + i, ie = (i + 1) % W, iw = (i - 1 + W) % W;
        const dudx = (U[j * W + ie] - U[j * W + iw]) / (2 * R * cosl[j] * dl);
        const dvc = (V[jn * W + i] * cosl[jn] - V[js * W + i] * cosl[js]) / ((js - jn) * R * dph * cosl[j]);
        div[k] = dudx + dvc;
      }
    }
    // la convergence réelle se répartit sur une bande de plusieurs degrés (la ZCIT oscille de jour en jour)
    blurSphere(div, W, H, lat, 6, 2);
  }

  // ---------------------------------------------------------------------
  // 4. Cycle de l'eau dans l'air
  // ---------------------------------------------------------------------
  // Gradients fixes : pente du relief et (plus loin) gradient de température
  const dzdx = new Float32Array(N), dzdy = new Float32Array(N);
  for (let j = 0; j < H; j++) {
    const jn = Math.max(0, j - 1), js = Math.min(H - 1, j + 1);
    for (let i = 0; i < W; i++) {
      const k = j * W + i, ie = (i + 1) % W, iw = (i - 1 + W) % W;
      dzdx[k] = (zs[j * W + ie] - zs[j * W + iw]) / (2 * R * cosl[j] * dl);
      dzdy[k] = (zs[jn * W + i] - zs[js * W + i]) / ((js - jn) * R * dph);
    }
  }
  const Hw = 2500;                                 // hauteur d'échelle de la vapeur d'eau (m)
  // La vapeur est transportée par le vent moyen de la couche humide (0-3 km), pas seulement par
  // le vent du sol : le retour de la cellule de Hadley en altitude compense une partie du flux
  // méridien de surface. On garde 60 % de la composante nord-sud (Peixoto & Oort 1992).
  const VMOIST = 0.6;
  const psurf = k => pr.pressure * Math.exp(-zs[k] / 8000);
  // capacité de la colonne d'air saturée : Ws = ρ·qs·Hw (≈ 65 mm à 27 °C, 2 mm à −20 °C)
  const Wsat = (T, k) => { const e = esat(T), p = psurf(k); return Math.max(0.2, 1.2 * (p / 1013) * 0.622 * e / (p - 0.378 * e) * Hw); };

  const Pmon = [], Emon = [], Smon = [], Wmon = [], Umon = [], Vmon = [], Pres = [], Cmon = [];
  for (let m = 0; m < 12; m++) { Pmon.push(new Float32Array(N)); Emon.push(new Float32Array(N)); Smon.push(new Float32Array(N)); Wmon.push(new Float32Array(N)); Umon.push(new Float32Array(N)); Vmon.push(new Float32Array(N)); Pres.push(new Float32Array(N)); Cmon.push(new Float32Array(N)); }
  let AETprev = null;                             // évapotranspiration réelle de l'année d'avant (mm/mois)
  const PETmon = [], AETmon = [], ROmon = [], SOILmon = [], SNOWmon = [];
  for (let m = 0; m < 12; m++) { PETmon.push(new Float32Array(N)); AETmon.push(new Float32Array(N)); ROmon.push(new Float32Array(N)); SOILmon.push(new Float32Array(N)); SNOWmon.push(new Float32Array(N)); }

  function moisture(m) {
    const T = Tmon[m], dt = 21600, nst = pr.moistSteps, keep = nst / 2;
    const P = Pmon[m], E = Emon[m], Sn = Smon[m], Wm = Wmon[m]; P.fill(0); E.fill(0); Sn.fill(0); Wm.fill(0);
    const ws = new Float32Array(N), Wa = new Float32Array(N), grT = new Float32Array(N), sp = new Float32Array(N);
    const tsl = new Float32Array(N); for (let k = 0; k < N; k++) tsl[k] = T[k] + lapse * zs[k];
    for (let j = 0; j < H; j++) {
      const jn = Math.max(0, j - 1), js = Math.min(H - 1, j + 1);
      for (let i = 0; i < W; i++) {
        const k = j * W + i, ie = (i + 1) % W, iw = (i - 1 + W) % W;
        ws[k] = Wsat(T[k], k);
        sp[k] = Math.hypot(U[k], V[k]);
        const gx = (tsl[j * W + ie] - tsl[j * W + iw]) / (2 * R * cosl[j] * dl), gy = (tsl[jn * W + i] - tsl[js * W + i]) / ((js - jn) * R * dph);
        grT[k] = Math.hypot(gx, gy);
      }
    }
    blurSphere(grT, W, H, lat, 4, 1);
    // évaporation des terres : évapotranspiration réelle de l'année d'avant (sinon estimation)
    const Eland = new Float32Array(N);
    for (let k = 0; k < N; k++) if (!ocean[k]) Eland[k] = AETprev ? AETprev[m][k] / monthSec : Math.max(0, T[k]) * 0.06 / 86400;
    if (!Wv.some(x => x > 0)) for (let k = 0; k < N; k++) Wv[k] = 0.6 * ws[k];
    const kxCoef = pr.eddyK * dt / (R * R);
    for (let st = 0; st < nst; st++) {
      // a) transport par le vent : schéma semi-lagrangien (on remonte la trajectoire de l'air)
      for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
        const k = j * W + i;
        let x = i - U[k] * dt / (R * cosl[j] * dl), y = j + VMOIST * V[k] * dt / (R * dph);
        if (x - i > W / 8) x = i + W / 8; if (i - x > W / 8) x = i - W / 8;
        y = Math.max(0, Math.min(H - 1, y));
        const x0 = Math.floor(x), y0 = Math.floor(y), fx = x - x0, fy = y - y0;
        const xa = ((x0 % W) + W) % W, xb = (xa + 1) % W, ya = y0, yb = Math.min(H - 1, y0 + 1);
        Wa[k] = (Wv[ya * W + xa] * (1 - fx) + Wv[ya * W + xb] * fx) * (1 - fy) + (Wv[yb * W + xa] * (1 - fx) + Wv[yb * W + xb] * fx) * fy;
        // forme conservative ∂W/∂t = −∇·(vW) : l'air qui converge accumule sa vapeur
        Wa[k] *= Math.exp(Math.max(-0.5, Math.min(0.5, -VMOIST * div[k] * dt)));
      }
      // correcteur de masse (comme dans les modèles de prévision) : le transport ne crée ni ne perd d'eau
      { let before = 0, after = 0;
        for (let j = 0; j < H; j++) { const ar = cosl[j]; for (let i = 0; i < W; i++) { before += Wv[j * W + i] * ar; after += Wa[j * W + i] * ar; } }
        const f = after > 0 ? before / after : 1; for (let k = 0; k < N; k++) Wa[k] *= f; }
      // b) sources et puits
      for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
        const k = j * W + i, w = Wa[k], cap = ws[k], rh = Math.min(1.5, w / cap);
        let e;
        if (ocean[k]) {
          // formule globale (bulk) : E = ρ·Ce·|V|·(qs − qa), avec qa = qs·HR de surface
          const fi = Math.min(1, Math.max(0, (0.7 - tsl[k]) / 5));
          const es = esat(tsl[k]), qs = 0.622 * es / (pr.pressure - 0.378 * es);
          const rhs = Math.min(0.98, 0.7 + 0.25 * rh);
          e = 1.2 * (pr.pressure / 1013) * 1.3e-3 * (sp[k] + 1.5) * qs * (1 - rhs) * (1 - 0.9 * fi);   // kg/m²/s = mm/s
        } else e = Eland[k] * Math.min(1, 2.5 * Math.max(0, 1.1 - rh));
        // pluie (mm/s)
        const up = Math.max(0, U[k] * dzdx[k] + V[k] * dzdy[k]);              // montée forcée par le relief (m/s)
        const conv = Math.max(0, -div[k]) * 1500;                                // montée par convergence (m/s)
        const sub = Math.exp(-Math.max(0, div[k]) / 2.5e-6);                     // l'air qui descend sèche
        const r2 = rh * rh;
        let p = Math.max(0, w - cap) / 10800                                     // sursaturation : pluie en ~3 h
          + w * r2 * (0.3 * VMOIST * conv + 0.35 * up) / Hw                      // soulèvement
          + w / (2 * 86400) * Math.max(0, rh - 0.5) / 0.5 * Math.min(1, Math.max(0, (T[k] - 5) / 18)) * sub  // convection (orages), dès que l'air est chaud et humide
          + w / (3 * 86400) * rh * Math.sqrt(rh) * Math.min(2, grT[k] / 8e-6)    // fronts (gradient de température)
          + w / (10 * 86400) * r2 * sub;                                         // pluie de fond
        p = Math.min(p, (w + e * dt) / dt);
        Wv[k] = Math.max(0, w + (e - p) * dt);
        if (st >= keep) {
          const s = 1 / (nst - keep);
          P[k] += p * monthSec * s; E[k] += e * monthSec * s; Wm[k] += Wv[k] * s;
          const fsn = Math.min(1, Math.max(0, (1.5 - T[k]) / 3));                // part de neige
          Sn[k] += p * monthSec * s * fsn;
        }
      }
      // c) mélange par les tourbillons des latitudes moyennes (diffusion implicite)
      diffuse(Wv, 1, kxCoef);
    }
    // nébulosité du mois : air humide = nuageux, air qui descend = ciel clair
    const C = Cmon[m];
    for (let k = 0; k < N; k++) {
      const rh = Wm[k] / ws[k], sub = Math.exp(-Math.max(0, div[k]) / 4e-6);
      C[k] = Math.min(0.95, Math.max(0.05, (0.1 + 0.8 * rh) * (0.55 + 0.45 * sub)));
      Umon[m][k] = U[k]; Vmon[m][k] = V[k]; Pres[m][k] = press[k];
    }
  }

  // ---------------------------------------------------------------------
  // 5. Bilan hydrique du sol (Thornthwaite & Mather 1955), mois par mois
  // ---------------------------------------------------------------------
  let Iheat = new Float32Array(N);
  function updateHeatIndex() { const tm = new Array(12); for (let k = 0; k < N; k++) { for (let m = 0; m < 12; m++) tm[m] = Tmon[m][k]; Iheat[k] = heatIndex(tm); } }
  function waterBalance(m) {
    const Smax = pr.soilCapacity, T = Tmon[m];
    for (let k = 0; k < N; k++) {
      const j = (k / W) | 0;
      if (ocean[k]) { PETmon[m][k] = 0; AETmon[m][k] = Emon[m][k]; ROmon[m][k] = 0; SOILmon[m][k] = 0; SNOWmon[m][k] = 0; continue; }
      const pet = thornthwaite(T[k], Iheat[k], ins.dayFrac[m][j], monthDays);
      const sn = Smon[m][k], rain = Pmon[m][k] - sn;
      snow[k] += sn;
      const melt = Math.min(snow[k], Math.max(0, T[k]) * pr.meltRate * monthDays);
      snow[k] -= melt;
      const input = rain + melt;
      let aet, ro = 0;
      if (input >= pet) {
        aet = pet; soil[k] += input - pet;
        if (soil[k] > Smax) { ro = soil[k] - Smax; soil[k] = Smax; }
      } else {
        // le sol se dessèche de plus en plus difficilement : perte = S·(1 − e^(−déficit/Smax))
        const loss = soil[k] * (1 - Math.exp(-(pet - input) / Smax));
        soil[k] -= loss; aet = input + loss;
      }
      // les glaciers (neige qui ne fond jamais) s'écoulent : on plafonne le stock
      if (snow[k] > 5000) { ro += snow[k] - 5000; snow[k] = 5000; }
      PETmon[m][k] = pet; AETmon[m][k] = aet; ROmon[m][k] = ro; SOILmon[m][k] = soil[k] / Smax; SNOWmon[m][k] = snow[k];
    }
  }

  // c) Années couplées : température ↔ nuages ↔ pluie ↔ sol ↔ végétation
  updateHeatIndex();
  for (let y = 0; y < pr.years; y++) {
    for (let m = 0; m < 12; m++) {
      if (y > 0) cloud = Cmon[m];
      runMonthEBM(m);
      computeWinds(m);
      moisture(m);
      progress(0.2 + 0.75 * (y * 12 + m + 1) / (12 * pr.years), 'Année ' + (y + 1) + ', mois ' + (m + 1));
    }
    updateHeatIndex();
    for (let m = 0; m < 12; m++) waterBalance(m);
    AETprev = AETmon.map(a => Float32Array.from(a));
    // couvert végétal pour l'albédo : AET/ETP annuels
    for (let k = 0; k < N; k++) {
      if (ocean[k]) continue;
      let a = 0, p = 0; for (let m = 0; m < 12; m++) { a += AETmon[m][k]; p += PETmon[m][k]; }
      wet[k] = p > 0 ? Math.min(1, a / p) : 0;
    }
  }
  // une seconde passe du bilan hydrique avec l'état du sol en fin d'année : régime établi
  for (let m = 0; m < 12; m++) waterBalance(m);

  // ---------------------------------------------------------------------
  // Résumés annuels
  // ---------------------------------------------------------------------
  const ann = {
    T: new Float32Array(N), P: new Float32Array(N), Thot: new Float32Array(N), Tcold: new Float32Array(N),
    PET: new Float32Array(N), AET: new Float32Array(N), runoff: new Float32Array(N), deficit: new Float32Array(N),
    snowMax: new Float32Array(N), gdd5: new Float32Array(N), npp: new Float32Array(N), aridity: new Float32Array(N),
    seasonality: new Float32Array(N),
  };
  for (let k = 0; k < N; k++) {
    let t = 0, p = 0, hot = -1e9, cold = 1e9, pet = 0, aet = 0, ro = 0, sm = 0, g = 0;
    for (let m = 0; m < 12; m++) {
      const tm = Tmon[m][k]; t += tm / 12; p += Pmon[m][k]; if (tm > hot) hot = tm; if (tm < cold) cold = tm;
      pet += PETmon[m][k]; aet += AETmon[m][k]; ro += ROmon[m][k]; sm = Math.max(sm, SNOWmon[m][k]); g += Math.max(0, tm - 5) * monthDays;
    }
    ann.T[k] = t; ann.P[k] = p; ann.Thot[k] = hot; ann.Tcold[k] = cold; ann.PET[k] = pet; ann.AET[k] = aet;
    ann.runoff[k] = ro; ann.deficit[k] = Math.max(0, pet - aet); ann.snowMax[k] = sm; ann.gdd5[k] = g;
    ann.aridity[k] = pet > 0 ? p / pet : (ocean[k] ? 0 : 9);
    ann.seasonality[k] = hot - cold;
    // Productivité primaire nette, modèle de Miami (Lieth 1975), g de matière sèche/m²/an
    if (!ocean[k]) {
      const nT = 3000 / (1 + Math.exp(1.315 - 0.119 * t)), nP = 3000 * (1 - Math.exp(-0.000664 * p));
      ann.npp[k] = hot < 0 ? 0 : Math.min(nT, nP);
    }
  }

  // ---------------------------------------------------------------------
  // Fleuves : écoulement D8 après comblement des cuvettes (priority-flood, Barnes et al. 2014)
  // ---------------------------------------------------------------------
  const rivers = routeRunoff(planet, ann.runoff, pr.yearDays, ROmon);

  progress(1, 'Terminé');
  return {
    params: pr, W, H, N, phiH, phiF, decl: ins.decl, insolation: ins.Q,
    monthly: { T: Tmon, P: Pmon, snowfall: Smon, E: Emon, PET: PETmon, AET: AETmon, runoff: ROmon, soil: SOILmon, snow: SNOWmon, U: Umon, V: Vmon, pressure: Pres, cloud: Cmon, Wv: Wmon },
    annual: ann, discharge: rivers.discharge, dischargeMonthly: rivers.monthly, basin: rivers.basin, downstream: rivers.down,
  };
}

function routeRunoff(planet, runoff, yearDays, monthlyRunoff) {
  const W = planet.W, H = planet.H, N = W * H, z = planet.elev, ocean = planet.ocean;
  const filled = new Float32Array(N), done = new Uint8Array(N), down = new Int32Array(N).fill(-1);
  // file de priorité (tas binaire) sur l'altitude comblée
  const heap = [], hz = [];
  const push = (k, h) => { heap.push(k); hz.push(h); let i = heap.length - 1; while (i > 0) { const p = (i - 1) >> 1; if (hz[p] <= hz[i]) break; [heap[p], heap[i]] = [heap[i], heap[p]]; [hz[p], hz[i]] = [hz[i], hz[p]]; i = p; } };
  const pop = () => { const k = heap[0], last = heap.pop(), lh = hz.pop(); if (heap.length) { heap[0] = last; hz[0] = lh; let i = 0; for (;;) { const l = 2 * i + 1, r = l + 1; let s = i; if (l < heap.length && hz[l] < hz[s]) s = l; if (r < heap.length && hz[r] < hz[s]) s = r; if (s === i) break; [heap[s], heap[i]] = [heap[i], heap[s]]; [hz[s], hz[i]] = [hz[i], hz[s]]; i = s; } } return k; };
  const nb = (k, f) => { const j = (k / W) | 0, i = k % W; for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) { if (!di && !dj) continue; const jj = j + dj; if (jj < 0 || jj >= H) continue; f(jj * W + ((i + di + W) % W)); } };
  for (let k = 0; k < N; k++) if (ocean[k]) { done[k] = 1; filled[k] = z[k]; }
  for (let k = 0; k < N; k++) if (ocean[k]) nb(k, n => { if (!done[n]) { done[n] = 1; filled[n] = Math.max(z[n], 0); down[n] = k; push(n, filled[n]); } });
  while (heap.length) {
    const k = pop();
    nb(k, n => { if (!done[n]) { done[n] = 1; filled[n] = Math.max(z[n], filled[k] + 0.01); down[n] = k; push(n, filled[n]); } });
  }
  // cumul de l'eau, de l'amont vers l'aval (ordre décroissant d'altitude comblée)
  const order = Array.from({ length: N }, (_, k) => k).filter(k => !ocean[k]).sort((a, b) => filled[b] - filled[a]);
  const q = new Float32Array(N), basin = new Float32Array(N), sec = yearDays * 86400;
  // débit de chaque mois : même routage avec l'écoulement du mois (sans délai de propagation)
  const qm = monthlyRunoff ? monthlyRunoff.map(() => new Float32Array(N)) : [];
  for (const k of order) {
    const a = planet.area[(k / W) | 0], d = down[k], land = d >= 0 && !ocean[d];
    q[k] += runoff[k] / 1000 * a / sec;                          // m³/s produits dans la case
    basin[k] += a / 1e6;                                          // bassin versant (km²)
    if (land) { q[d] += q[k]; basin[d] += basin[k]; }
    for (let m = 0; m < qm.length; m++) { qm[m][k] += monthlyRunoff[m][k] / 1000 * a / (sec / 12); if (land) qm[m][d] += qm[m][k]; }
  }
  return { discharge: q, monthly: qm, basin, down };
}

const Climat = { DEFAULTS, simulate, insolation, dailyInsolation, solarLongitude, thornthwaite, heatIndex, esat, blurSphere, makeDiffuser };
root.Climat = Climat;
if (typeof module !== 'undefined') module.exports = Climat;
})(typeof self !== 'undefined' ? self : globalThis);
