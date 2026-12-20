// planete.js : la planète entière, à l'échelle globale (aucun affichage ici).
// Grille latitude-longitude régulière (« équirectangulaire ») de W × H cases.
// Case (i, j) : longitude λ = -180 + (i + 0,5)·360/W, latitude φ = 90 - (j + 0,5)·180/H.
// Indice k = j·W + i. Avec W = 360, une case fait 1° (≈ 111 km sur une planète comme la Terre).
//
// Champs :
//   elev   altitude du sol (m), négative sous la mer
//   ocean  1 si la case est sous la mer
//   lat, lon (degrés) de chaque ligne / colonne, aire (m²) de chaque ligne
//
// Le relief est tiré d'un bruit 3D évalué SUR LA SPHÈRE (pas sur le rectangle) :
// aucune couture à la longitude 180° et pas d'étirement aux pôles.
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

// Bruit de valeur 3D (interpolation quintique), en octaves.
function makeNoise3(rand) {
  const p = new Uint16Array(512), v = new Float32Array(256);
  for (let i = 0; i < 256; i++) { p[i] = i; v[i] = rand() * 2 - 1; }
  for (let i = 255; i > 0; i--) { const j = (rand() * (i + 1)) | 0; const t = p[i]; p[i] = p[j]; p[j] = t; }
  for (let i = 0; i < 256; i++) p[i + 256] = p[i];
  const h = (x, y, z) => v[p[p[p[x & 255] + (y & 255)] + (z & 255)]];
  const q = t => t * t * t * (t * (t * 6 - 15) + 10);
  function n3(x, y, z) {
    const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z);
    const fx = x - xi, fy = y - yi, fz = z - zi, u = q(fx), w = q(fy), s = q(fz);
    const l = (a, b, t) => a + (b - a) * t;
    return l(
      l(l(h(xi, yi, zi), h(xi + 1, yi, zi), u), l(h(xi, yi + 1, zi), h(xi + 1, yi + 1, zi), u), w),
      l(l(h(xi, yi, zi + 1), h(xi + 1, yi, zi + 1), u), l(h(xi, yi + 1, zi + 1), h(xi + 1, yi + 1, zi + 1), u), w), s);
  }
  return {
    fbm(x, y, z, oct, lac = 2.03) {
      let a = 1, f = 1, s = 0, n = 0;
      for (let o = 0; o < oct; o++) { s += a * n3(x * f + o * 19.1, y * f - o * 7.7, z * f + o * 3.3); n += a; a *= 0.5; f *= lac; }
      return s / n;
    },
    // bruit « en crêtes » (Musgrave) : lignes de crête comme des chaînes de montagnes
    ridged(x, y, z, oct) {
      let a = 1, f = 1, s = 0, n = 0;
      for (let o = 0; o < oct; o++) { const r = 1 - Math.abs(n3(x * f + 41 + o, y * f - 13, z * f + 7)); s += a * r * r; n += a; a *= 0.5; f *= 2.1; }
      return s / n;
    },
  };
}

const DEFAULTS = {
  seed: 3,
  W: 360, H: 180,          // résolution de la grille (360 × 180 = 1°)
  radius_km: 6371,         // rayon de la planète
  oceanFraction: 0.68,     // part de la surface sous la mer
  continentScale: 1.4,     // plus grand = continents plus petits et plus nombreux
  mountainHeight: 4200,    // hauteur typique des grandes chaînes (m)
  oceanDepth: 4200,        // profondeur typique des plaines abyssales (m)
};

class Planete {
  constructor(params = {}) {
    this.params = Object.assign({}, DEFAULTS, params);
    this.generate();
  }

