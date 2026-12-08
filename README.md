# Adom

Logiciel de traitement des plannings d'intervention de l'association Adom (Tiloint).

Environnement Node.js minimal, avec [Caporal.js](https://caporal.io/) (`@caporal/core`) comme parseur de ligne de commande.

## Prérequis

- Node.js >= 18 (Node.js >= 22 recommandé pour les dépendances graphiques EF4/EF5)
- npm

## Installation

```bash
npm install
```

## Lancement

```bash
npm start
```

Sans argument, la commande affiche l'aide de la CLI.

Commandes principales (EF1–EF7) :

```bash
npm start -- validate <fichiers-ou-dossiers...> [--strict]
npm start -- show <fichiers-ou-dossiers...> --client <nom> --week <semaine>
npm start -- conflicts <fichiers-ou-dossiers...> [--week <semaine> | --from <semaine> --to <semaine>]
npm start -- graphsem intervenant NULL --worker "C. Gross" --dir data_SujetA --out weekly_gross.svg --force
npm start -- graphdist "M. Alberti" 20 --dir data_SujetA --out daily_alberti_s20.svg --force
npm start -- import-ics agenda.ics --worker "M. Champs -- Infirmière" --year 2026 --output import --verify data_SujetA
npm start -- export-ics data_SujetA --worker "C. Gross" --year 2026 --output exports/gross.ics
```

Pour valider directement le jeu de données fourni :

```bash
npm run validate:data
```

> `npm run` seul liste les scripts disponibles (comportement de npm) ; utilise `npm start` pour lancer l'application.

## Vérification du code

```bash
npm run check   # vérifie la syntaxe JavaScript (sans exécuter)
npm test        # lance les tests unitaires (node:test, aucune dépendance)
```

Les tests s'appuient sur le jeu de données `data_SujetA/`. Si les dossiers sont
absents, les tests correspondants sont ignorés avec un message explicite.

## Documentation

La documentation détaillée est dans [`docs/README.md`](docs/README.md).
Les divergences/ambiguïtés du cahier des charges et les décisions prises sont dans
[`docs/PROBLEMES_CDC.md`](docs/PROBLEMES_CDC.md).
Le guide pour contribuer sans être développeur est dans
[`CONTRIBUTING.md`](CONTRIBUTING.md).

## Données de test

Le dossier `data_SujetA/` reprend le jeu de référence du cahier des charges :

- `planningDom/` : 3 plannings de domicile (M. Alberti, semaines S1–19, S20, S21–52) ;
- `planningInterv/` : 3 plannings d'intervenant (C. Gross, mêmes périodes).

## Arborescence

```
Adom/
├── package.json
├── .gitignore
├── README.md
├── CONTRIBUTING.md
├── Cahier des charges.pdf
├── data_SujetA/
│   ├── planningDom/
│   │   └── *.pla
│   └── planningInterv/
│       └── *.pla
├── docs/
│   ├── README.md
│   └── PROBLEMES_CDC.md
├── src/
│   ├── cli.js
│   ├── conflict.js
│   ├── consult.js
│   ├── graph.js
│   ├── ical.js
│   └── pla.js
└── test/
    ├── data/
    │   ├── champs.ics
    │   └── sample.ics
    ├── conflict.test.js
    ├── consult.test.js
    ├── graph.test.js
    ├── ical.test.js
    └── pla.test.js
```
