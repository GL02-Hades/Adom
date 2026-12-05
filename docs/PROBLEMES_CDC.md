# Problèmes du cahier des charges rencontrés pour EF1

Ce document ne recense que les incohérences, erreurs et ambiguïtés rencontrées lors de
l'implémentation de **EF1 – Lecture et validation des fichiers PLA**. Les autres exigences
seront ajoutées au fur et à mesure.

Légende des types :

- **Contradiction** : deux passages du cahier des charges disent des choses incompatibles.
- **Erreur de grammaire** : la grammaire ABNF ne correspond pas aux exemples ou aux données.
- **Ambiguïté** : le comportement attendu n'est pas précisé.
- **Décision** : choix retenu dans le code, faute de règle explicite.

## 1. Contradictions

| # | Réf. | Problème | Décision appliquée |
|---|---|---|---|
| C1 | Conventions communes + Annexe A + ABNF | Les conventions disent qu'une dernière ligne sans CRLF produit un avertissement (erreur en strict), l'annexe A dit que c'est « accepté » et la grammaire exige un CRLF après chaque ligne. Les 6 fichiers du jeu de référence n'ont pas de CRLF final : avec l'interprétation « avertissement », l'exemple `validate data_SujetA/ --strict` échouerait. | L'absence de CRLF final est **acceptée silencieusement** (ni avertissement ni erreur). Le CRLF final reste accepté quand il est présent. |
| C2 | EF1 – Préconditions / Gestion des erreurs | Les préconditions exigent que « les chemins donnés existent et sont lisibles », mais la gestion des erreurs prévoit un fichier introuvable ou illisible sans interrompre les autres. | Un chemin introuvable, un fichier illisible ou un dossier illisible produit une **erreur** et le traitement continue avec les autres fichiers. |
| C3 | EF1 – Objectifs / Structure | « Exactement 48 lignes de 7 cellules » alors qu'un fichier PLA contient 50 lignes au total (en-tête + jours + 48 créneaux). | Le contrôle porte sur **50 lignes** : 1 en-tête, 1 ligne de jours, 48 lignes de créneaux. |
| C4 | EF1 – Postconditions / Modes d'analyse | Le mode `--strict` transforme les avertissements en erreurs, mais ne dit pas si le fichier reste chargé dans le modèle. | Le fichier est **quand même analysé et conservé**, mais il est compté comme invalide et le code retour vaut `1`. |

## 2. Erreurs et incohérences de grammaire (ABNF)

| # | Réf. | Problème | Décision appliquée |
|---|---|---|---|
| G1 | Règles lexicales – `mot` | `mot = 1*(ALPHA / DIGIT / "'" / "-" / ".")` : `ALPHA` est ASCII et exclut les lettres accentuées, alors que les exemples et données contiennent `Infirmière`, `Ménage`, etc. | Les lettres Unicode sont acceptées (`\p{L}`), ainsi que les chiffres, `'`, `-` et `.`. |
| G2 | Fichier PLA – grammaire | La grammaire impose un CRLF après chaque ligne (`48(ligne-dom CRLF)`), donc aussi après la dernière, contrairement à l'annexe A. | Le CRLF final est **facultatif** pour la dernière ligne. |
| G3 | Structure / Formats – noms de fichiers | Le sommaire annonce une grammaire ABNF « des noms de fichiers », mais aucune règle de nommage n'est fournie. | Format déduit des exemples : `S<sem>(_<sem_fin>)?_(Dom|Int)_<slug>.pla`, semaines 1 à 53, début <= fin, extension insensible à la casse. |
| G4 | Fichier PLA – lignes de créneaux | `ligne-dom = 7(cellule-dom ";")` impose un `;` final, mais le comportement en cas de `;` final absent n'est pas décrit. | Moins de 7 séparateurs `;` sur une ligne de créneau = **erreur**. |
| G5 | Conventions – mode tolérant | Le texte après le 7e séparateur est toléré (avertissement), alors que la grammaire ne le permet pas. | Le texte après le 7e `;` est **ignoré avec un avertissement** ; en `--strict`, c'est une erreur. |
| G6 | Fichier PLA – cellules | La grammaire n'autorise pas de cellule vide (`;;`) : seuls `vide` ou un contenu sont permis, mais le comportement n'est pas précisé. | Une cellule vide est une **erreur**. |
| G7 | Fichier PLA d'intervenant – `indisponible` | `Indisponible (...)` est autorisé par la grammaire mais « produit uniquement par l'import iCalendar (EF7) ». Le comportement d'EF1 n'est pas précisé. | `Indisponible (...)` est **accepté comme cellule valide** en EF1. |
| G8 | Règles lexicales / Annexe A | Les fichiers sont annoncés en UTF-8, mais l'ABNF ne définit aucune production UTF-8. | Les fichiers sont lus en **UTF-8**. |

