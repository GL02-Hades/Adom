# Documentation Adom

Documentation technique et utilisateur du projet Adom (GL02 A26, sujet A).

## 1. Présentation

Adom est un outil en ligne de commande écrit en JavaScript (Node.js) qui traite les
plannings d'intervention produits par PlanInfo. L'interface utilise Caporal.js
(`@caporal/core`).

Cette documentation couvre pour l'instant **EF1 : lecture et validation des fichiers PLA**,
**EF7 : import iCalendar** et **EF6 : export iCalendar**.
Les autres exigences seront documentées au fur et à mesure.

Elle couvre également **EF4 : graphique du nombre d'interventions par semaine (`graphsem`)** et **EF5 : graphique du nombre d'intervenants distincts par jour (`graphdist`)**, générés au format SVG via Vega-Lite.

## 2. Installation et lancement

```
npm install
npm start

```

Sans argument, `npm start` affiche l'aide.

Pour lancer une commande :

```
npm start -- validate <chemins...>

```

ou directement :

```
node src/cli.js validate <chemins...>

```

> `npm run` seul liste les scripts disponibles : c'est le comportement normal de npm.
> La commande de lancement est `npm start`.

## 3. Commande `validate` (EF1)

### Syntaxe

```
adom validate <paths...> [--strict]

```

* `<paths...>` : un ou plusieurs fichiers `.pla` ou dossiers (parcourus récursivement).

* `--strict` : transforme les avertissements en erreurs.

Exemples :

```
npm start -- validate data_SujetA/
npm start -- validate data_SujetA/ --strict
npm start -- validate S20_Dom_Alberti.pla S20_Int_Gross.pla

```

### Ce qui est vérifié

1. **Nom du fichier** : `S<semaine>(_<semaine_fin>)?_(Dom|Int)_<nom>.pla`

   * semaines de 1 à 53, semaine de début <= semaine de fin ;

   * extension `.pla` (insensible à la casse).

2. **50 lignes** : 1 en-tête + 1 ligne des jours + 48 lignes de créneaux.

3. **En-tête** :

   * domicile : `### <civilité> <nom> -- <adresse>` ;

   * intervenant : `### <intervenant> -- <fonction>`.

4. **Ligne des jours** : `lundi;mardi;mercredi;jeudi;vendredi;samedi;dimanche`,
   avec un `;` final facultatif.

5. **Lignes de créneaux** : 7 cellules terminées par `;`.

6. **Cellules** :

   * domicile : `vide` ou `Type d'intervention (Intervenant)` ;

   * intervenant : `vide`, `Bénéficiaire (Adresse)` ou `Indisponible (...)`.

7. **Identité** : lue dans l'en-tête, jamais dans le nom du fichier.

8. **Périodes qui se chevauchent** pour une même personne : signalées comme erreurs.

Le logiciel ne modifie jamais les fichiers lus.

### Mode tolérant et mode strict

Par défaut, les anomalies mineures sont des **avertissements** et les données sont conservées :

* présence d'un BOM UTF-8 (il est ignoré) ;

* texte après le 7e séparateur `;` (il est ignoré).

L'absence de CRLF sur la dernière ligne est **acceptée** (elle ne produit pas d'avertissement).

Avec `--strict`, ces avertissements deviennent des **erreurs**. Les fichiers sont quand même
analysés, mais ils sont comptés comme invalides et le code retour vaut `1`.

### Format des messages

Chaque anomalie est affichée sur le modèle :

```
fichier:ligne:colonne – message

```

La colonne n'est indiquée que pour une erreur de cellule (1 = lundi, ..., 7 = dimanche).
Pour une erreur de fichier (nom invalide, fichier illisible), le format est réduit à
`fichier – message`.

Exemple :

```
data/S20_Int_Gross.pla:18 – text after the 7th separator ignored: "8h"
data/S20_Int_Gross.pla:3:1 – invalid worker cell "..."

```

### Bilan et codes retour

À la fin, un bilan global est affiché :

```
Summary: 6 file(s), 4 OK, 1 with warnings, 1 with errors.

```

* `0` : aucune erreur (des avertissements seuls restent possibles) ;

* `1` : au moins une erreur (ou un avertissement en mode `--strict`), ou aucun fichier traité.

Un fichier invalide n'interrompt pas le traitement des autres fichiers (ENF6).

## 4. Commande `import-ics` (EF7)

Importe l'agenda iCalendar (`.ics`) d'un professionnel libéral et le convertit en plannings
d'intervenant au format PLA.

