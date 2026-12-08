# Documentation Adom

Documentation technique et utilisateur du projet Adom (GL02 A26, sujet A).

## 1. Présentation

Adom est un outil en ligne de commande écrit en JavaScript (Node.js) qui traite les
plannings d'intervention produits par PlanInfo. L'interface utilise Caporal.js
(`@caporal/core`).

Cette documentation couvre **EF1 : lecture et validation**, **EF2 : consultation**,
**EF3 : détection des conflits**, **EF6 : export iCalendar** et **EF7 : import iCalendar**.

## 2. Installation et lancement

```bash
npm install
npm start
```

Sans argument, `npm start` affiche l'aide.

Pour lancer une commande :

```bash
npm start -- validate <chemins...>
```

ou directement :

```bash
node src/cli.js validate <chemins...>
```

> `npm run` seul liste les scripts disponibles : c'est le comportement normal de npm.
> La commande de lancement est `npm start`.

Les messages destinés à l'utilisateur sont en anglais (ENF5), sauf les messages métier EF4/EF5 documentés dans `PROBLEMES_CDC.md`. Les erreurs sont envoyées
sur la sortie d'erreur (`stderr`) ; les résultats et les avertissements sont affichés
sur la sortie standard (`stdout`).

## 3. Commande `validate` (EF1)

### Syntaxe

```bash
adom validate <paths...> [--strict]
```

- `<paths...>` : un ou plusieurs fichiers `.pla` ou dossiers (parcourus récursivement).
- `--strict` : transforme les avertissements en erreurs.

Exemples :

```bash
npm start -- validate data_SujetA/
npm start -- validate data_SujetA/ --strict
npm start -- validate S20_Dom_Alberti.pla S20_Int_Gross.pla
```

### Ce qui est vérifié

1. **Nom du fichier** : `S<semaine>(_<semaine_fin>)?_(Dom|Int)_<nom>.pla`
   - semaines de 1 à 53, semaine de début <= semaine de fin ;
   - extension `.pla` (insensible à la casse).
2. **50 lignes** : 1 en-tête + 1 ligne des jours + 48 lignes de créneaux.
3. **En-tête** :
   - domicile : `### <civilité> <nom> -- <adresse>` ;
   - intervenant : `### <intervenant> -- <fonction>`.
4. **Ligne des jours** : `lundi;mardi;mercredi;jeudi;vendredi;samedi;dimanche`,
   avec un `;` final facultatif.
5. **Lignes de créneaux** : 7 cellules terminées par `;`.
6. **Cellules** :
   - domicile : `vide` ou `Type d'intervention (Intervenant)` ;
   - intervenant : `vide`, `Bénéficiaire (Adresse)` ou `Indisponible (...)`.
7. **Identité** : lue dans l'en-tête, jamais dans le nom du fichier.
8. **Périodes qui se chevauchent** pour une même personne : signalées comme erreurs.

Le logiciel ne modifie jamais les fichiers lus.

### Mode tolérant et mode strict

Par défaut, les anomalies mineures sont des **avertissements** et les données sont conservées :

- présence d'un BOM UTF-8 (il est ignoré) ;
- texte après le 7e séparateur `;` (il est ignoré).

L'absence de CRLF sur la dernière ligne est **acceptée** (elle ne produit pas d'avertissement).

Avec `--strict`, ces avertissements deviennent des **erreurs**. Les fichiers sont quand même
analysés, mais ils sont comptés comme invalides et le code retour vaut `1`.

### Format des messages

Chaque anomalie est affichée sur le modèle :

```text
fichier:ligne:colonne – message
```

La colonne n'est indiquée que pour une erreur de cellule (1 = lundi, ..., 7 = dimanche).
Pour une erreur de fichier (nom invalide, fichier illisible), le format est réduit à
`fichier – message`.

Exemple :

```text
data/S20_Int_Gross.pla:18 – text after the 7th separator ignored: "8h"
data/S20_Int_Gross.pla:3:1 – invalid worker cell "..."
```

### Bilan et codes retour

À la fin, un bilan global est affiché :

```text
Summary: 6 file(s), 4 OK, 1 with warnings, 1 with errors.
```

- `0` : aucune erreur (des avertissements seuls restent possibles) ;
- `1` : au moins une erreur (ou un avertissement en mode `--strict`), ou aucun fichier traité.

Un fichier invalide n'interrompt pas le traitement des autres fichiers (ENF6).

## 4. Commande `import-ics` (EF7)

Importe l'agenda iCalendar (`.ics`) d'un professionnel libéral et le convertit en plannings
d'intervenant au format PLA.

### Syntaxe

