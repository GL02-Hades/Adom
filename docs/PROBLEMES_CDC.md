# Problèmes du cahier des charges rencontrés pour EF1 à EF7

Ce document recense les incohérences, erreurs et ambiguïtés rencontrées lors de
l'implémentation des exigences **EF1 à EF7** (lecture/validation PLA, consultation,
conflits, graphiques, export iCalendar, import iCalendar), ainsi que les décisions prises.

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


## 5. Problèmes rencontrés pour EF7 (import iCalendar)

| # | Type | Réf. | Problème | Décision appliquée |
|---|---|---|---|---|
| I1 | Contradiction | EF7 – Entrées / Annexe B | Le dossier de sortie s'appelle `--out` dans EF7 et `--output` dans l'annexe B. | L'option s'appelle **`--output`**, comme dans l'annexe B (exemple concret d'utilisation). |
| I2 | Contradiction | EF7 – Entrées, Traitements, Sorties / Annexe B | L'option de vérification s'appelle `--validate`, puis `--verifier` dans EF7, et `--verify` dans l'annexe B. | Le nom retenu est **`--verify`** (annexe B), avec un dossier de plannings en argument (voir I12 à I16). |
| I3 | Contradiction | Conventions communes / EF6, EF7, Annexe B | L'année est passée avec `--annee` dans les conventions et `--year` ailleurs. | L'option s'appelle **`--year`**. |
| I4 | Ambiguïté | EF7 – Sorties | Le rapport doit compter les événements « arrondis », sans préciser le sens de l'arrondi. | Le **début est arrondi vers le bas** et la **fin vers le haut** à la demi-heure, pour que l'intervention soit couverte en entier. |
| I5 | Erreur de grammaire | Fichier PLA d'intervenant – `indisponible` | `Indisponible (mot *(SP mot))` n'autorise que des mots, alors qu'un `SUMMARY` peut contenir n'importe quel texte (`:`, `(`, `;`, `,`…), ce qui produirait un fichier PLA invalide. | Les caractères interdits sont **remplacés par des espaces** ; un `SUMMARY` vide donne `Indisponible (Agenda)`. |
| I6 | Ambiguïté | EF7 – Gestion des erreurs | Le comportement face à un fichier PLA déjà présent dans le dossier de sortie n'est pas précisé (EF4 et EF6 prévoient `--force`). | Un fichier existant **n'est jamais écrasé sans `--force`** : erreur, les autres fichiers sont écrits. |
| I7 | Ambiguïté | EF7 – Traitements | Un événement qui s'étend sur plusieurs jours n'est pas traité, alors qu'une cellule PLA ne couvre qu'un jour. | L'événement est **ignoré avec un avertissement**, sauf s'il finit exactement à minuit le lendemain (créneau 48). |
| I8 | Ambiguïté | EF7 – Postconditions | « Un fichier par période de semaines identiques » ne dit pas quoi faire des semaines de la plage sans événement. | Ces semaines sont écrites avec des cellules **`vide`**, pour couvrir toute la plage. Si aucun événement n'est retenu, **aucun fichier** n'est écrit (avertissement). |
| I9 | Ambiguïté | EF7 – Sorties | Les notions d'événement « retenu » et « ignoré » ne sont pas définies. | **Retenu** : au moins une occurrence dans la plage demandée. **Ignoré** : tous les autres, y compris hors de la plage. |
| I10 | Ambiguïté | EF7 – Sorties | Le nom des fichiers produits est donné par un exemple (`S1_19_Int_Champs.pla`), sans règle. | Le nom utilise le **dernier mot du nom de l'intervenant**, sans accents ni caractères spéciaux, comme dans le jeu de données (`S20_Int_Gross.pla`). |
| I11 | Ambiguïté | Formats – import iCalendar | Seule la conversion des heures UTC (`Z`) est décrite ; le paramètre `TZID` (autre fuseau) n'est pas évoqué. | Une heure avec `TZID` est lue comme une **heure locale française**. |
| I12 | Contradiction | EF7 – Traitements / Objectifs, Sorties | Le traitement 2 dit « si `--validate` est passé, valider le fichier ics », alors que les objectifs et les sorties parlent de vérifier la compatibilité avec les interventions prévues (« rapport de conflits si `--verifier` »), avec un dossier en argument. | `--verify <dossier>` vérifie la **compatibilité** avec les plannings du dossier. La validité du fichier `.ics` est toujours contrôlée, avec ou sans l'option. |
| I13 | Ambiguïté | EF7 – Objectifs, Sorties | « Compatible avec les interventions prévues » n'est pas défini. | La **détection des conflits d'EF3** est réutilisée sur les fichiers produits et le dossier `--verify`, limitée à l'intervenant importé (C1, C2, C4…). Les créneaux « non vérifiables » d'EF3 sont ignorés : pour un intervenant importé, ce sont ses cases `Indisponible (...)`. |
| I14 | Ambiguïté | EF7 – Traitements | Toute cellule importée est `Indisponible (...)` : une vraie visite chez un bénéficiaire serait donc toujours vue comme un conflit. | Avec `--verify`, un événement dont le `SUMMARY` contient le nom d'un bénéficiaire connu, ou dont le `LOCATION` contient son adresse (comparaison normalisée, mots entiers), devient la cellule **`Bénéficiaire (Adresse)`** ; sinon `Indisponible (...)`. |
| I15 | Ambiguïté | EF7 – Sorties, Gestion des erreurs | Le CDC ne dit pas si un conflit empêche l'écriture des fichiers PLA. | Les fichiers sont **écrits**, puis le rapport de conflits est affiché. Le code retour vaut **`1`** s'il y a au moins un conflit (EF3 les classe en gravité « erreur »). Un fichier invalide du dossier `--verify` est ignoré avec un avertissement. |
| I16 | Contradiction | ENF5 / EF3 | L'ENF5 impose des messages en anglais, tandis qu'EF3 produisait historiquement des messages en français. | Les rapports EF3/`conflicts` sont désormais en anglais (voir EF3-4). Le rapport EF7 reste en anglais (`Conflicts with`, `Summary`, anomalies). |