### Syntaxe

```
adom import-ics <file> --worker "<Nom> -- <Fonction>" --output <dossier>
                [--year <année>] [--from <semaine>] [--to <semaine>]
                [--verify <dossier>] [--force]
```

- `<file>` : le fichier `.ics` à importer.
- `--worker` (obligatoire) : l'intervenant, au format `Nom -- Fonction` (il devient l'en-tête des fichiers PLA).
- `--output` (obligatoire) : le dossier où écrire les fichiers PLA (créé s'il n'existe pas).
- `--year` : l'année de l'agenda. Par défaut, l'année en cours, signalée par un message `Info`.
- `--from` / `--to` : la plage de semaines ISO à importer (par défaut 1 à 52).
- `--verify` : un dossier de plannings PLA de référence (ex. `data_SujetA/`). Les bénéficiaires
  connus sont reconnus dans l'agenda, puis les fichiers produits sont comparés à ces plannings
  (voir « Vérification » ci-dessous).
- `--force` : autorise l'écrasement de fichiers PLA existants.

Exemple, avec le fichier de test fourni :

```
node src/cli.js import-ics test/data/champs.ics --worker "M. Champs -- Infirmière" --year 2026 --from 20 --to 24 --output import

```

```
test/data/champs.ics:17 – all-day event ignored
test/data/champs.ics:23 – non-weekly recurrence ignored (FREQ=DAILY)

Written: import\S20_Int_Champs.pla
Written: import\S21_Int_Champs.pla
Written: import\S22_23_Int_Champs.pla
Written: import\S24_Int_Champs.pla

Summary: 4 event(s) read, 2 retained, 2 ignored, 1 rounded; 4 PLA file(s) written.

```

Les fichiers produits peuvent être vérifiés avec EF1 : `node src/cli.js validate import`.

### Ce que fait l'import

1. **Lecture du fichier** : les lignes repliées (RFC 5545) sont recollées, le BOM est ignoré.
   Un fichier sans `BEGIN:VCALENDAR` est une erreur ; un fichier sans événement, un avertissement.

2. **Dates** : `DTSTART` et `DTEND` sont lues en heure locale ; une heure UTC (suffixe `Z`) est
   convertie en heure française (été comme hiver).

3. **Créneaux** : chaque date est convertie en semaine ISO, jour (lundi à dimanche) et créneau
   de 30 min. Une heure qui ne tombe pas sur une demi-heure est **arrondie** : début vers le bas,
   fin vers le haut.

4. **Répétitions** : `RRULE:FREQ=WEEKLY` est développée semaine par semaine (`COUNT`, `UNTIL`,
   `BYDAY`, `INTERVAL`).

5. **Événements ignorés**, avec un avertissement : journée entière, répétition non hebdomadaire,
   événement sur plusieurs jours (sauf fin à minuit le lendemain), sans `DTSTART` ou `DTEND`.
   Un événement annulé (`STATUS:CANCELLED`) est aussi ignoré.

6. **Cellules** : chaque créneau occupé devient `Indisponible (SUMMARY)`. Les caractères interdits
   par la grammaire du CDC sont remplacés par des espaces. Avec `--verify`, un événement qui désigne
   un bénéficiaire connu (son nom dans `SUMMARY` ou son adresse dans `LOCATION`) devient une vraie
   cellule d'intervention, ex. `M. Jeannot (5, rue Parnas, 99117 Tiloint)`.
7. **Conflits** : si deux événements tombent sur le même créneau, le premier est gardé, avec
   un avertissement.

8. **Fichiers PLA** : un fichier par période de semaines identiques, nommé
   `S<début>(_<fin>)?_Int_<Nom>.pla`. Les semaines sans événement sont écrites avec des cellules
   `vide`, pour couvrir toute la plage demandée. Chaque fichier respecte le format PlanInfo et
   est relu sans erreur par EF1 (ENF2).

### Vérification (`--verify`)

Avec `--verify <dossier>`, l'import vérifie que l'agenda est **compatible avec les interventions
prévues** (CDC, EF7) :

1. les plannings du dossier sont lus avec EF1 ; les bénéficiaires connus sont reconnus dans l'agenda ;
2. les fichiers PLA sont écrits normalement ;
3. la **détection des conflits d'EF3** est lancée sur le dossier de sortie et le dossier `--verify`,
   en ne gardant que les conflits de l'intervenant importé (C1, C2, C4…) ;