```bash
adom import-ics <file> --worker "<Nom> -- <Fonction>" --output <dossier>
                [--year <année>] [--from <semaine>] [--to <semaine>] [--force]
```

- `<file>` : le fichier `.ics` à importer.
- `--worker` (obligatoire) : l'intervenant, au format `Nom -- Fonction` (il devient l'en-tête des fichiers PLA).
- `--output` (obligatoire) : le dossier où écrire les fichiers PLA (créé s'il n'existe pas).
- `--year` : l'année de l'agenda. Par défaut, l'année en cours, signalée par un message `Info`.
- `--from` / `--to` : la plage de semaines ISO à importer (par défaut 1 à 52).
- `--verify <dir>` : compare les plannings générés aux plannings du dossier de référence avec la logique EF3 (optionnelle).
- `--force` : autorise l'écrasement de fichiers PLA existants.

Exemple, avec le fichier de test fourni :

```bash
node src/cli.js import-ics test/data/champs.ics --worker "M. Champs -- Infirmière" --year 2026 --from 20 --to 24 --output import
```

```text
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
   par la grammaire du CDC sont remplacés par des espaces.
7. **Conflits** : si deux événements tombent sur le même créneau, le premier est gardé, avec
   un avertissement.
8. **Fichiers PLA** : un fichier par période de semaines identiques, nommé
   `S<début>(_<fin>)?_Int_<Nom>.pla`. Les semaines sans événement sont écrites avec des cellules
   `vide`, pour couvrir toute la plage demandée. Chaque fichier respecte le format PlanInfo et
   est relu sans erreur par EF1 (ENF2).

### Rapport et codes retour

Le bilan final reprend le rapport d'import demandé par le CDC :

- **read** : événements lus dans le fichier ;
- **retained** : événements ayant au moins une occurrence dans la plage de semaines ;
- **ignored** : tous les autres (écartés, ou hors de la plage) ;
- **rounded** : événements retenus dont l'heure a dû être arrondie.

Un fichier PLA existant n'est **jamais écrasé** sans `--force` : une erreur est affichée.

- `0` : import terminé sans erreur ni conflit (des avertissements restent possibles) ;
- `1` : au moins une erreur, ou au moins un conflit détecté avec `--verify`.

### Option `--verify`

Avec `--verify <dir>`, la commande compare les plannings générés aux plannings du dossier
de référence (domiciles) en réutilisant la logique EF3, limitée à l'intervenant importé.

- si le `SUMMARY` ou le `LOCATION` d'un événement correspond à un bénéficiaire connu, la cellule
  importée est `Bénéficiaire (Adresse)` ; sinon elle reste `Indisponible (...)` ;
- les conflits sont affichés après les anomalies, puis résumés dans le bilan final ;
- les fichiers PLA sont écrits même si des conflits sont détectés ; le code retour vaut `1` en
  présence d'erreur ou de conflit.

## 5. Commande `export-ics` (EF6)

Exporte le planning d'un intervenant ou d'un bénéficiaire au format iCalendar (`.ics`), pour
l'importer dans un agenda (Google Agenda, Outlook, Apple Calendrier…).

### Syntaxe

```bash
adom export-ics <paths...> (--worker "<Nom>" | --client "<Nom>") --output <fichier.ics>
                [--year <année>] [--from <semaine>] [--to <semaine>] [--force]
```

- `<paths...>` : un ou plusieurs fichiers `.pla` ou dossiers (parcourus récursivement).
- `--worker` : l'intervenant, par exemple `"M. Champs"` (la forme `"M. Champs -- Infirmière"` est aussi acceptée).
- `--client` : le bénéficiaire, par exemple `"M. Jeannot"`.
- Il faut **exactement une** des deux options `--worker` et `--client`.
- `--output` (obligatoire) : le fichier `.ics` à écrire (le dossier est créé s'il n'existe pas).
- `--year` : l'année des plannings. Par défaut, l'année en cours, signalée par un message `Info`.
- `--from` / `--to` : la plage de semaines ISO à exporter (par défaut : toutes les semaines couvertes par les plannings sélectionnés).
- `--force` : autorise l'écrasement d'un fichier `.ics` existant.

Le nom est comparé après normalisation (casse, accents, points et espaces ignorés) :
`"m champs"` et `"M. Champs"` désignent la même personne.

Exemple, à partir des fichiers produits par l'exemple d'EF7 :

```bash
node src/cli.js export-ics import --worker "M. Champs" --year 2026 --output exports/champs.ics
```

```text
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
   |---|---|---|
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

- Personne inconnue : erreur qui **liste les personnes connues**, aucun fichier n'est écrit.
- Aucune intervention dans la plage : un calendrier **valide mais vide** est écrit, avec un avertissement.
- Un fichier `.ics` existant n'est **jamais écrasé** sans `--force` : une erreur est affichée.

