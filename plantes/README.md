# Catalogue des plantes

54 espèces de plaine tempérée européenne, réparties en 6 environnements qui correspondent à la carte (rivière, berges, collines). Pas d'images, uniquement des données. Un fichier JSON par environnement, que la simulation pourra lire directement.

| Fichier | Environnement | Espèces |
|---|---|---|
| `eau_courante.json` | Rivière : plantes immergées ou à feuilles flottantes | 5 |
| `berge.json` | Berge et roselière, sol gorgé d'eau | 8 |
| `ripisylve.json` | Forêt alluviale au bord de la rivière | 9 |
| `prairie_humide.json` | Prairie inondable | 8 |
| `prairie_mesophile.json` | Prairie de plaine sur sol frais | 12 |
| `coteau_sec.json` | Colline : pelouse sèche, haies, chênaie | 12 |
| `index.json` | Liste des environnements et de leurs espèces | |

Chaque environnement indique aussi `conditions_terrain` : les valeurs de `terrain.js` (eau, profondeur, distance à l'eau, humidité, pente) où on le trouve.

## Champs de chaque espèce

| Champ | Contenu |
|---|---|
| `nom_commun`, `nom_scientifique`, `famille` | Identification |
| `forme_de_vie_raunkiaer` | Où la plante garde ses bourgeons en hiver : phanérophyte (arbre), chaméphyte, hémicryptophyte (au ras du sol), géophyte (sous terre), hélophyte (pied dans l'eau), hydrophyte (dans l'eau) |
| `cycle`, `longevite_ans` | Annuelle, vivace ou ligneuse ; durée de vie |
| `hauteur_m`, `profondeur_racines_m` | Taille adulte [min, max] et profondeur des racines |
| `photosynthese` | C3 ou C4 |
| `ellenberg` | Indices écologiques d'Ellenberg : L lumière (1-9), T température (1-9), K continentalité (1-9), F humidité (1-12), R pH (1-9), N azote (1-9). `null` = espèce indifférente |
| `humidite_sol_simulation` | [min, optimum, max] sur l'échelle 0-1 de `terrain.js`, calculé à partir de F : optimum = (F − 1) / 9, tolérance ± 0,15 |
| `eau_libre` | `true` si la plante vit dans l'eau (F ≥ 11) |
| `temperature_C` | Résistance au gel, seuil de reprise de croissance, plage optimale, maximum supporté |
| `ph_sol` | Plage de pH tolérée |
| `croissance` | Saison de croissance, vitesse, production de biomasse (MS = matière sèche) |
| `floraison`, `pollinisation`, `dispersion_graines`, `graines_par_plante_an`, `banque_graines` | Reproduction sexuée |
| `multiplication_vegetative` | Rhizomes, stolons, rejets, fragments |
| `valeur_alimentaire` | Animaux qui la mangent et intérêt nutritif : utile pour les futures populations animales |
| `toxicite`, `role_ecologique`, `notes` | Défenses chimiques, rôle dans l'écosystème, remarques |

## Fiabilité des valeurs

Les valeurs sont des ordres de grandeur tirés de la littérature botanique classique (indices d'Ellenberg 1991, flores européennes) et rédigés sans base de données en ligne. Elles suffisent pour une simulation, mais quelques chiffres (production, graines par plante, résistance au gel) varient beaucoup selon les sources et les conditions : à vérifier avant tout usage scientifique strict.