4. un **rapport de conflits** est affiché, et leur nombre est ajouté au bilan.

Exemple : dans le jeu de données, M. Alberti attend M. Champs chaque lundi de 10h30 à 11h00, mais
l'agenda de M. Champs n'a rien à cette heure-là.

```bash
node src/cli.js import-ics test/data/champs.ics --worker "M. Champs -- Infirmière" --year 2026 --from 20 --to 24 --output import --verify data_SujetA
```

```text
...
Conflicts with data_SujetA:
  C1 – week 20, lundi 10h30-11h00: Le domicile M Alberti attend Infirmière (M. Champs) ; le planning de M. Champs indique vide.
  ...
  C1 – week 24, lundi 10h30-11h00: Le domicile M Alberti attend Infirmière (M. Champs) ; le planning de M. Champs indique vide.

Summary: 4 event(s) read, 2 retained, 2 ignored, 1 rounded; 4 PLA file(s) written; 5 conflict(s) found.
```

Les messages des conflits sont ceux d'EF3 (en français), comme dans la commande `conflicts`.

### Rapport et codes retour

Le bilan final reprend le rapport d'import demandé par le CDC :

* **read** : événements lus dans le fichier ;

* **retained** : événements ayant au moins une occurrence dans la plage de semaines ;

* **ignored** : tous les autres (écartés, ou hors de la plage) ;

* **rounded** : événements retenus dont l'heure a dû être arrondie.

Un fichier PLA existant n'est **jamais écrasé** sans `--force` : une erreur est affichée.

- `0` : import terminé sans erreur (des avertissements restent possibles) ;
- `1` : au moins une erreur (options invalides, fichier illisible ou non iCalendar, fichier existant…) ou, avec `--verify`, au moins un conflit.

## 5. Commande `export-ics` (EF6)

Exporte le planning d'un intervenant ou d'un bénéficiaire au format iCalendar (`.ics`), pour
l'importer dans un agenda (Google Agenda, Outlook, Apple Calendrier…).

### Syntaxe

```
adom export-ics <paths...> (--worker "<Nom>" | --client "<Nom>") --output <fichier.ics>
                [--year <année>] [--from <semaine>] [--to <semaine>] [--force]

```

* `<paths...>` : un ou plusieurs fichiers `.pla` ou dossiers (parcourus récursivement).

* `--worker` : l'intervenant, par exemple `"M. Champs"` (la forme `"M. Champs -- Infirmière"` est aussi acceptée).

* `--client` : le bénéficiaire, par exemple `"M. Jeannot"`.

* Il faut **exactement une** des deux options `--worker` et `--client`.

* `--output` (obligatoire) : le fichier `.ics` à écrire (le dossier est créé s'il n'existe pas).

* `--year` : l'année des plannings. Par défaut, l'année en cours, signalée par un message `Info`.

- `--from` / `--to` : la plage de semaines ISO à exporter (par défaut 1 à 52).

* `--force` : autorise l'écrasement d'un fichier `.ics` existant.

Le nom est comparé après normalisation (casse, accents, points et espaces ignorés) :
`"m champs"` et `"M. Champs"` désignent la même personne.

Exemple, à partir des fichiers produits par l'exemple d'EF7 :

```
node src/cli.js export-ics import --worker "M. Champs" --year 2026 --output exports/champs.ics

```

```
Written: ...\exports\champs.ics

Summary: 4 planning file(s) used, 3 event(s) exported; 1 iCalendar file written.

```

### Ce que fait l'export

1. **Lecture des plannings** avec EF1. Seuls les fichiers de la personne demandée sont retenus ;
   un fichier de cette personne qui contient une erreur est ignoré et ses erreurs sont affichées.

2. **Interventions** : dans chaque fichier, les créneaux consécutifs d'un même jour portant le
   même libellé (espaces et casse ignorés) forment une seule intervention. Les cases `vide` sont
   ignorées.

3. **Répétition** : un fichier PLA vaut pour toute sa période. Chaque intervention donne donc
   **un seul événement** répété chaque semaine (`RRULE:FREQ=WEEKLY;COUNT=n`), limité à la plage
   `--from`/`--to`.

4. **Dates** : le lundi de chaque semaine ISO est calculé à partir de `--year`. Les heures sont
   écrites en heure locale (heure « flottante », sans fuseau). Une fin à 24h00 est écrite
   **00h00 le lendemain**.

