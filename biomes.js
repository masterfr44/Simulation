// biomes.js : classer le climat en biomes, puis descendre à l'échelle de la carte locale.
//
//  1. Köppen-Geiger (règles de Peel, Finlayson & McMahon 2007) : 30 classes climatiques.
//  2. Zones de vie de Holdridge (1947, 1967) : biotempérature, pluie, rapport ETP/pluie.
//  3. Biomes de Whittaker (1975) : température et pluie annuelles.
//  4. Descente d'échelle : climat d'une case de la planète → conditions de chaque mètre de la
//     carte locale (altitude, exposition, humidité du sol), puis plantes qui peuvent y pousser
//     d'après leurs indices d'Ellenberg et leur résistance au gel.
// Aucune dépendance : fonctionne dans le navigateur, un Web Worker ou Node.
(function (root) {
'use strict';

// ---------------------------------------------------------------------------
// 1. Köppen-Geiger
// ---------------------------------------------------------------------------
// T, P : 12 valeurs mensuelles (°C, mm). lat : latitude (°), pour savoir quel semestre est l'été.
const KOPPEN = {
  Af: ['Équatorial humide', '#0000fe'], Am: ['Mousson tropicale', '#0077ff'], Aw: ['Savane tropicale', '#46a9fa'],
  BWh: ['Désert chaud', '#fe0000'], BWk: ['Désert froid', '#fe9695'], BSh: ['Steppe chaude', '#f5a301'], BSk: ['Steppe froide', '#ffdb63'],
  Csa: ['Méditerranéen, été chaud', '#ffff00'], Csb: ['Méditerranéen, été tiède', '#c6c700'], Csc: ['Méditerranéen, été frais', '#969600'],
  Cwa: ['Subtropical, hiver sec', '#96ff96'], Cwb: ['Montagnard, hiver sec', '#63c764'], Cwc: ['Montagnard frais, hiver sec', '#329633'],
  Cfa: ['Subtropical humide', '#c6ff4e'], Cfb: ['Océanique', '#66ff33'], Cfc: ['Océanique froid', '#33c701'],
  Dsa: ['Continental, été sec et chaud', '#ff00fe'], Dsb: ['Continental, été sec et tiède', '#c600c7'], Dsc: ['Subarctique, été sec', '#963295'], Dsd: ['Subarctique extrême, été sec', '#966495'],
  Dwa: ['Continental, hiver sec, été chaud', '#abb1ff'], Dwb: ['Continental, hiver sec, été tiède', '#5a77db'], Dwc: ['Subarctique, hiver sec', '#4c51b5'], Dwd: ['Subarctique extrême, hiver sec', '#320087'],
  Dfa: ['Continental humide, été chaud', '#00ffff'], Dfb: ['Continental humide, été tiède', '#38c7ff'], Dfc: ['Subarctique (taïga)', '#007e7d'], Dfd: ['Subarctique extrême', '#00455e'],
  ET: ['Toundra', '#b2b2b2'], EF: ['Glace permanente', '#686868'],
};
const KOPPEN_CODES = Object.keys(KOPPEN);

function koppen(T, P, lat) {
  let MAT = 0, MAP = 0, Thot = -1e9, Tcold = 1e9, n10 = 0;
  for (let m = 0; m < 12; m++) { MAT += T[m] / 12; MAP += P[m]; if (T[m] > Thot) Thot = T[m]; if (T[m] < Tcold) Tcold = T[m]; if (T[m] >= 10) n10++; }
  // été = avril-septembre dans l'hémisphère nord, octobre-mars dans le sud
  const north = lat >= 0, summer = m => north ? (m >= 3 && m <= 8) : (m <= 2 || m >= 9);
  let Ps = 0, Pw = 0, Pdry = 1e9, Psdry = 1e9, Pwdry = 1e9, Pswet = 0, Pwwet = 0;
  for (let m = 0; m < 12; m++) {
    Pdry = Math.min(Pdry, P[m]);
    if (summer(m)) { Ps += P[m]; Psdry = Math.min(Psdry, P[m]); Pswet = Math.max(Pswet, P[m]); }
    else { Pw += P[m]; Pwdry = Math.min(Pwdry, P[m]); Pwwet = Math.max(Pwwet, P[m]); }
  }
  // seuil d'aridité (mm) : 2·MAT, + 28 si la pluie tombe surtout l'été, + 14 si elle est répartie
  const Pth = Pw >= 0.7 * MAP ? 2 * MAT : Ps >= 0.7 * MAP ? 2 * MAT + 28 : 2 * MAT + 14;
  if (Thot < 10) return Thot > 0 ? 'ET' : 'EF';
  if (MAP < 10 * Pth) return (MAP < 5 * Pth ? 'BW' : 'BS') + (MAT >= 18 ? 'h' : 'k');
  if (Tcold >= 18) return Pdry >= 60 ? 'Af' : Pdry >= 100 - MAP / 25 ? 'Am' : 'Aw';
  let second;
  if (Psdry < 40 && Psdry < Pwwet / 3) second = 's';
  else if (Pwdry < Pswet / 10) second = 'w';
  else second = 'f';
  let third;
  if (Thot >= 22) third = 'a';
  else if (n10 >= 4) third = 'b';
  else if (Tcold < -38) third = 'd';
  else third = 'c';
  if (Tcold > 0) { if (third === 'd') third = 'c'; return 'C' + second + third; }
  return 'D' + second + third;
}

// ---------------------------------------------------------------------------
// 2. Zones de vie de Holdridge
// ---------------------------------------------------------------------------
// Biotempérature : moyenne des températures en ne gardant que 0-30 °C (au-delà, la plante ne profite plus)
// ETP de Holdridge = 58,93 × biotempérature (mm/an) ; rapport d'ETP = ETP / pluie.
const HOLDRIDGE_BELTS = [
  // [nom de l'étage, biotempérature max, zones de la plus sèche à la plus humide, province (indice) de la première]
  ['polaire', 1.5, ['Désert polaire'], 0],
  ['subpolaire', 3, ['Toundra sèche', 'Toundra humide', 'Toundra très humide', 'Toundra pluviale'], 4],
  ['boréal', 6, ['Désert boréal', 'Fourré sec boréal', 'Forêt humide boréale', 'Forêt très humide boréale', 'Forêt pluviale boréale'], 3],
  ['tempéré froid', 12, ['Désert tempéré froid', 'Désert buissonnant tempéré froid', 'Steppe', 'Forêt humide tempérée froide', 'Forêt très humide tempérée froide', 'Forêt pluviale tempérée froide'], 2],
  ['tempéré chaud', 24, ['Désert tempéré chaud', 'Désert buissonnant tempéré chaud', 'Steppe épineuse', 'Forêt sèche tempérée chaude', 'Forêt humide tempérée chaude', 'Forêt très humide tempérée chaude', 'Forêt pluviale tempérée chaude'], 1],
  ['subtropical', 24, ['Désert subtropical', 'Désert buissonnant subtropical', 'Forêt épineuse subtropicale', 'Forêt sèche subtropicale', 'Forêt humide subtropicale', 'Forêt très humide subtropicale', 'Forêt pluviale subtropicale'], 1],
  ['tropical', 99, ['Désert tropical', 'Désert buissonnant tropical', 'Forêt épineuse tropicale', 'Forêt très sèche tropicale', 'Forêt sèche tropicale', 'Forêt humide tropicale', 'Forêt très humide tropicale', 'Forêt pluviale tropicale'], 0],
];
// provinces d'humidité selon le rapport d'ETP (0 = superaride ... 7 = superhumide)
const PROVINCES = ['superaride', 'peraride', 'aride', 'semi-aride', 'subhumide', 'humide', 'perhumide', 'superhumide'];
const HOLDRIDGE_LIST = [];
HOLDRIDGE_BELTS.forEach((b, bi) => b[2].forEach((z, zi) => HOLDRIDGE_LIST.push({ belt: bi, zone: zi, name: z })));

function holdridge(T, P, Tcold) {
  let bt = 0, MAP = 0;
  for (let m = 0; m < 12; m++) { const t = T[m]; bt += (t > 0 && t < 30 ? t : t >= 30 ? 30 : 0) / 12; MAP += P[m]; }
  const pet = 58.93 * bt, petr = MAP > 0 ? pet / MAP : 99;
  // province : PETR 16-32 superaride, 8-16 peraride, … , 0,125-0,25 superhumide
  const prov = Math.max(0, Math.min(7, Math.floor(4 - Math.log2(Math.max(petr, 1e-3)))));
  let bi;
  if (bt < 1.5) bi = 0; else if (bt < 3) bi = 1; else if (bt < 6) bi = 2; else if (bt < 12) bi = 3;
  else if (bt < 24) bi = Tcold > 0 ? 5 : 4;      // ligne de gel : sans mois de gel = subtropical
  else bi = 6;
  const belt = HOLDRIDGE_BELTS[bi], first = belt[3], zones = belt[2];
  const zi = Math.max(0, Math.min(zones.length - 1, prov - first));
  return { biotemperature: bt, pet, petRatio: petr, province: PROVINCES[prov], belt: belt[0], zone: zones[zi], index: HOLDRIDGE_LIST.findIndex(z => z.belt === bi && z.zone === zi) };
}

// ---------------------------------------------------------------------------
// 3. Biomes de Whittaker (1975), frontières simplifiées du diagramme température-pluie
// ---------------------------------------------------------------------------
const WHITTAKER = [
  ['Toundra', '#c1e1dd'],
  ['Forêt boréale (taïga)', '#a5c790'],
  ['Désert froid / steppe', '#dcbb50'],
  ['Prairie et steppe tempérées', '#d8d27a'],
  ['Bois et garrigue', '#b38b3e'],
  ['Forêt tempérée décidue', '#75a95e'],
  ['Forêt pluviale tempérée', '#2f8a5b'],
  ['Désert subtropical', '#e5c38c'],
  ['Savane', '#a09700'],
  ['Forêt tropicale saisonnière', '#3a8b2f'],
  ['Forêt tropicale humide', '#156c2a'],
  ['Glace', '#f2f6fa'],
];
function whittaker(MAT, MAP, Thot) {
  const P = MAP / 10;                                  // le diagramme est en cm
  if (Thot < 0) return 11;
  if (MAT < -5) return 0;
  if (MAT < 3) return P < 25 ? (MAT < -2 ? 0 : 2) : 1;
  if (MAT < 20) {
    const pd = 15 + 1 * MAT, pg = 30 + 1.8 * MAT, pw = 50 + 2.5 * MAT, pr = 200 + 5 * MAT;
    if (P < pd) return 2;
    if (P < pg) return 3;
    if (P < pw) return 4;
    if (P < pr) return 5;
    return 6;
  }
  if (P < 40) return 7;
  if (P < 130) return 8;
  if (P < 250) return 9;
  return 10;
}

// ---------------------------------------------------------------------------
// Classer toute la planète
// ---------------------------------------------------------------------------
function classify(planet, clim) {
  const { W, H, N } = clim, M = clim.monthly, A = clim.annual;
  const kop = new Uint8Array(N), hol = new Uint8Array(N), wh = new Uint8Array(N);
  const T = new Array(12), P = new Array(12);
  for (let k = 0; k < N; k++) {
    if (planet.ocean[k]) { kop[k] = 255; hol[k] = 255; wh[k] = 255; continue; }
    for (let m = 0; m < 12; m++) { T[m] = M.T[m][k]; P[m] = M.P[m][k]; }
    const lat = planet.lat[(k / W) | 0];
    kop[k] = KOPPEN_CODES.indexOf(koppen(T, P, lat));
    hol[k] = holdridge(T, P, A.Tcold[k]).index;
    wh[k] = whittaker(A.T[k], A.P[k], A.Thot[k]);
  }
  return { koppen: kop, holdridge: hol, whittaker: wh };
}

// ---------------------------------------------------------------------------
// 4. Descente d'échelle vers la carte locale
// ---------------------------------------------------------------------------
// Climat d'un point quelconque de la planète : interpolation bilinéaire des 4 cases voisines.
function climatAuPoint(planet, clim, latDeg, lonDeg) {
  const W = clim.W, H = clim.H;
  const x = (lonDeg + 180) / 360 * W - 0.5, y = (90 - latDeg) / 180 * H - 0.5;
  const x0 = Math.floor(x), y0 = Math.max(0, Math.min(H - 2, Math.floor(y))), fx = x - x0, fy = Math.max(0, Math.min(1, y - y0));
  const ks = [[x0, y0, (1 - fx) * (1 - fy)], [x0 + 1, y0, fx * (1 - fy)], [x0, y0 + 1, (1 - fx) * fy], [x0 + 1, y0 + 1, fx * fy]]
    .map(([i, j, w]) => [j * W + ((i % W) + W) % W, w]);
  // on privilégie les cases de terre (une côte ne doit pas recevoir le climat de la mer)
  let land = ks.filter(([k]) => !planet.ocean[k]); if (!land.length) land = ks;
  const sw = land.reduce((s, [, w]) => s + w, 0) || 1;
  const avg = arr => land.reduce((s, [k, w]) => s + arr[k] * w, 0) / sw;
  const out = { lat: latDeg, lon: lonDeg, elevRef: land.reduce((s, [k, w]) => s + Math.max(0, planet.elev[k]) * w, 0) / sw, T: [], P: [], PET: [] };
  for (let m = 0; m < 12; m++) { out.T.push(avg(clim.monthly.T[m])); out.P.push(avg(clim.monthly.P[m])); out.PET.push(avg(clim.monthly.PET[m])); }
  out.MAT = out.T.reduce((a, b) => a + b) / 12; out.MAP = out.P.reduce((a, b) => a + b);
  out.Thot = Math.max(...out.T); out.Tcold = Math.min(...out.T);
  out.AET = avg(clim.annual.AET); out.PETann = avg(clim.annual.PET);
  return out;
}

// Conditions en un point de la carte locale.
//   c    : résultat de climatAuPoint (ou un climat donné à la main : T, P, PET sur 12 mois, elevRef)
//   loc  : { alt (m), slope (°), aspect (° depuis le nord, sens horaire), humidity (0-1, terrain.js), water }
// Retourne la température corrigée par l'altitude et l'exposition, l'humidité du sol qui combine
// le relief local et le bilan hydrique du climat, et les équivalents des indices d'Ellenberg.
function conditionsLocales(c, loc, lapseRate = 6.5) {
  const dz = (loc.alt ?? c.elevRef) - (c.elevRef ?? 0);
  // Exposition : une pente tournée vers l'équateur reçoit plus de soleil. Rapport d'éclairement
  // d'une pente au soleil de midi moyen ≈ cos(i)/cos(z) ; on convertit en °C (≈ +2 °C pour 20° plein sud à 47°N).
  const s = (loc.slope || 0) * Math.PI / 180, asp = (loc.aspect || 0) * Math.PI / 180;
  const zen = Math.abs(c.lat || 45) * Math.PI / 180;               // angle zénithal moyen à midi
  const toEq = (c.lat || 45) >= 0 ? Math.cos(asp - Math.PI) : Math.cos(asp); // 1 = face à l'équateur
  const ratio = Math.max(0, Math.cos(zen - s * toEq)) / Math.max(0.05, Math.cos(zen));
  const dTexpo = 3 * (Math.min(2, ratio) - 1);
  const T = c.T.map(t => t - lapseRate * dz / 1000 + dTexpo);
  const MAT = T.reduce((a, b) => a + b) / 12, Tcold = Math.min(...T), Thot = Math.max(...T);
  // Humidité : le terrain local répartit l'eau (creux humides, crêtes sèches), le climat fixe le niveau.
  // terrain.js est réglé pour une plaine tempérée humide (AET/ETP ≈ 0,85) : on décale autour de cette référence.
  const wc = c.PETann > 0 ? Math.min(1.2, c.MAP / c.PETann) : 1.2;   // indice d'humidité du climat P/ETP
  const shift = 0.45 * Math.tanh((wc - 1) * 1.2);
  let h = loc.water ? 1 : Math.min(1, Math.max(0, (loc.humidity ?? 0.5) + shift));
  // indices d'Ellenberg équivalents : F (humidité 1-12) et T (chaleur 1-9)
  const F = loc.water ? 12 : 1 + 9 * h;
  const Tell = Math.max(1, Math.min(9, (MAT + 3) / 2));
  return { T, MAT, Tcold, Thot, humidity: h, F, Tell, climateWetness: wc, dTaltitude: -lapseRate * dz / 1000, dTexposition: dTexpo };
}

// Aptitude d'une espèce (fiche du dossier plantes/) aux conditions d'un point, de 0 à 1.
function aptitude(esp, cond) {
  // humidité : triangle [min, optimum, max] de la fiche
  let fH;
  if (esp.eau_libre) fH = cond.F >= 11 ? 1 : 0;
  else if (cond.F >= 11) fH = 0;                       // plante terrestre dans l'eau libre
  else if (esp.humidite_sol_simulation) {
    const [lo, op, hi] = esp.humidite_sol_simulation, h = cond.humidity;
    fH = h < lo || h > hi ? 0 : h <= op ? (op > lo ? 0.2 + 0.8 * (h - lo) / (op - lo) : 1) : (hi > op ? 0.2 + 0.8 * (hi - h) / (hi - op) : 1);
  } else fH = cond.humidity > 0.08 && cond.humidity < 0.95 ? 1 : 0;   // indifférente, sauf extrêmes
  // chaleur : écart à l'indice T d'Ellenberg (null = indifférente)
  const te = esp.ellenberg && esp.ellenberg.T_temperature;
  // plage optimale [bas, haut] de la fiche :
  //  - le mois le plus froid ne doit pas dépasser bas + 2 °C : une plante de climat à saisons
  //    ne pousse pas sous les tropiques, où il n'y a jamais de saison fraîche ;
  //  - pour une espèce indifférente (T = null), l'été ne doit être ni trop chaud ni trop froid.
  const opt = esp.temperature_C && esp.temperature_C.optimum;
  let fT = te == null ? 1 : Math.exp(-Math.pow((cond.Tell - te) / 1.5, 2));
  if (opt) {
    fT *= Math.exp(-Math.pow(Math.max(0, cond.Tcold - (opt[0] + 2)) / 2, 2));
    if (te == null) fT *= Math.exp(-Math.pow(Math.max(0, cond.Thot - opt[1], opt[0] - 8 - cond.Thot) / 3, 2));
  }
  // gel : le froid extrême d'un hiver ≈ mois le plus froid − 15 °C
  const gel = esp.temperature_C && esp.temperature_C.resistance_gel;
  const fG = gel == null ? 1 : cond.Tcold - 15 >= gel ? 1 : Math.max(0, 1 - (gel - (cond.Tcold - 15)) / 8);
  // saison de croissance : il faut des mois au-dessus du seuil de croissance
  const seuil = esp.temperature_C && esp.temperature_C.seuil_croissance;
  const nm = seuil == null ? 12 : cond.T.filter(t => t >= seuil).length;
  const fS = Math.min(1, nm / 3);
  // chaleur extrême : le jour le plus chaud d'un été ≈ mois le plus chaud + 8 °C
  const tmax = esp.temperature_C && esp.temperature_C.maximum_supporte;
  const fC = tmax == null ? 1 : cond.Thot + 8 <= tmax ? 1 : Math.max(0, 1 - (cond.Thot + 8 - tmax) / 4);
  return { score: fH * fT * fG * fS * fC, humidite: fH, chaleur: fT, gel: fG, saison: fS, canicule: fC };
}

// Toutes les espèces d'un catalogue (tableau de fichiers d'environnement), triées par aptitude.
function especesPossibles(catalogue, cond, seuil = 0.25) {
  const out = [];
  for (const env of catalogue) for (const esp of env.especes) {
    const a = aptitude(esp, cond);
    if (a.score >= seuil) out.push({ nom: esp.nom_commun, latin: esp.nom_scientifique, environnement: env.environnement, ...a });
  }
  return out.sort((a, b) => b.score - a.score);
}

const Biomes = { KOPPEN, KOPPEN_CODES, koppen, HOLDRIDGE_BELTS, HOLDRIDGE_LIST, PROVINCES, holdridge, WHITTAKER, whittaker, classify, climatAuPoint, conditionsLocales, aptitude, especesPossibles };
root.Biomes = Biomes;
if (typeof module !== 'undefined') module.exports = Biomes;
})(typeof self !== 'undefined' ? self : globalThis);