- `0` : export terminé sans erreur (des avertissements restent possibles) ;
- `1` : au moins une erreur (options invalides, personne inconnue, fichier existant…).


## 6. Commande `show` (EF2)

Affiche le planning d'un bénéficiaire ou d'un intervenant pour une semaine ISO.

### Syntaxe

```bash
adom show <paths...> (--client <name> | --worker <name>) --week <week>
         [--format <grid|list>] [--day <weekday>] [--full] [--strict]
```

- `<paths...>` : fichiers PLA ou dossiers parcourus récursivement.
- Il faut exactement une option `--client` ou `--worker`.
- `--week` : semaine ISO de 1 à 53, obligatoire. Un seul planning valide doit couvrir
  cette semaine pour la personne demandée.
- `--format grid|list` : affiche la grille (par défaut) ou les interventions regroupées
  par créneaux contigus identiques.
- `--day` : limite l'affichage à un jour de la semaine.
- `--full` : en mode grille, affiche aussi les créneaux vides.
- `--strict` : transforme les avertissements de validation en erreurs.

Exemples :

```bash
npm start -- show data_SujetA --client "M. Alberti" --week 20
npm start -- show data_SujetA --worker "C. Gross" --week 20 --format list --day lundi
```

Les erreurs (semaine invalide, personne inconnue, mauvais type ou planning absent)
sont signalées en anglais et produisent le code de retour `1`.

## 7. Commande `conflicts` (EF3)

Compare les plannings de domicile et d'intervenant et présente les conflits C1 à C4,
ainsi que les créneaux qui ne peuvent pas être vérifiés.

### Syntaxe

```bash
adom conflicts <paths...> [--week <week> | [--from <week>] [--to <week>]]
             [--client <name> | --worker <name>] [--sortie <file>]
```

- `<paths...>` : un ou plusieurs fichiers PLA ou dossiers parcourus récursivement.
- `--week` sélectionne une semaine précise et ne peut pas être combiné avec `--from`
  ou `--to`. Sans `--week`, la plage va par défaut de la semaine 1 à 52.
- `--client` ou `--worker` filtre le rapport sur une personne.
- Sans `--sortie`, le rapport est affiché dans le terminal. Avec `--sortie`, il est écrit
  dans le fichier indiqué (les dossiers parents sont créés si nécessaire).
- Un échec d'écriture, notamment si le fichier de sortie n'est pas accessible en écriture,
  est affiché comme erreur et donne le code de retour `1`.

Exemples :

```bash
npm start -- conflicts data_SujetA --week 20
npm start -- conflicts data_SujetA --from 1 --to 52 --sortie rapports/conflits.txt
```

Les cellules `Indisponible (...)` d'un planning d'intervenant représentent une
indisponibilité, pas une affectation à un domicile ; elles sont ignorées pour la recherche
inverse C2 et ne créent pas de créneau non vérifiable de domicile.

## 8. Commandes graphiques EF4 et EF5

### `graphsem` (EF4)

Génère un histogramme SVG du nombre d'interventions par semaine.

```bash
adom graphsem <arg1> <arg2> [--dir <dossier>] [--client <nom> | --worker <nom>] [--from <semaine>] [--to <semaine>] [--out <fichier.svg>] [--force] [--strict]
```

- `<arg1>` : `domicile`, `intervenant` ou `ensemble`.
- `<arg2>` : `NULL` (SVG simple) ou `OUI` (SVG encapsulé pour intégration dans un rapport).
- `--dir` : dossier des plannings (défaut `.`).
- `--client` / `--worker` : nom cible selon `arg1`.
- `--from` / `--to` : plage de semaines (défaut `1` à `52`).
- `--out` : fichier SVG de sortie (défaut `weekly_interventions.svg`).
- `--force` : autorise l'écrasement.

Exemple :

```bash
node src/cli.js graphsem intervenant NULL --worker "C. Gross" --dir data_SujetA --out weekly_gross.svg --force
```

### `graphdist` (EF5)

Génère un histogramme SVG du nombre d'intervenants distincts par jour pour un domicile sur une semaine.

```bash
adom graphdist <client> <week> [--dir <dossier>] [--out <fichier.svg>] [--force] [--strict]
```

- `<client>` : nom du bénéficiaire (ex. `"M. Alberti"`).
- `<week>` : semaine ISO (`1..53`).
- `--dir` : dossier des plannings (défaut `.`).
- `--out` : fichier SVG de sortie (défaut `daily_workers.svg`).

Exemple :

