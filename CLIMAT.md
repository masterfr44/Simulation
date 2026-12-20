# Moteur climatique et biomes

Ce document explique comment la simulation calcule les conditions de vie (température, pluie, eau du sol, biomes) à l'échelle d'une planète entière, puis les transmet à la carte locale de 2 km.

## Pourquoi deux échelles

Une planète de 6 400 km de rayon fait 510 millions de km². À 1 m par case, cela ferait 5·10¹⁴ cases : aucun ordinateur ne peut calculer le climat à cette finesse. Les vrais modèles de climat font comme ici :

1. **Échelle globale** (`planete.js`, `climat.js`) : une grille latitude-longitude de 1° ou 2° (100 à 220 km par case). C'est la bonne échelle pour les phénomènes qui font le climat : saisons, vents, transport de l'humidité, ombre des montagnes.
2. **Descente d'échelle** (`biomes.js`) : pour un lieu précis, on prend le climat de la case globale, puis on le corrige avec le relief local (altitude, exposition de la pente, humidité topographique). La carte de 2 km (`terrain.js`) est un de ces lieux.

Pour agrandir plus tard, on ajoutera des niveaux intermédiaires (régions de 50 à 500 km générées à la demande), chacun héritant du climat du niveau du dessus.

## Les étapes du calcul

| Étape | Équation | Source |
|---|---|---|
| Ensoleillement | Q = S0/π · (r0/r)² · (h0·sinφ·sinδ + cosφ·cosδ·sin h0) ; δ et r par l'équation de Kepler | Berger 1978 |
| Température | C·dT/dt = Q·(1 − α) − (A + B·T) + D·∇²T, résolu en 2D sur la sphère (schéma implicite à directions alternées) | North, Cahalan & Coakley 1981 |
| Effet de serre | A diminue de 5,35·ln(CO2/280) W/m² | Myhre et al. 1998 |
| Altitude | −6,5 °C par km | atmosphère standard |
| Albédo | océan, banquise, neige (masquée par la forêt), désert, nuages : α = αa + αs·t² | |
| Largeur des cellules de Hadley | φH ∝ √(g·H·Δh / (Ω²·a²)), réglée à 30° pour la Terre | Held & Hou 1980 |
| Pression | ceintures (dépression équatoriale, anticyclones subtropicaux, dépressions subpolaires) qui suivent la ZCIT + anomalies thermiques des continents (−0,9 hPa/°C) | |
| Vent | r·v + f·k×v = −∇p/ρ (Coriolis + frottement) | Ekman |
| Évaporation | E = ρ·Ce·(|V| + 1,5)·(qs − qa), Ce = 1,3·10⁻³ | formule globale (bulk) |
| Vapeur maximale | Ws = ρ·qs(T)·2 500 m, qs par Magnus (Clausius-Clapeyron) | Alduchov & Eskridge 1996 |
| Transport de la vapeur | semi-lagrangien en forme conservative + mélange par les tourbillons (K = 4·10⁶ m²/s) + correcteur de masse | Peixoto & Oort 1992 |
| Pluie | sursaturation, montée forcée par le relief et la convergence (W·w/Hw), orages (air chaud et humide), fronts (gradient de température), pluie de fond ; la descente d'air dans les anticyclones l'empêche | |
| Neige | part de neige entre +1,5 °C et −1,5 °C, fonte 3,5 mm/°C/jour | méthode degrés-jours |
| ETP | Thornthwaite, corrigée par la durée du jour ; Willmott au-dessus de 26,5 °C | Thornthwaite 1948, Willmott 1985 |
| Bilan hydrique | réserve utile 150 mm, assèchement exponentiel | Thornthwaite & Mather 1955 |
| Fleuves | comblement des cuvettes puis écoulement D8, débit en m³/s | Barnes et al. 2014 |
| Productivité | NPP = min(3000/(1 + e^(1,315 − 0,119·T)), 3000·(1 − e^(−0,000664·P))) | Lieth 1975 (modèle de Miami) |

Le calcul tourne 3 années de mise en route des saisons, puis 3 années où tout est couplé : la pluie fait les nuages, les nuages changent la température, le sol humide nourrit l'évaporation et la végétation change l'albédo. La dernière année est gardée.

## Classifications

- **Köppen-Geiger** : 30 classes, règles exactes de Peel, Finlayson & McMahon (2007).
- **Holdridge** : biotempérature (mois entre 0 et 30 °C), pluie, rapport ETP/pluie (ETP = 58,93 × biotempérature) ; 38 zones de vie de 7 étages.
- **Whittaker** : 11 biomes selon la température et la pluie annuelles ; frontières simplifiées du diagramme de 1975 (à affiner).

## Descente d'échelle vers la carte locale

`Biomes.climatAuPoint(planete, climat, lat, lon)` donne les 12 mois de température, pluie et ETP d'un lieu.
`Biomes.conditionsLocales(climat, { alt, slope, aspect, humidity, water })` corrige pour un point de la carte locale :

- altitude : −6,5 °C par km par rapport à l'altitude moyenne de la case globale ;
- exposition : une pente tournée vers l'équateur reçoit plus de soleil (jusqu'à ~+3 °C) ;
- humidité du sol : l'humidité topographique de `terrain.js` (0 à 1) est décalée selon l'indice climatique P/ETP (plus sec sous un climat aride, plus humide sous un climat pluvieux) ;
- indices d'Ellenberg équivalents : F (humidité, 1 à 12) et T (chaleur, 1 à 9).