  generate() {
    const pr = this.params, W = pr.W, H = pr.H, N = W * H;
    const rand = mulberry32(pr.seed >>> 0), nz = makeNoise3(rand);
    this.W = W; this.H = H; this.N = N; this.radius = pr.radius_km * 1000;
    const lat = this.lat = new Float32Array(H), lon = this.lon = new Float32Array(W);
    const area = this.area = new Float64Array(H);           // aire d'une case de la ligne j (m²)
    const R = this.radius, dl = 2 * Math.PI / W;
    for (let j = 0; j < H; j++) {
      lat[j] = 90 - (j + 0.5) * 180 / H;
      const p1 = (90 - j * 180 / H) * Math.PI / 180, p2 = (90 - (j + 1) * 180 / H) * Math.PI / 180;
      area[j] = R * R * dl * (Math.sin(p1) - Math.sin(p2));
    }
    for (let i = 0; i < W; i++) lon[i] = -180 + (i + 0.5) * 360 / W;

    // 1) Champ « continental » brut sur la sphère, avec distorsion de domaine (domain warping)
    //    pour des côtes découpées et des continents de formes variées.
    const raw = new Float32Array(N), rid = new Float32Array(N);
    const cs = pr.continentScale, ox = rand() * 100, oy = rand() * 100, oz = rand() * 100;
    for (let j = 0; j < H; j++) {
      const ph = lat[j] * Math.PI / 180, cp = Math.cos(ph), sp = Math.sin(ph);
      for (let i = 0; i < W; i++) {
        const la = lon[i] * Math.PI / 180;
        const x = cp * Math.cos(la), y = cp * Math.sin(la), z = sp;
        const wx = nz.fbm(x * 1.3 + ox, y * 1.3, z * 1.3, 3), wy = nz.fbm(x * 1.3, y * 1.3 + oy, z * 1.3, 3), wz = nz.fbm(x * 1.3, y * 1.3, z * 1.3 + oz, 3);
        const X = x + 0.45 * wx, Y = y + 0.45 * wy, Z = z + 0.45 * wz;
        const k = j * W + i;
        raw[k] = nz.fbm(X * cs + ox, Y * cs + oy, Z * cs + oz, 7);
        rid[k] = nz.ridged(X * 3.2, Y * 3.2, Z * 3.2, 5);
      }
    }

    // 2) Niveau de la mer choisi pour obtenir la part d'océan voulue (quantile pondéré par l'aire).
    const order = Array.from({ length: N }, (_, k) => k).sort((a, b) => raw[a] - raw[b]);
    let tot = 0; for (let j = 0; j < H; j++) tot += area[j] * W;
    let acc = 0, sea = raw[order[0]];
    for (const k of order) { acc += area[(k / W) | 0]; if (acc >= pr.oceanFraction * tot) { sea = raw[k]; break; } }
    let mx = -1e9, mn = 1e9; for (let k = 0; k < N; k++) { if (raw[k] > mx) mx = raw[k]; if (raw[k] < mn) mn = raw[k]; }

    // 3) Altitude. Terres : montée douce depuis la côte + chaînes de montagnes (bruit en crêtes)
    //    plus fortes à l'intérieur. Mer : plateau continental (~ -130 m) puis talus et plaine abyssale.
    const elev = this.elev = new Float32Array(N), ocean = this.ocean = new Uint8Array(N);
    for (let k = 0; k < N; k++) {
      const e = raw[k] - sea;
      if (e >= 0) {
        const t = e / (mx - sea);                          // 0 sur la côte, 1 au point le plus haut
        const inland = Math.min(1, t * 4);
        const mont = Math.pow(Math.max(0, rid[k] - 0.55) / 0.45, 2) * inland;
        elev[k] = 5 + 900 * Math.pow(t, 1.3) + pr.mountainHeight * (0.25 * t + mont);
      } else {
        const t = -e / (sea - mn);
        elev[k] = -(30 + 100 * Math.min(1, t * 12) + pr.oceanDepth * Math.min(1, Math.max(0, (t - 0.08) * 2.2)) * (0.8 + 0.4 * rid[k]));
        ocean[k] = 1;
      }
    }
    let land = 0; for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) if (!ocean[j * W + i]) land += area[j];
    this.landFraction = land / tot;
    let hi = -1e9, lo = 1e9; for (let k = 0; k < N; k++) { if (elev[k] > hi) hi = elev[k]; if (elev[k] < lo) lo = elev[k]; }
    this.maxElev = hi; this.minElev = lo;
  }

  // indice de la case qui contient (lat, lon) en degrés
  index(latDeg, lonDeg) {
    const i = ((Math.floor((lonDeg + 180) / 360 * this.W) % this.W) + this.W) % this.W;
    const j = Math.min(this.H - 1, Math.max(0, Math.floor((90 - latDeg) / 180 * this.H)));
    return j * this.W + i;
  }
}

Planete.DEFAULTS = DEFAULTS;
Planete.makeNoise3 = makeNoise3;
Planete.mulberry32 = mulberry32;
root.Planete = Planete;
if (typeof module !== 'undefined') module.exports = Planete;
})(typeof self !== 'undefined' ? self : globalThis);