## 3. Spécifications manquantes ou ambiguës

| # | Réf. | Problème | Décision appliquée |
|---|---|---|---|
| A1 | EF1 – Identité des personnes | Le jeu de référence contient `S1_19_Int_Gros.pla` et `S20_Int_Gross.pla` pour la même infirmière : le nom du fichier ne correspond pas toujours à l'en-tête. | L'identité est lue **uniquement dans l'en-tête** ; le slug du nom de fichier n'est jamais utilisé pour identifier une personne. |
| A2 | EF1 – Sorties / ENF5 | Le format `fichier:ligne:colonne` est imposé, mais certaines erreurs (nom de fichier invalide, fichier illisible) n'ont ni ligne ni colonne. ENF5 exige pourtant fichier et ligne pour chaque erreur. | On affiche `fichier:ligne:colonne` quand l'information existe, sinon `fichier:ligne`, sinon `fichier`. |
| A3 | EF1 – Sorties | La signification de « colonne » n'est pas définie. | Pour une erreur de cellule, la colonne est le **numéro du jour** : 1 = lundi, ..., 7 = dimanche. |
| A4 | EF1 – Traitements | La numérotation saute l'étape 2 (« 1. Lire... 3. Analyser... »). | Sans impact : les étapes sont implémentées dans l'ordre logique. |
| A5 | EF1 – Chevauchement de périodes | La gravité du chevauchement n'est pas précisée dans EF1 ; EF3 le classe en C4 « Erreur ». | Le chevauchement est une **erreur** en EF1. |
| A6 | EF1 – Chevauchement de périodes | Le nombre de rapports et le fichier à citer en cas de chevauchement ne sont pas précisés. | Pour chaque paire qui se chevauche, une erreur est ajoutée au **fichier rencontré en dernier**, avec les deux chemins et les deux périodes. |
| A7 | EF1 – Entrées | Le traitement des fichiers non `.pla` présents dans un dossier n'est pas précisé. | Dans un dossier, les fichiers non `.pla` sont **ignorés**. Un fichier non `.pla` passé explicitement est une **erreur**. |
| A8 | EF1 – Nom de fichier invalide | Le numéro de ligne à utiliser pour une erreur de nombre de lignes n'est pas précisé. | Si trop peu de lignes : ligne `N+1` ; si trop de lignes : ligne `51`. |
| A9 | Conventions – Codes de retour | Le code `0` signifie « traitement terminé sans anomalie », mais le cas « avertissements seuls » n'est pas explicite. | Des avertissements seuls donnent le code **`0`** ; `--strict` les transformant en erreurs donne `1`. |
| A10 | Conventions – BOM | Le BOM est cité comme anomalie mineure, mais son traitement n'est pas décrit. | Le BOM est **retiré** et produit un avertissement (erreur en `--strict`). |
| A11 | Formats – fins de ligne | Le format impose CRLF, mais le comportement pour un fichier en LF seul n'est pas précisé. | Un fichier en LF seul produit une **erreur** « CRLF expected » ; l'analyse continue malgré tout. |
| A12 | Fichier PLA – ligne des jours | Le `;` final de la ligne des jours est facultatif dans la grammaire et l'annexe A le confirme, mais le cas n'est pas rappelé dans EF1. | Le `;` final de la ligne des jours est **accepté ou absent**. |
| A13 | EF1 – Cellules de domicile | La civilité peut s'écrire `M` ou `M.`, `Mme` ou `Mme.` (normalisation annoncée), mais le détail du parsing n'est pas donné. | Les deux formes sont acceptées ; la normalisation supprime les points avant comparaison. |
| A14 | EF1 – Dossier récursif | L'ordre de parcours et de traitement des fichiers n'est pas précisé. | Les chemins sont **triés** avant analyse pour produire une sortie déterministe. |

## 4. Points volontairement laissés de côté pour EF1

| # | Sujet | Raison |
|---|---|---|
| L1 | Vérification croisée domicile/intervenant | Relève d'EF3 (conflits C1, C2, C3). |
| L2 | Fusion des créneaux en interventions | Relève d'EF2/EF3/EF4. |
| L3 | Dates réelles et semaines ISO | Relève d'EF6/EF7 (options `--annee`/`--year`). |
| L4 | Écriture de fichiers PLA | Relève d'EF7. |
