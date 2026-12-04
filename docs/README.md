# Documentation Adom

Documentation technique et utilisateur du projet Adom (GL02 A26, sujet A).

## 1. Présentation

Adom est un outil en ligne de commande écrit en JavaScript (Node.js) qui traite les
plannings d'intervention produits par PlanInfo. L'interface utilise Caporal.js
(`@caporal/core`).

Cette documentation couvre pour l'instant **EF1 : lecture et validation des fichiers PLA**.
Les autres exigences (EF2 à EF7) seront documentées au fur et à mesure.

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

## 4. Architecture

Le projet reste volontairement simple, avec deux fichiers de code :

| Fichier | Rôle |
|---|---|
| `src/cli.js` | Interface en ligne de commande (Caporal.js). Affiche les résultats et positionne le code retour. |
| `src/pla.js` | Cœur métier EF1 : nom de fichier, lecture, parsing, validation, normalisation, chevauchements. |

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

## 5. Tests et vérification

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

Les tests vérifient :

- l'analyse du nom de fichier (cas valides et invalides) ;
- la normalisation des identités (accents, casse, points, espaces) ;
- que chaque fichier du jeu de données produit un planning **sans erreur**
  (les avertissements sont tolérés, le jeu contient un `8h` après le 7e `;`) ;
- que `validatePaths` traite bien les 6 fichiers avec `errorCount === 0`.

Si `data_SujetA/` est absent, les tests correspondants sont **ignorés** avec un message
explicite plutôt que de faire échouer toute la suite.

## 6. Modèle interne produit par `parsePlaFile`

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

## 7. Limites connues et décisions

Les incohérences et ambiguïtés du cahier des charges rencontrées pour EF1, ainsi que les
décisions prises, sont recensées dans [PROBLEMES_CDC.md](./PROBLEMES_CDC.md).

Les tests unitaires couvrent pour l'instant l'analyse des fichiers PLA (EF1). Les tests
demandés par l'ENF8 pour la détection des conflits (EF3) et l'export iCalendar (EF6)
seront ajoutés avec ces fonctionnalités.

## 8. Suite du projet

Les prochaines fonctionnalités à implémenter sont EF2 (consultation d'un planning),
EF3 (détection des conflits), EF4/EF5 (graphiques), EF6 (export iCalendar) et EF7
(import iCalendar).
