# BrickForge 3D

Atelier web pour imprimer des modèles en briques compatibles : plans complets avec références,
montage animé en 3D, catalogue de pièces avec dimensions, et planches prêtes pour Bambu Lab.

```bash
npm install
npm run dev        # http://localhost:5173
npm run build      # site statique dans dist/
npm test
```

## Contenu

- **Plans** : 1 422 modèles LDraw redistribuables (destroyer stellaire UCS 10030, Faucon Millenium 10179,
  mini Venator 30053…), étape par étape, vue éclatée, import de tout fichier `.mpd` ou `.ldr`.
  Recherche par nom ou numéro avec suggestions ; une sélection de petits modèles pour commencer ; au survol, le modèle tourne.
  Accueil en blocs : chaque univers est une brique de couleur LEGO, chaque thème une tuile ; Elves, Friends, Fabuland et My First sont retirés. Navigation à la façon du site LEGO : thèmes regroupés et nommés comme aujourd’hui (Town et Legoland dans City…), une grille « Explorer par thème », et des univers transverses (Véhicules, Films, séries et jeux vidéo, Espace…). Taper le nom d’un thème ou d’un univers le propose en premier.
  Les plans incomplets (une seule étape, kits, pièces absentes) sont masqués par défaut.
  Chaque modèle affiche la part de pièces imprimables sans souci en PLA et le PLA nécessaire (`scripts/enrich.ts`) ;
  une rangée « Créatures et personnages » ; les modèles pour tout-petits (Fabuland, My First) sont retirés du catalogue.
- **Kits** : 13 sets sans plan 3D libre (Venator 8039, 75367 et 75441, destroyer 75252…) : inventaire et plateaux, sans montage.
- **Pièces** : 25 414 références, recherche par nom, numéro ou taille en tenons.
- **Impression** : par modèle entier ou sous-ensemble, tout en une couleur (par défaut) ou une couleur par plateau ;
  plateaux A1 mini, A1, P1P, P1S/X1 et H2D remplis au plus juste ; export 3MF, OBJ par pièce, nomenclature CSV
  et préréglage Bambu Studio (`.json`, hérite du réglage système « 0.12mm Fine »).
- **Calibrage** : six briques à jeu croissant, et une planche Technic (goupille, axe, poutre), pour régler l'emboîtement.

## D'où viennent les géométries

| Type | Traitement | Jeu réglable |
| --- | --- | --- |
| Briques, plaques, tuiles rectangulaires | régénérées par `src/core/brick.ts`, étanches | oui |
| Autres pièces | maillage LDraw refermé par `src/core/solidify.ts` | oui, sur les tenons, tubes, trous, goupilles, tiges et axes reconnus par `src/core/fit.ts` |

`node scripts/audit.ts` mesure la proportion de pièces tranchables (98,2 % des 581 000 pièces à imprimer ;
251 références sur 6 962 restent signalées « à vérifier »). Un contrôle géométrique ne remplace
pas un essai : imprimer la planche de calibrage avant une grande série.

## Régénérer les données

```bash
npm run data                       # télécharge les sources dans vendor/ et recalcule public/data (puis scripts/enrich.ts)
npm run build && npm run thumbs    # vignettes (Playwright)
```

- `models/` : tes propres fichiers `.mpd`/`.ldr`, si leur licence est indiquée ;
- `scripts/omr-sets.txt` : les 1 500 sets du dépôt officiel ; 79, répartis en plusieurs fichiers, n'ont pas d'adresse directe et manquent ;
- `scripts/kits.txt` : sets dont on ne livre que l'inventaire.

Les pièces présentes dans au moins 15 plans sont stockées une seule fois, dans `public/data/common.bin`.

Les tuyaux, câbles et ficelles, dessinés segment par segment dans les fichiers LDraw, sont recollés en une seule
pièce souple par `src/core/hose.ts` ; ils apparaissent au montage mais pas sur les planches.

## Licences

Pièces et modèles : auteurs [LDraw.org](https://www.ldraw.org), CC BY (2.0 ou 4.0 selon les fichiers),
depuis la [bibliothèque officielle](https://library.ldraw.org) et le miroir [gkjohnson/ldraw-parts-library](https://github.com/gkjohnson/ldraw-parts-library).
Inventaires : [Rebrickable](https://rebrickable.com/downloads/).
LEGO® est une marque du groupe LEGO, qui ne parraine ni n'approuve ce projet. Star Wars est une marque de Lucasfilm.