## 6. Points volontairement laissés de côté pour EF7

| # | Sujet | Raison |
|---|---|---|
| L5 | Option `--verify` et reconnaissance d'un domicile connu (`SUMMARY`, `LOCATION`) | **Résolu** : implémentés (voir I12 à I16). |
| L6 | Propriété `DURATION` (à la place de `DTEND`) | Non citée par le CDC : un événement sans `DTEND` est ignoré avec un avertissement. |
| L7 | Exceptions de répétition (`EXDATE`) | Non citées par le CDC : elles ne sont pas prises en compte. |

## 7. Problèmes rencontrés pour EF6 (export iCalendar)

| # | Type | Réf. | Problème | Décision appliquée |
|---|---|---|---|---|
| E1 | Ambiguïté | EF6 – Traitements | Le fuseau horaire des dates exportées n'est pas précisé. Un `TZID=Europe/Paris` impose d'ajouter un bloc `VTIMEZONE` complet ; des heures UTC (`Z`) imposent de gérer le passage heure d'été / heure d'hiver. | Les heures sont écrites en **heure locale « flottante »** (sans `Z` ni `TZID`), valide selon la RFC 5545 : l'agenda les affiche telles qu'elles sont dans le planning. |
| E2 | Ambiguïté | EF6 – Traitements | Un créneau qui finit à minuit correspond à « 24h00 », qui n'existe pas en iCalendar. | Une fin à 24h00 est écrite **00h00 le lendemain** (y compris un dimanche de fin d'année). |
| E3 | Ambiguïté | EF6 – Traitements | Les créneaux consécutifs « portant le même libellé normalisé » forment une intervention, mais la normalisation d'un libellé n'est pas définie. | Les **espaces superflus et la casse** sont ignorés pour la comparaison ; le libellé d'origine est conservé dans l'événement. |
| E4 | Décision | EF6 – Sorties | Un fichier PLA vaut pour une période de plusieurs semaines, mais le CDC ne dit pas s'il faut un événement par semaine ou un événement répété. | **Un seul événement par intervention et par fichier PLA**, répété avec `RRULE:FREQ=WEEKLY;COUNT=n`. La période est coupée à la plage `--from`/`--to`. |
| E5 | Ambiguïté | EF6 – Sorties | Une case d'intervenant contient `Bénéficiaire (Adresse)` : le contenu de `SUMMARY` et `LOCATION` n'est pas détaillé pour ce cas, ni pour `Indisponible (...)`. | `SUMMARY` = `Fonction – Bénéficiaire` et `LOCATION` = l'adresse entre parenthèses. Une case `Indisponible (...)` est reprise telle quelle, sans lieu. Pour un domicile, `SUMMARY` = la case et `LOCATION` = l'adresse du domicile. |
| E6 | Ambiguïté | EF6 – Entrées | La forme attendue du nom passé à `--worker` n'est pas précisée (EF7 utilise `Nom -- Fonction`). | Les deux formes sont acceptées (`"M. Champs"` ou `"M. Champs -- Infirmière"`) ; la comparaison utilise la **normalisation d'EF1**. |
| E7 | Ambiguïté | EF6 – Entrées | Le comportement si `--worker` et `--client` sont donnés ensemble, ou si aucun n'est donné, n'est pas précisé. | **Erreur** dans les deux cas : il faut exactement une des deux options. |
| E8 | Ambiguïté | EF6 – Gestion des erreurs | Le traitement d'un fichier PLA invalide parmi les plannings lus n'est pas précisé. | Un fichier **de la personne demandée** qui contient une erreur est ignoré et ses erreurs sont affichées. Les anomalies des fichiers des autres personnes ne sont pas affichées. |
| E9 | Décision | EF6 – Sorties | La construction des `UID` n'est pas précisée. | `UID` **stable** construit à partir de la personne, de l'année, de la semaine, du jour et du créneau, suffixé par `@adom-tiloint` : un nouvel export met à jour les événements au lieu de les dupliquer. `DTSTAMP` = date de génération en UTC. |
| E10 | Ambiguïté | EF6 – Entrées | `--output` désigne un dossier pour EF7, mais l'export produit un seul fichier. | Pour EF6, `--output` est le **chemin du fichier `.ics`** ; son dossier est créé s'il n'existe pas. |
| E11 | Décision | EF6 – Entrées | Le CDC indique « défaut : toutes les semaines couvertes » pour `--from/--to`, sans préciser si cela signifie la plage des fichiers de la personne ou 1–52. | Sans `--from/--to`, l'export utilise la **période couverte par les plannings sélectionnés** (min/max des semaines couvertes). Si une borne est fournie, seule cette borne remplace la valeur par défaut. |