`Biomes.especesPossibles(catalogue, conditions)` note chaque plante du dossier `plantes/` de 0 à 1 : humidité dans son intervalle, chaleur proche de son indice T d'Ellenberg, hiver moins froid que sa résistance au gel, assez de mois au-dessus de son seuil de croissance.

## La carte locale placée sur la planète (`simulation.html`)

On clique un lieu sur la carte du monde. `Biomes.lieuLocal` en tire les réglages de `terrain.js` :

| Élément | Règle |
|---|---|
| Altitude | celle de la planète au point cliqué, au centre de la carte |
| Pente générale | gradient de l'altitude de la planète (le long du fleuve s'il y en a un), entre 0,02 % et 3 % |
| Relief | collines et irrégularités proportionnelles à la rugosité de la planète autour du point |
| Rivière | **seulement si la carte du monde dessine un fleuve dans cette case** (bassin ≥ 150 000 km², débit ≥ 300 m³/s). Direction : vers la case aval. Largeur ≈ 4·Q^0,5, profondeur ≈ 0,3·Q^0,4 (Leopold & Maddock 1953) |
| Nappe | sans rivière, plus profonde en climat sec |
| Climat | 12 mois de température, pluie et ETP interpolés entre les cases de terre voisines |

Puis `environnement.js` fait avancer le temps sur des cases de 5 ou 10 m (ou 1 m en calcul exact, environ 0,4 s par jour simulé) :

1. **Météo** : en mode quotidien, générateur de type WGEN (Richardson 1981) : jour de pluie par chaîne de Markov (persistance 0,3), quantité en loi gamma (forme 0,75), écart de température autorégressif (φ = 0,7). En mode mensuel, les moyennes du climat.
2. **Température** de chaque case : −6,5 °C/km, plus l'exposition (rapport cos(incidence)/cos(zénith) au soleil de midi du jour), atténuée par les nuages.
3. **Lumière** : rayonnement du jour au sommet de l'atmosphère, transmis selon la nébulosité, corrigé par la pente.
4. **Neige** : part de neige entre +2 °C et −1 °C ; fonte degrés-jours (3 mm/°C/jour) renforcée par le soleil.
5. **Eau du sol** : réserve de 20 à 220 mm selon la pente et l'humidité topographique ; ruissellement quand la pluie dépasse l'infiltration ou que le sol est plein ; ETP de Hargreaves (1985) avec le rayonnement de la pente ; remontée de la nappe près de la rivière ; drainage lent ; l'eau qui ruisselle suit la pente (D8) et s'infiltre en partie plus bas ; un peu d'écoulement latéral dans le sol.
6. **Rivière** : débit du mois venu de la planète (décalé sur 3 mois, débit de base ≥ 15 % de la moyenne), qui monte après les jours de forte pluie et redescend en quelques jours ; niveau ∝ Q^0,4 ; au-dessus des berges, l'eau se répand dans les cases basses reliées à la rivière.

Encore à faire sur ces cases : sol (pH, azote), végétation qui pousse et se fait manger.

## Réglages de la planète

Tous les réglages agissent sur les équations : rayon (transport de chaleur et largeur des cellules de Hadley), durée du jour (Coriolis, Hadley), inclinaison de l'axe et excentricité (saisons), lumière de l'étoile, CO2, pression (transport de chaleur, évaporation, vents). Une petite planète a un climat plus uniforme, car la chaleur traverse plus vite une sphère plus petite.

## Validation et limites

Avec les réglages de la Terre, une planète générée obtient une température moyenne de ~15 °C, 850 à 900 mm de pluie par an, une ZCIT très pluvieuse, des déserts subtropicaux et des pluies de latitudes moyennes : la forme du climat terrestre. Mais ce n'est pas encore un modèle de climat complet :

- les courants océaniques (Gulf Stream, remontées d'eau froide) ne sont pas calculés : l'océan transporte la chaleur seulement par diffusion ;
- la pluie des latitudes moyennes est environ deux fois trop faible par rapport à la Terre ;
- la ZCIT bouge peu au-dessus des océans ;
- les lacs fermés (sans issue vers la mer) sont comblés et drainés vers la mer.

Étape suivante pour la précision : faire tourner le moteur sur le vrai relief de la Terre et comparer aux données mesurées (CRU, WorldClim), puis ajuster les coefficients.

## Utiliser le moteur dans du code

```js
const planete = new Planete({ seed: 3, W: 360, H: 180, radius_km: 6371, oceanFraction: 0.68 });
const climat = Climat.simulate(planete, { co2: 280, obliquity: 23.44 });
const biomes = Biomes.classify(planete, climat);

climat.monthly.T[6][k];      // température de juillet de la case k (°C)
climat.annual.P[k];          // pluie annuelle (mm)
Biomes.KOPPEN_CODES[biomes.koppen[k]];   // par exemple 'Cfb'

const lieu = Biomes.climatAuPoint(planete, climat, 47.2, 1.5);
const cond = Biomes.conditionsLocales(lieu, terrain.info(512, 830));
```
