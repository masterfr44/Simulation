# Simulation

Simulation scientifique d'une planète et, plus tard, de populations animales, visualisée en 2D dans le navigateur.

Deux échelles : la **planète entière** (climat et biomes calculés par des équations physiques, `climat.html`) et une **carte locale** de 2 km à 1 m par pixel (`index.html`), qui reçoit le climat de la planète. Voir [CLIMAT.md](CLIMAT.md) pour les équations et les sources.

## Ce qui existe aujourd'hui

Une carte de 2 000 × 2 000 m, à 1 pixel par mètre :

- une plaine en légère pente (1,5 m par km), avec une ou deux collines ;
- une rivière à méandres (courbe engendrée par un sinus, Langbein & Leopold 1966) ;
- l'humidité du sol de 0 (sec) à 1 (humide), qui combine l'indice TWI = ln(a / tan β), la hauteur au-dessus de la rivière et la distance à l'eau ;
- une grille numérotée créée avec la carte : 1 case = 1 m × 1 m, soit 4 000 000 cases (regroupement possible en 10 m ou 100 m) ;
- pas de végétation pour l'instant.

## Fichiers

| Fichier | Rôle |
|---|---|
| `terrain.js` | Modèle de données du terrain : altitude, eau, pente, distance à l'eau, écoulement, humidité, grille. Aucun affichage. |
| `worker.js` | Génère le terrain en arrière-plan pour ne pas figer la page. |
| `plantes/` | Catalogue de 54 espèces de plantes triées par environnement (données scientifiques en JSON, voir `plantes/README.md`). |
| `index.html` | Visualisation de la carte locale : calques, zoom, survol, résumé d'une case, réglages de génération. |
| `planete.js` | La planète entière : grille latitude-longitude (1° ou 2°), continents, montagnes et fonds marins. |
| `climat.js` | Moteur climatique : ensoleillement, température avec saisons, pression et vents, évaporation, pluie et neige, bilan hydrique du sol, fleuves, productivité. |
| `biomes.js` | Classifications de Köppen, Holdridge et Whittaker ; descente d'échelle vers la carte locale ; plantes possibles en un lieu. |
| `climat-worker.js` | Calcule le climat en arrière-plan. |
| `climat.html` | Carte du monde : calques (température, pluie, pression et vents, eau du sol, neige, biomes…), mois par mois, climogramme au clic. |
| `environnement.js` | Conditions de la carte locale jour par jour ou mois par mois : météo, température, lumière, neige, eau du sol, ruissellement, rivière et crues. |
| `local-worker.js` | Crée la carte locale d'un lieu et fait avancer le temps en arrière-plan. |
| `simulation.html` | La simulation : on choisit un lieu sur la carte du monde, la carte de 2 km reprend son relief, son fleuve et son climat, et le temps avance. |
| `CLIMAT.md` | Les équations, les sources, les limites. |

## Lancer la carte

Le navigateur refuse les Web Workers ouverts en `file://`. Lance un petit serveur dans ce dossier :

```
python -m http.server 8000
```

puis ouvre http://localhost:8000/simulation.html (simulation complète), http://localhost:8000/climat.html (planète seule) ou http://localhost:8000 (carte locale seule).

## Utiliser le terrain dans du code

```js
const t = new Terrain({ seed: 7, hills: 2 });   // gridCell: 1 par défaut
t.info(512, 830);        // { cell, alt, water, depth, slope, distWater, humidity }
t.cellId(512, 830);      // numéro de la case
t.cell(1);               // détail de la case 1 (coin en haut à gauche)
t.cellId(1999, 1999);    // 4000000, la dernière case
```