## 8. Points volontairement laissés de côté pour EF6

| # | Sujet | Raison |
|---|---|---|
| L8 | Bloc `VTIMEZONE` / paramètre `TZID` | Heures flottantes (voir E1) : un agenda réglé sur un autre fuseau affiche les heures du planning sans conversion. |
| L9 | Périodes à cheval sur deux années | Un nom de fichier PLA impose semaine de début <= semaine de fin ; une seule année (`--year`) est donc utilisée par export. |
| L10 | Exceptions (`EXDATE`), rappels (`VALARM`) | Non demandés par le CDC : ils ne sont pas produits. |

## 9. Problèmes rencontrés pour EF2 (recherche par nom normalisé)

| # | Type | Réf. | Problème | Décision appliquée |
|---|---|---|---|---|
| EF2-1 | Ambiguïté | EF2 – Recherche d'une personne | Le CDC demande de retrouver une personne par son nom normalisé, mais ne fournit aucune liste de personnes ni de règle pour les noms identiques après normalisation. Il ne précise pas non plus comment distinguer, par exemple, un client et un intervenant ayant la même clé normalisée. | En l'absence de liste de référence, l'index est construit à partir des personnes des plannings PLA valides : clé = nom normalisé, valeur = type (`home` ou `worker`). Le type demandé par `--client` ou `--worker` sert à choisir les plannings correspondants ; si le nom n'existe que sous l'autre type, la recherche renvoie `wrong-type`. **À confirmer** : le CDC doit préciser si le type demandé suffit à distinguer deux personnes ayant le même nom normalisé. Ajouter/valider des tests où une même clé existe en `home` et en `worker`, ainsi que le cas où elle n'existe que sous le type opposé. |

## 10. Problèmes rencontrés pour EF3 (détection des conflits)

| # | Type | Réf. | Problème | Décision appliquée |
|---|---|---|---|---|
| EF3-1 | Erreur d'interprétation | EF3 – comparaison inverse C2 | Une cellule d'intervenant `Indisponible (...)` a la même forme parenthésée que `Bénéficiaire (Adresse)`. La traiter comme une affectation produisait à tort un domicile « indiqué » mais non vérifiable. | Le parcours C2 distingue le libellé `Indisponible` et l'ignore : une indisponibilité n'est pas une affectation à un domicile. |
| EF3-2 | Contradiction d'interface | EF2 / Annexe B | Le nom `consult` utilisé par l'implémentation ne correspond pas à la commande `show` de l'annexe B. | La commande publique EF2 est `show`. |
| EF3-3 | Écart d'interface | EF3 – Entrées / Sorties | L'implémentation initiale acceptait un seul dossier et n'offrait pas l'écriture du rapport demandée par le CDC. | La commande accepte `<paths...>` (fichiers PLA et dossiers), et `--sortie <file>` écrit le rapport dans un fichier. Une erreur d'écriture est signalée explicitement et renvoie un code non nul. |
| EF3-4 | Exigence transversale | ENF5 | Les messages EF2/EF3 et le résumé EF3 étaient en français, contrairement à l'obligation de messages utilisateur en anglais. Certaines erreurs du CLI étaient également écrites sur `stdout`. | Les messages et résumés EF2/EF3 sont en anglais ; les erreurs sont envoyées sur `stderr`, les résultats et avertissements sur `stdout`. |
| EF3-5 | Dette d'implémentation | EF2 – affichage | Le CLI contenait une seconde implémentation du formatage grille/liste alors que `consult.js` expose déjà ces fonctions. | Le CLI réutilise maintenant `formaterPlanning` de `consult.js`, qui est l'unique point de formatage EF2. |

