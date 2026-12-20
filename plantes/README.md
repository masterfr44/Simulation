# Catalogue des plantes

173 espèces sans images, uniquement des données, dans 17 fichiers JSON : 6 milieux de la carte locale (plaine tempérée avec rivière et collines) et 11 fichiers qui couvrent tous les biomes de Whittaker. La page climat (`climat.html`) les lit avec `Biomes.especesPossibles` pour proposer les plantes qui peuvent pousser en un lieu de la planète.

## Milieux de la carte locale (plaine tempérée)

| Fichier | Milieu | Espèces |
|---|---|---|
| `eau_courante.json` | Rivière : plantes immergées ou à feuilles flottantes | 5 |
| `berge.json` | Berge et roselière, sol gorgé d'eau | 8 |
| `ripisylve.json` | Forêt alluviale au bord de la rivière | 9 |
| `prairie_humide.json` | Prairie inondable | 8 |
| `prairie_mesophile.json` | Prairie de plaine sur sol frais | 12 |
| `coteau_sec.json` | Colline : pelouse sèche, haies, chênaie | 12 |

## Biomes de Whittaker

| Fichier | Biome | Köppen | Espèces |
|---|---|---|---|
| `toundra.json` | Toundra | ET | 11 |
| `taiga.json` | Forêt boréale (taïga) | Dfc, Dfd, Dwc | 12 |
| `steppe_froide.json` | Désert froid / steppe | BWk, BSk | 10 |
| `prairie_temperee.json` | Prairie et steppe tempérées | BSk, Dfa, Dfb, Cfa | 10 |
| `garrigue.json` | Bois et garrigue | Csa, Csb | 12 |
| `foret_decidue.json` | Forêt tempérée décidue (intérieur) | Cfb, Cfa, Dfb, Dfa | 12 |
| `foret_pluviale_temperee.json` | Forêt pluviale tempérée | Cfb, Cfc | 10 |
| `desert_subtropical.json` | Désert subtropical | BWh, BSh | 10 |
| `savane.json` | Savane | Aw, BSh | 11 |
| `foret_tropicale_saisonniere.json` | Forêt tropicale saisonnière | Aw, Am | 10 |
| `foret_tropicale_humide.json` | Forêt tropicale humide | Af, Am | 11 |

Les 6 milieux locaux appartiennent aux biomes « Forêt tempérée décidue » et « Prairie et steppe tempérées ». Le biome « Glace » n'a pas de plantes.

`index.json` liste les fichiers, leurs biomes et leurs espèces. Chaque fichier donne aussi `conditions_terrain` (valeurs de `terrain.js` où l'on trouve ce milieu) et `biomes`.

## Champs de chaque espèce

| Champ | Contenu |
|---|---|
| `nom_commun`, `nom_scientifique`, `famille` | Identification |
| `biomes` | Biomes de Whittaker (noms de `WHITTAKER` dans `biomes.js`) et codes Köppen où l'espèce vit |
| `forme_de_vie_raunkiaer` | Où la plante garde ses bourgeons en hiver : phanérophyte (arbre), chaméphyte, hémicryptophyte (au ras du sol), géophyte (sous terre), thérophyte (annuelle), hélophyte (pied dans l'eau), hydrophyte (dans l'eau), épiphyte (sur un arbre) |
| `cycle`, `longevite_ans` | Annuelle, vivace ou ligneuse ; durée de vie |
| `hauteur_m`, `profondeur_racines_m` | Taille adulte [min, max] et profondeur des racines |
| `photosynthese` | C3, C4 ou CAM (stomates ouverts la nuit, plantes grasses) |
| `ellenberg`, `ellenberg_source` | Indices écologiques : L lumière (1-9), T température (1-9), K continentalité (1-9), F humidité (1-12), R pH (1-9), N azote (1-9). `null` = espèce indifférente. Pour les espèces hors d'Europe centrale, ce sont des équivalents estimés, réglés pour que T ≈ (température moyenne annuelle + 3) / 2, comme dans `biomes.js` |
| `humidite_sol_simulation` | [min, optimum, max] sur l'échelle 0-1 de `terrain.js` : optimum = (F − 1) / 9, min = optimum − 0,15, max = optimum + 0,2 (+ 0,1 de plus pour les plantes de sol sec, F ≤ 3, qui supportent un sol plus humide où elles sont surtout concurrencées) |
| `eau_libre` | `true` si la plante vit dans l'eau (F ≥ 11) |
| `temperature_C` | Résistance au gel, seuil de reprise de croissance, plage optimale, maximum supporté |
| `ph_sol` | Plage de pH tolérée |
| `croissance` | Saison de croissance, vitesse, production de biomasse (MS = matière sèche) |
| `floraison`, `pollinisation`, `dispersion_graines`, `graines_par_plante_an`, `banque_graines` | Reproduction sexuée. Les mois sont ceux de l'aire d'origine ; sous les tropiques la floraison est décrite en texte (saison sèche, toute l'année…) |
| `multiplication_vegetative` | Rhizomes, stolons, rejets, fragments |
| `valeur_alimentaire` | Animaux qui la mangent et intérêt nutritif : utile pour les populations animales |
| `toxicite`, `role_ecologique`, `notes` | Défenses chimiques, rôle dans l'écosystème, remarques |

Le catalogue compte aussi deux organismes qui ne sont pas des plantes à fleurs ou à graines : une mousse (hypne de Schreber) et un lichen (lichen des rennes), gardés parce qu'ils structurent la taïga et nourrissent les rennes.

## Fiabilité des valeurs

Les valeurs sont des ordres de grandeur tirés de la littérature botanique classique (indices d'Ellenberg 1991, flores européennes et ouvrages d'écologie des biomes), rédigés sans base de données en ligne. Elles suffisent pour une simulation, mais certains chiffres (production, graines par plante, résistance au gel, équivalents Ellenberg des espèces non européennes) varient beaucoup selon les sources : à vérifier avant tout usage scientifique strict.