5. **Contenu des événements** :

   | Planning | `SUMMARY` | `LOCATION` | 
   | ----- | ----- | ----- | 
   | Intervenant, case `Bénéficiaire (Adresse)` | `Fonction – Bénéficiaire` | l'adresse | 
   | Intervenant, case `Indisponible (...)` | la case telle quelle | aucun | 
   | Domicile, case `Type (Intervenant)` | la case telle quelle | l'adresse du domicile | 

   Chaque événement a aussi un `UID` unique (`…@adom-tiloint`), un `DTSTAMP` (date de
   génération), une catégorie (`Intervention` ou `Indisponible`) et une `DESCRIPTION` qui cite le
   fichier PLA source et les semaines.

6. **Format** : le calendrier contient `VERSION:2.0`, `PRODID:-//Adom Tiloint//Plannings 1.0//FR`,
   `CALSCALE:GREGORIAN`, `METHOD:PUBLISH` et un nom (`X-WR-CALNAME`). Les textes sont échappés
   (`,` `;` `\` et retours à la ligne) et les lignes de plus de 75 octets sont repliées (RFC 5545).

### Messages et codes retour

* Personne inconnue : erreur qui **liste les personnes connues**, aucun fichier n'est écrit.

* Aucune intervention dans la plage : un calendrier **valide mais vide** est écrit, avec un avertissement.

* Un fichier `.ics` existant n'est **jamais écrasé** sans `--force` : une erreur est affichée.

* `0` : export terminé sans erreur (des avertissements restent possibles) ;

* `1` : au moins une erreur (options invalides, personne inconnue, fichier existant…).

## 5 bis. Commande `graphsem` (EF4)

Génère un graphique en barres au format SVG (via Vega-Lite) représentant le nombre d'interventions par semaine.

### Syntaxe

```
adom graphsem <arg1> <arg2> [--dir <dossier>] [--client <nom> | --worker <nom>]
              [--from <semaine>] [--to <semaine>] [--out <fichier.svg>] [--force]

```

* `<arg1>` : cible d'analyse (`domicile`, `intervenant` ou `ensemble`).

* `<arg2>` : intégration au rapport d'activité (`NULL` ou `OUI`).

* `--dir` : répertoire contenant les fichiers PLA (par défaut `.`).

* `--client <nom>` : nom du bénéficiaire lorsque `<arg1>` vaut `domicile`.

* `--worker <nom>` : nom de l'intervenant lorsque `<arg1>` vaut `intervenant`.

* `--from` / `--to` : plage de semaines (par défaut `1` à `53`).

* `--strict` : transforme les avertissements en erreurs.

* `--out <fichier.svg>` : chemin du fichier SVG de sortie (par défaut `weekly_interventions.svg`).

* `--force` : autorise l'écrasement d'un fichier de sortie déjà existant.

Exemples :

```
node src/cli.js graphsem domicile NULL --dir data_SujetA --client "M. Alberti" --from 1 --to 52 --out weekly_alberti.svg --force
node src/cli.js graphsem intervenant OUI --dir data_SujetA --worker "C. Gross" --out weekly_gross.svg --force
node src/cli.js graphsem ensemble NULL --dir data_SujetA --out weekly_all.svg --force

```

### Ce que fait `graphsem`

1. **Validation des arguments et options** : vérifie que `<arg1>` est dans `domicile | intervenant | ensemble`, `<arg2>` dans `NULL | OUI`, que la plage de semaines respecte `1 <= from <= to <= 53`, que `--client` ou `--worker` est renseigné si nécessaire, et que l'extension de sortie est `.svg`.

2. **Lecture et agrégation par semaine** : analyse les plannings via `validatePaths()` et `resolvePlanning()`, filtre selon la cible (`client`, `worker` ou `all` sur les plannings d'intervenant), fusionne les créneaux consécutifs identiques par jour en excluant les indisponibilités (`^indisponible\b`), et cumule les interventions sur chaque semaine couverte de `fromWeek` à `toWeek`.

3. **Semaines non couvertes** : les semaines sans planning couvrant la cible ne sont pas forcées à `0` ; elles sont omises du graphique et signalées par un avertissement (`Warning: uncovered weeks omitted (not zero): ...`).

4. **Génération du SVG** : compile une spécification Vega-Lite en SVG. Lorsque `<arg2>` vaut `OUI`, le SVG est encapsulé dans une section `<section class="rapport-activite" data-integration="OUI">` incluant la période et le total des interventions.

5. **Écriture sécurisée** : refuse d'écraser un fichier existant sans `--force` et ne modifie jamais les fichiers PLA source.

### Messages et codes retour

* `0` : graphique SVG généré et écrit avec succès.

* `1` : argument invalide (`Erreur sur arg1 ...`, `Erreur sur arg2 ...`), plage de semaines ou option manquante, extension non `.svg`, aucun planning validé couvrant la cible sur la plage demandée, ou erreur d'écriture / fichier existant sans `--force`.

## 5 ter. Commande `graphdist` (EF5)

Génère un graphique en barres au format SVG (via Vega-Lite) représentant le nombre d'intervenants distincts par jour (lundi à dimanche) pour un planning de domicile et une semaine donnés.

### Syntaxe

```
adom graphdist <arg1> <arg2> [--dir <dossier>] [--out <fichier.svg>] [--force]

```

* `<arg1>` : nom du bénéficiaire / domicile (ex. `"M. Alberti"`).

* `<arg2>` : numéro de semaine (1..53, préfixe `S`/`s` toléré au format texte).

* `--dir` : répertoire contenant les fichiers PLA (par défaut `.`).

* `--out <fichier.svg>` : chemin du fichier SVG de sortie (par défaut `daily_workers.svg`).

* `--force` : autorise l'écrasement d'un fichier de sortie déjà existant.

* `--strict` : transforme les avertissements en erreurs.

Exemple :

```
node src/cli.js graphdist "M. Alberti" 20 --dir data_SujetA --out daily_alberti_s20.svg --force

```

### Ce que fait `graphdist`

1. **Validation des entrées** : vérifie que `<arg2>` est un entier de semaine valide (`1..53`) et que `<arg1>` n'est pas vide.

2. **Fusion des plannings du domicile** : recherche les plannings `home` correspondant au client normalisé pour la semaine demandée ; si plusieurs fichiers couvrent le client et la semaine, leurs cellules non vides sont fusionnées créneau par créneau et jour par jour.

3. **Comptage des intervenants distincts par jour** : pour chaque jour de `lundi` à `dimanche`, extrait le nom normalisé entre parenthèses dans les cellules non vides (`Type (Intervenant)`) et compte le nombre d'intervenants distincts.

4. **Génération du SVG et écriture** : produit le graphique Vega-Lite (axe `y` entier) et écrit le fichier `.svg` (en respectant `--force`).

### Messages et codes retour

* `0` : graphique SVG généré et écrit avec succès (un tableau récapitulatif par jour est affiché en console).

* `1` : semaine incorrecte (`semaine incorrect`), domicile introuvable ou vide (`domicile incorrect`), donnée manquante pour la semaine/le client (`Le graphique n'est pas possible car il manque une data : erreur`), extension non `.svg`, ou erreur d'écriture.

## 6. Architecture

Le projet reste volontairement simple, avec trois fichiers de code :

| Fichier | Rôle | 
| ----- | ----- | 
| `src/cli.js` | Interface en ligne de commande (Caporal.js). Affiche les résultats et positionne le code retour. | 
| `src/pla.js` | Cœur métier EF1 : nom de fichier, lecture, parsing, validation, normalisation, chevauchements. | 
| `src/ical.js` | Cœur métier EF7 et EF6 : lecture et écriture iCalendar, dates, créneaux, répétitions, grilles, fichiers PLA et `.ics`. | 
| `src/graph.js` | Cœur métier EF4 et EF5 : lecture de secours, agrégation hebdomadaire et journalière, rendu SVG (Vega-Lite) et écriture sécurisée. | 

Cette séparation respecte l'ENF1 : le cœur métier pourra être réutilisé plus tard pour le
portail web sans passer par la CLI.

`src/pla.js` est découpé en sections numérotées (repères `// ---`), pour permettre de
trouver rapidement le bon endroit même sans connaître le JavaScript :

| Section | Contenu | 
| ----- | ----- | 
| 1 | Constantes du format PLA | 
| 2 | Expressions régulières nommées (avec la règle ABNF correspondante) | 
| 3 | Types de données (`Anomaly`, `Planning`, `ParseResult`, `ValidationReport`) | 
| 4 | Normalisation des identités | 
| 5 | Construction des anomalies | 
| 6 | Nom de fichier | 
| 7 | Adresses | 
| 8 | En-têtes | 
| 9 | Cellules | 
| 10 | Lignes de créneaux | 
| 11 | Analyse d'un fichier (`parsePlaFile`) | 
| 12 | Collecte des fichiers (`collectPlaFiles`) | 
| 13 | Chevauchement de périodes (`findOverlaps`) | 
| 14 | API publique (`validatePaths`) | 

`src/graph.js` est également organisé en sections numérotées (`// ---`) :

| Section | Contenu | 
| ----- | ----- | 
| 1 | Constantes des graphiques, des plannings et des semaines | 
| 2 | Rendu Vega-Lite vers SVG (`loadVegaModules`, `renderSvg`) | 
| 3 | Lecture de secours et résolution des plannings (`readPlaFallback`, `resolvePlanning`, `countMergedInterventions`, `countDistinctWorkersByDay`) | 
| 4 | Agrégation des données par semaine (EF4) et par jour (EF5) (`computeWeeklyInterventions`, `computeDailyWorkers`) | 
| 5 | Construction des graphiques SVG (`buildWeeklyChartSvg`, `buildDailyChartSvg`) | 
| 6 | Écriture sécurisée du fichier SVG (`writeSvgFile`) | 
| 7 | API publique | 

## 7. Tests et vérification

Le projet utilise uniquement le module intégré `node:test` (aucune dépendance à installer).

```
npm run check   # vérifie la syntaxe JavaScript sans exécuter le code
npm test        # lance les tests unitaires

```

Les tests s'appuient sur le jeu de données du cahier des charges, placé dans :

```
data_SujetA/
├── planningDom/     -> 3 fichiers .pla (domicile)
└── planningInterv/  -> 3 fichiers .pla (intervenant)

```

Les tests d'EF1 vérifient :

* l'analyse du nom de fichier (cas valides et invalides) ;

* la normalisation des identités (accents, casse, points, espaces) ;

* que chaque fichier du jeu de données produit un planning **sans erreur**
  (les avertissements sont tolérés, le jeu contient un `8h` après le 7e `;`) ;

* que `validatePaths` traite bien les 6 fichiers avec `errorCount === 0`.

Si `data_SujetA/` est absent, les tests correspondants sont **ignorés** avec un message
explicite plutôt que de faire échouer toute la suite.

Les tests d'EF7 (`test/ical.test.js`) s'appuient sur deux fichiers iCalendar d'exemple,
placés dans `test/data/` : `sample.ics` (un événement) et `champs.ics` (quatre événements
couvrant les cas retenus, arrondis et ignorés). Ils vérifient notamment que les fichiers PLA
produits sont relus sans erreur par EF1 (ENF2). Pour l'option `--verify`, ils vérifient aussi la
reconnaissance d'un bénéficiaire connu (par son nom ou son adresse), la détection d'un conflit C1
quand l'intervenant est indisponible, l'absence de conflit quand le bénéficiaire est reconnu, et
l'erreur quand le dossier `--verify` est introuvable.

Les tests d'EF6 (dans le même fichier) vérifient la conversion semaine ISO → date, le
regroupement des créneaux en interventions, le passage de 24h00 au lendemain, l'échappement et
le repliement des lignes, le contenu des événements (`RRULE`, `SUMMARY`, `LOCATION`, `UID`),
l'export complet à partir d'un vrai fichier PLA (personne trouvée, inconnue, options invalides,
plage sans intervention) et la protection contre l'écrasement.

## 8. Modèle interne produit par `parsePlaFile`

```
{
  type: "home" | "worker" | null,
  source: { path, fileName },
  period: { firstWeek, lastWeek } | null,
  person: {
    raw,          // identité telle qu'écrite dans l'en-tête
    normalized,   // identité normalisée pour les comparaisons
    // domicile : civility, name, address
    // intervenant : name, role
  } | null,
  slots: string[][] // 48 lignes x 7 jours
}

```

La normalisation des identités supprime la casse, les accents, les points des civilités et
les espaces superflus (dont l'espace avant une parenthèse).

## 9. Limites connues et décisions

Les incohérences et ambiguïtés du cahier des charges rencontrées (EF1, EF2, EF4-EF7), ainsi que les décisions prises, sont recensées dans [PROBLEMES_CDC.md](./PROBLEMES_CDC.md).

Les tests unitaires couvrent EF1, EF2, EF3, EF4, EF5, EF6 et EF7.

## 10. Suite du projet

Les fonctionnalités EF1 à EF7 sont implémentées. Les évolutions restantes relèvent de la stabilisation (doc/CLI, couverture de tests, retours de recette).
