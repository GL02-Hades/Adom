# Problèmes du cahier des charges rencontrés pour EF1, EF6 et EF7

Ce document ne recense que les incohérences, erreurs et ambiguïtés rencontrées lors de
l'implémentation de **EF1 – Lecture et validation des fichiers PLA**, de
**EF7 – Import iCalendar** et de **EF6 – Export iCalendar**. Les autres exigences seront
ajoutées au fur et à mesure.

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
| I16 | Contradiction | ENF5 / EF3 | L'ENF5 impose des messages en anglais, mais les messages de conflit produits par EF3 sont en français. | Les messages d'EF3 sont **repris tels quels**, pour rester cohérents avec la commande `conflicts`. Le reste du rapport (`Conflicts with`, `Summary`) est en anglais. |

## 6. Points volontairement laissés de côté pour EF7

| # | Sujet | Raison |
|---|---|---|
| L5 | Option `--verify` et reconnaissance d'un domicile connu (`SUMMARY`, `LOCATION`) | **Résolu** : implémentés une fois EF3 disponible (voir I12 à I16). |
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

# 10. Problèmes du cahier des charges rencontrés pour EF4 et EF5

## Fonctionnalités EF4 et EF5 (Génération de graphiques SVG)

L'implémentation des fonctionnalités **EF4** (`graphsem`) et **EF5** (`graphdist`) présente plusieurs choix d'interface et de gestion des erreurs qui s'écartent de la formulation stricte de l'annexe B et de certaines exigences transverses du cahier des charges. Ces adaptations visent à lever les ambiguïtés fonctionnelles et à assurer une utilisation cohérente en ligne de commande.

### 1. Noms des commandes et signature des options (`graphsem` et `graphdist` vs `stats interventions`/`workers`)

* **Choix retenu :** Exposition de deux commandes dédiées directement à la racine de la CLI (`adom graphsem` et `adom graphdist`), accompagnées de paramètres positionnels explicites (`<arg1> <arg2>`) et des options `--dir` (dossier source par défaut `.`) et `--out` (fichier SVG de sortie avec valeur par défaut explicite).
* **Justification :**
  * **Séparation des responsabilités :** regrouper sous une même sous-commande `stats` deux visualisations aux entrées hétérogènes (une plage de semaines et un mode d'agrégation d'un côté ; un bénéficiaire unique et une semaine précise de l'autre) rendait la syntaxe Caporal.js confuse et multipliait les combinaisons d'options mutuellement exclusives.
  * **Ergonomie en ligne de commande :** l'usage d'arguments positionnels courts pour les paramètres obligatoires (`domicile | intervenant | ensemble` et `NULL | OUI` pour EF4 ; `<client>` et `<semaine>` pour EF5) simplifie l'appel courant et évite les oublis d'options.
  * **Valeurs par défaut sûres :** l'ajout de `--dir` (défaut `.`) et `--out` (`weekly_interventions.svg` / `daily_workers.svg`) associés à `--force` permet d'exécuter rapidement les commandes sur le répertoire courant tout en protégeant les fichiers existants contre l'écrasement accidentel (cohérence avec EF6 et EF7).

### 2. Paramètre d'intégration au rapport d'activité (`NULL | OUI`) dans `graphsem` (EF4)

* **Choix retenu :** Passage explicite d'un second argument obligatoire `NULL` ou `OUI` dans `graphsem` pour contrôler le format de sortie SVG (graphique autonome ou encapsulé dans une balise `<section class="rapport-activite" data-integration="OUI">` avec récapitulatif et légende).
* **Justification :** Le cahier des charges mentionne l'intégration possible des graphiques dans un rapport d'activité sans préciser le mécanisme d'export ou de balisage attendu. Rendre ce mode explicite via un paramètre binaire (`NULL | OUI`) garantit un comportement déterministe, testable automatiquement et directement exploitable pour une intégration documentaire ultérieure sans altérer le rendu SVG brut lorsque `NULL` est choisi.

### 3. Langue des messages d'erreur de validation des arguments (français vs ENF5)

* **Choix retenu :** Conservation de messages d'erreur en français pour les contrôles de saisie propres aux commandes `graphsem` et `graphdist` (`"Erreur sur arg1 : ..."`, `"Erreur sur arg2 : ..."`, `"semaine incorrect"`, `"domicile incorrect"`, `"Le graphique n'est pas possible car il manque une data : erreur"`), tandis que les erreurs techniques d'entrée/sortie et d'anomalies PLA restent en anglais conformément à l'ENF5.
* **Justification :** Les libellés en français correspondent aux spécifications de recettes fonctionnelles définies lors de la conception des cas d'utilisation EF4/EF5 afin de fournir un retour immédiatement intelligible aux utilisateurs francophones de l'association Adom lors d'une erreur de paramètre métier (mode cible, semaine ou domicile inconnu).

### 4. Gestion des erreurs et données manquantes dans `graphdist` (EF5 vs EF2)

* **Choix retenu :** Distinction explicite entre une semaine invalide (`semaine incorrect`), un domicile inconnu (`domicile incorrect`) et l'absence de données couvrant ce domicile sur la semaine demandée (`Le graphique n'est pas possible car il manque une data : erreur`), avec arrêt du traitement et code de retour `1` sans génération de fichier SVG vide. De plus, lorsque plusieurs fichiers PLA couvrent un même domicile sur la semaine demandée, leurs cellules non vides sont fusionnées plutôt que de rejeter la requête.
* **Justification :**
* **Pertinence visuelle :** contrairement à une consultation textuelle (EF2) qui peut afficher un planning vide ou un simple message informatif, générer un graphique SVG à barres nulles lorsqu'aucun planning ne couvre la semaine induirait en erreur sur l'activité réelle du domicile. Le blocage explicite évite la production de graphiques trompeurs.
* **Résilience des données :** la fusion multi-fichiers et la lecture de secours (`readPlaFallback`) permettent de produire un graphique exploitable même lorsque le planning d'un domicile est réparti sur plusieurs fichiers ou comporte des anomalies mineures de formatage tolérées par EF1.