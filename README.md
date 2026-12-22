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

- **Plans** : 86 modèles LDraw redistribuables (destroyer stellaire UCS 10030, Faucon Millenium 10179…),
  étape par étape, vue éclatée, import de tout fichier `.mpd` ou `.ldr`.
- **Pièces** : 15 402 références, recherche par nom, numéro ou taille en tenons.
- **Impression** : par modèle entier ou sous-ensemble, tri par couleur, plateaux A1 mini, A1/P1/X1 et H2D ;
  export 3MF, OBJ par pièce et nomenclature CSV.
- **Calibrage** : six briques à jeu croissant pour régler l'emboîtement.

## D'où viennent les géométries

| Type | Traitement | Jeu réglable |
| --- | --- | --- |
| Briques, plaques, tuiles rectangulaires | régénérées par `src/core/brick.ts`, étanches | oui |
| Autres pièces | maillage LDraw refermé par `src/core/solidify.ts` | non, compensation X-Y du slicer |

`node scripts/audit.ts` mesure la proportion de pièces tranchables. Un contrôle géométrique ne remplace
pas un essai : imprimer la planche de calibrage avant une grande série.

## Régénérer les données

```bash
npm run data                       # télécharge la bibliothèque LDraw et recalcule public/data
npm run build && npm run thumbs    # vignettes (Playwright)
```

Tout fichier `.mpd`/`.ldr` placé dans `models/` est ajouté aux plans, si sa licence est indiquée.

## Licences

Pièces et modèles : auteurs [LDraw.org](https://www.ldraw.org), CC BY (2.0 ou 4.0 selon les fichiers),
via le miroir [gkjohnson/ldraw-parts-library](https://github.com/gkjohnson/ldraw-parts-library).
LEGO® est une marque du groupe LEGO, qui ne parraine ni n'approuve ce projet. Star Wars est une marque de Lucasfilm.
