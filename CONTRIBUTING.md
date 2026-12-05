# Contribuer au projet Adom

Ce guide s'adresse à toutes les personnes de l'équipe, même sans expérience en
programmation. Il explique comment lancer le projet, vérifier qu'il fonctionne
et où trouver les choses.

## 1. Prérequis

Installer **Node.js 18 ou plus récent** (qui inclut `npm`) :
<https://nodejs.org/>

Pour vérifier l'installation :

```bash
node --version
npm --version
```

## 2. Installation et lancement

Depuis le dossier du projet :

```bash
npm install       # à faire une seule fois
npm start         # affiche l'aide de la CLI
```

Valider les plannings de test fournis :

```bash
npm run validate:data
```

Valider un fichier ou un dossier précis :

```bash
npm start -- validate data_SujetA
npm start -- validate data_SujetA/planningDom/S20_Dom_Alberti.pla
npm start -- validate data_SujetA --strict
```

## 3. Commandes utiles

| Commande | Ce qu'elle fait |
|---|---|
| `npm start` | Affiche l'aide. |
| `npm start -- validate <chemins...>` | Valide des fichiers ou dossiers `.pla`. |
| `npm run validate:data` | Valide le jeu de données `data_SujetA/`. |
| `npm run check` | Vérifie la syntaxe du code sans l'exécuter. |
| `npm test` | Lance les tests unitaires. |

## 4. Où sont rangées les données de test

```
data_SujetA/
├── planningDom/     -> 3 plannings de domicile (.pla)
└── planningInterv/  -> 3 plannings d'intervenant (.pla)
```

Ce jeu vient du cahier des charges. Il contient volontairement une petite
anomalie (`8h` après le 7e `;` dans un fichier), qui doit produire un
**avertissement**, pas une erreur.

## 5. Comment naviguer dans le code

| Fichier | Rôle |
|---|---|
| `src/cli.js` | Affiche l'aide, lit les options et affiche les résultats. Aucune règle métier. |
| `src/pla.js` | Tout le cœur métier EF1 : nom de fichier, lecture, validation, chevauchements. |
| `test/pla.test.js` | Tests unitaires du cœur métier. |

Dans `src/pla.js`, le fichier est découpé en sections numérotées ; il suffit de
chercher le titre de section pour trouver le bon endroit :

1. Constantes du format PLA
2. Expressions régulières nommées
3. Types de données
4. Normalisation des identités
5. Construction des anomalies
6. Nom de fichier
7. Adresses
8. En-têtes
9. Cellules
10. Lignes de créneaux
11. Analyse d'un fichier
12. Collecte des fichiers
13. Chevauchement de périodes
14. API publique

## 6. Ajouter une nouvelle fonctionnalité (exemple EF2)

1. Créer la fonction métier dans `src/pla.js` (ou un nouveau fichier si elle est
   vraiment indépendante), sans rien afficher dans le terminal.
2. Ajouter la commande correspondante dans `src/cli.js` : elle appelle la
   fonction métier, puis affiche le résultat.
3. Ajouter un test dans `test/` sur un cas simple et un cas d'erreur.
4. Lancer `npm run check`, puis `npm test`.
5. Mettre à jour la documentation (`docs/README.md`) et le cahier des charges
   si un choix a été nécessaire (`docs/PROBLEMES_CDC.md`).

## 7. Conventions du projet

- **Commentaires en français** : ils expliquent le « pourquoi », pas seulement
  le « quoi ». Le cahier des charges autorise la langue souhaitée (ENF8).
- **Messages affichés en anglais** : c'est une exigence du cahier des charges
  (ENF5 : « Les commandes et messages doivent être en Anglais »).
- **Ne jamais modifier les fichiers PLA lus** (postcondition d'EF1).
- **Séparer le métier de la CLI** : `src/pla.js` ne doit pas afficher de texte
  ni lire les arguments de la ligne de commande (ENF1).
- **Une anomalie est soit une erreur, soit un avertissement** ; le mode
  `--strict` transforme les avertissements en erreurs.
- **Pas de nouvelle dépendance** sans en parler à l'équipe : le projet reste
  volontairement simple.

## 8. Glossaire

| Terme | Définition |
|---|---|
| **PLA** | Fichier texte produit par PlanInfo (un en-tête, une ligne de jours, 48 lignes de créneaux). |
| **Planning** | Les données d'une personne (domicile ou intervenant) sur une période de semaines. |
| **Anomalie** | Problème détecté dans un fichier : erreur (bloquant) ou avertissement (toléré). |
| **Mode strict** | Option `--strict` : les avertissements deviennent des erreurs. |
| **Cœur métier** | Le code qui traite les données, indépendamment de l'affichage (`src/pla.js`). |
| **CLI** | L'interface en ligne de commande, c'est-à-dire le terminal (`src/cli.js`). |

## 9. En cas de problème

- `npm run check` échoue : il y a une erreur de syntaxe dans un fichier `.js`.
  Le message indique le fichier et la ligne.
- `npm test` échoue : lire le message, il indique le fichier `.pla` et la règle
  qui n'est pas respectée.
- Une commande affiche `No .pla file found.` : vérifier le chemin donné et que
  les fichiers ont bien l'extension `.pla`.