## 11. Problèmes rencontrés pour EF4 et EF5 (graphiques SVG)

L'implémentation des fonctionnalités **EF4** (`graphsem`) et **EF5** (`graphdist`) présente des choix d'interface et de gestion des erreurs qui s'écartent de la formulation stricte de l'annexe B et de certaines exigences transverses.

### 1. Noms des commandes et signature des options

* **Choix retenu :** Deux commandes dédiées (`adom graphsem` et `adom graphdist`) avec arguments positionnels et options `--dir`, `--out`, `--from`, `--to`, `--force`, `--strict`.
* **Correspondance CDC :**

| Élément du CDC | Implémentation retenue |
|---|---|
| `adom stats interventions <dossier>` | `adom graphsem <arg1> <arg2> --dir <dossier>` |
| `adom stats workers <dossier>` | `adom graphdist <arg1> <arg2> --dir <dossier>` |
| Cible EF4 `--client/--worker/--all` | `arg1` = `domicile`/`intervenant`/`ensemble` + `--client`/`--worker` |
| EF5 `--client X` et `--week N` | arguments positionnels `<client>` `<week>` |
| `--output fichier.svg` | `--out fichier.svg` |
| plage EF4 défaut 1 à 52 | `--from/--to`, défaut 1 à 52 |

* **Justification :** séparation claire des deux visualisations, paramètres obligatoires explicites, cohérence avec les autres commandes (`--out`, `--force`), et `--strict` cohérent avec EF1.

### 2. Paramètre d'intégration au rapport d'activité (`NULL | OUI`) dans `graphsem`

* **Choix retenu :** second argument obligatoire `NULL` ou `OUI`.
* **Justification :** le CDC mentionne l'intégration au rapport sans mécanisme précis ; le paramètre rend le comportement déterministe et testable.

### 3. Langue des messages d'erreur métier EF4/EF5

* **Écart :** certains messages de validation d'arguments EF4/EF5 sont en français (`"Erreur sur arg1 ..."`, `"semaine incorrect"`, `"domicile incorrect"`, `"Le graphique n'est pas possible..."`).
* **Justification :** ces libellés correspondent aux cas métier attendus pour Adom ; les anomalies EF1/IO restent en anglais. Écart ENF5 documenté.

### 4. Gestion des erreurs et données manquantes dans `graphdist`

* **Choix retenu :** distinction entre semaine invalide, domicile inconnu et absence de données couvrant la semaine ; pas de SVG vide trompeur.
* **Écarts avec EF2 :** EF2 exige des erreurs détaillant personnes/périodes connues et traite plusieurs fichiers couvrant la semaine comme conflit C4. `graphdist` renvoie des messages synthétiques et fusionne les fichiers couvrant le même domicile.
* **Justification :** pertinence visuelle du graphique, sortie stable, résilience aux plannings répartis sur plusieurs fichiers.

### 5. Précondition « fichiers validés (EF1) » et lecture de secours

* **Écart :** EF4/EF5 exigent des fichiers validés EF1. L'implémentation exécute `validatePaths()` et affiche les anomalies, puis complète la lecture avec un repli de secours (`readPlaFallback`) si les 48 lignes de créneaux sont lisibles.
* **Justification :** éviter de perdre un graphique pour une anomalie mineure ; les anomalies restent visibles, `--strict` conserve un mode bloquant, les sources ne sont pas modifiées.

### 6. Cible `ensemble` / `--all`

* **Ambiguïté :** le CDC ne définit pas précisément `--all`.
* **Décision :** `ensemble` agrège uniquement les plannings d'intervenants, pour compter chaque intervention une fois. Les valeurs CDC fournies concernent un domicile ou un intervenant.
