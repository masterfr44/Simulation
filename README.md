# Simulation

Simulation scientifique d'un territoire et, plus tard, de populations animales, visualisée en 2D dans le navigateur.

## Ce qui existe aujourd'hui

Une carte de 2 000 × 2 000 m, à 1 pixel par mètre :

- une plaine en légère pente (1,5 m par km), avec une ou deux collines ;
- une rivière à méandres (courbe engendrée par un sinus, Langbein & Leopold 1966) ;
- l'humidité du sol de 0 (sec) à 1 (humide), qui combine l'indice TWI = ln(a / tan β), la hauteur au-dessus de la rivière et la distance à l'eau ;
- une grille numérotée créée avec la carte (cases de 50, 100 ou 200 m), avec un résumé par case ;
- pas de végétation pour l'instant.

## Fichiers

| Fichier | Rôle |
|---|---|
| `terrain.js` | Modèle de données du terrain : altitude, eau, pente, distance à l'eau, écoulement, humidité, grille. Aucun affichage. |
| `worker.js` | Génère le terrain en arrière-plan pour ne pas figer la page. |
| `plantes/` | Catalogue de 54 espèces de plantes triées par environnement (données scientifiques en JSON, voir `plantes/README.md`). |
| `index.html` | Visualisation : calques, zoom, survol, résumé d'une case, réglages de génération. |

## Lancer la carte

Le navigateur refuse les Web Workers ouverts en `file://`. Lance un petit serveur dans ce dossier :

```
python -m http.server 8000
```

puis ouvre http://localhost:8000.

## Utiliser le terrain dans du code

```js
const t = new Terrain({ seed: 7, hills: 2, gridCell: 100 });
t.info(512, 830);        // { cell, alt, water, depth, slope, distWater, humidity }
t.cellId(512, 830);      // numéro de la case
t.grid.cells[0];         // résumé de la case 1
```