```bash
node src/cli.js graphdist "M. Alberti" 20 --dir data_SujetA --out daily_alberti_s20.svg --force
```

### Sorties et codes retour

- EF4 produit un SVG avec une barre par semaine couverte. Les semaines sans donnée couverte sont omises avec un avertissement (pas comptées comme 0).
- EF5 produit un SVG avec une barre par jour (lundi à dimanche) et affiche le tableau des comptes.
- `0` si le graphique est généré ; `1` en cas d'erreur (arguments invalides, cible introuvable, absence de donnée, fichier existant sans `--force`).
- Les écarts d'interface/message EF4/EF5 sont documentés dans `PROBLEMES_CDC.md`.

## 9. Architecture

Le projet sépare l'interface en ligne de commande des modules métier :

| Fichier | Rôle |
|---|---|
| `src/cli.js` | Interface en ligne de commande (Caporal.js). Affiche les résultats et positionne le code retour. |
| `src/pla.js` | Cœur métier EF1 : nom de fichier, lecture, parsing, validation, normalisation, chevauchements. |
| `src/consult.js` | Cœur métier EF2 : recherche de personne, sélection de semaine et formatage de planning. |
| `src/conflict.js` | Cœur métier EF3 : comparaison croisée et regroupement des conflits. |
| `src/ical.js` | Cœur métier EF7 et EF6 : lecture et écriture iCalendar, dates, créneaux, répétitions, grilles, fichiers PLA et `.ics`. |
| `src/graph.js` | Cœur métier EF4 et EF5 : agrégation hebdomadaire/journalière, rendu SVG Vega-Lite et écriture de fichier. |

Cette séparation respecte l'ENF1 : le cœur métier pourra être réutilisé plus tard pour le
portail web sans passer par la CLI.

`src/pla.js` est découpé en sections numérotées (repères `// ---`), pour permettre de
trouver rapidement le bon endroit même sans connaître le JavaScript :

| Section | Contenu |
|---|---|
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

## 10. Tests et vérification

Le projet utilise uniquement le module intégré `node:test` (aucune dépendance à installer).

```bash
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

- l'analyse du nom de fichier (cas valides et invalides) ;
- la normalisation des identités (accents, casse, points, espaces) ;
- que chaque fichier du jeu de données produit un planning **sans erreur**
  (les avertissements sont tolérés, le jeu contient un `8h` après le 7e `;`) ;
- que `validatePaths` traite bien les 6 fichiers avec `errorCount === 0`.

Si `data_SujetA/` est absent, les tests correspondants sont **ignorés** avec un message
explicite plutôt que de faire échouer toute la suite.


Les tests d'EF7 (`test/ical.test.js`) s'appuient sur deux fichiers iCalendar d'exemple,
placés dans `test/data/` : `sample.ics` (un événement) et `champs.ics` (quatre événements
couvrant les cas retenus, arrondis et ignorés). Ils vérifient notamment que les fichiers PLA
produits sont relus sans erreur par EF1 (ENF2).


Les tests d'EF6 (dans le même fichier) vérifient la conversion semaine ISO → date, le
regroupement des créneaux en interventions, le passage de 24h00 au lendemain, l'échappement et
le repliement des lignes, le contenu des événements (`RRULE`, `SUMMARY`, `LOCATION`, `UID`),
l'export complet à partir d'un vrai fichier PLA (personne trouvée, inconnue, options invalides,
plage sans intervention) et la protection contre l'écrasement.

Les tests EF2/EF3 (`test/consult.test.js` et `test/conflict.test.js`) couvrent notamment les
recherches de personnes, les messages d'erreur métier, les conflits croisés, les filtres et
le traitement des cellules d'indisponibilité.

Les tests EF4/EF5 (`test/graph.test.js`) couvrent le comptage d'interventions, l'extraction des
intervenants, le rendu SVG, l'écriture sécurisée et les valeurs attendues du CDC (M. Alberti,
C. Gross, S20).

## 11. Modèle interne produit par `parsePlaFile`

```js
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

## 12. Limites connues et décisions

Les incohérences et ambiguïtés du cahier des charges rencontrées pour EF1 à EF7, ainsi que les
décisions prises, sont recensées dans [PROBLEMES_CDC.md](./PROBLEMES_CDC.md).

Les tests unitaires couvrent EF1 à EF7. Le contrôle automatique `npm run check` vérifie aussi la
syntaxe des modules graph/consult/conflict.

## 13. Suite du projet

Les exigences EF1 à EF7 du CDC sont implémentées. Les suites possibles concernent la
stabilisation (messages, cas limites documentés), l'amélioration de l'ergonomie CLI et la
préparation du portail web évoqué par l'ENF1.
