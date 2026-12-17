# Billets Pro — POC

POC d'app mobile (React + Vite) pour simplifier l'achat de billets du portail B2B SNCB
(contrat E-Ticketing). UI inspirée de l'app grand public : bandeau bleu, carte « De / Vers »,
boutons d'action orange, barre du bas avec bouton central.

## Parcours
- **Accueil** : recherche « Où voulez-vous aller ? » et **trajets récents rachetables en 1 tap** (directement au récapitulatif).
- **Achat en 3 étapes** (au lieu de 5) : Trajet → Voyageurs → Confirmer.
  - Le produit est déduit des choix (Toute heure / Heures creuses / Week-end, Train+, Intervention majorée) ; Week-end est proposé tout seul pour un samedi ou un dimanche.
  - Plusieurs employés du carnet d'adresses = un billet par voyageur, en une commande.
  - Supplément Brussels Airport proposé seulement si la gare est concernée.
- **Mes billets** : liste et QR (factice).

## Données réelles déjà branchées
- **Gares** : API publique iRail (`/v1/stations`, CORS ouvert), uniquement les gares belges. Liste locale en secours.
- **Prochains trains** : iRail `/v1/connections` (temps réel, retards, voie).
- **Codes produits** : les vrais codes du contrat BEVB relevés sur le portail (voir `src/data.js`).

## Ce que le portail B2B expose (exploration du 15/12/2026)
Le portail est une application **ASP.NET WebForms** (Sitecore). Il n'y a **pas d'API JSON** :
tout passe par des formulaires complets en POST (`__VIEWSTATE` chiffré, `__EVENTTARGET`).

| Besoin | Où c'est dans le portail | Branchement possible |
|---|---|---|
| Gares autorisées | Variables JS dans la page Critères : `$b2bAutocompleteAllowedDepartureStations` / `...Arrival...` / `...Via...` (`{label, id}`, 655 libellés FR+NL, 553 gares) | iRail suffit : `id` portail = `"01" + UIC sans son premier 0` (`0108813003` ↔ iRail `008813003`) → `toB2bStationId()` |
| Contrats | `<select>` sur `/fr/b2b/Buy` (ici `BEVB`) | BFF : scraping HTML |
| Produits | Boutons radio sur `/fr/b2b/Buy?Contract=BEVB` (`100Q20`, `100Q22`…, suppléments `110800`/`110700`) + filtre d'âge `adult`/`youth`/`senior` | BFF ou liste fixe par contrat |
| Formulaire de commande | `/fr/b2b/Buy/OrderProperties?Contract=…&Product=…`, champs `main_0$ContentPlaceHolder$content_0$ProductOrderForm$…` : `FieldControl_Class`, `FieldControl_StartDate$DateTextBox` (jj/mm/aaaa), `FieldControl_StationRoute$HiddenFromStation`/`HiddenToStation`, `TravellerFirstname`, `TravellerName`, `FieldControl_Languages`, `TravellerEmail`, `TravellerEmployeeNumber`, `FieldControl_DeliveryMethod`, `CustRef1TextBox`/`CustRef2TextBox` → bouton `AddOrUpdateToShoppingBasketButton` | BFF : GET de la page (récupérer `__VIEWSTATE`), puis POST avec les champs |
| Employés | Popup `PageEmployeePicker` (recherche nom / prénom / groupe par postback) | BFF : postback de recherche |
| Prix | Visible seulement une fois l'article dans le panier (`/fr/b2b/Buy/ShoppingBasket`), **HTVA** par ligne + total TVAC dans l'en-tête. Testé : Liège-Guillemins → Bruxelles-Central, 2e, `100Q20` = **17,74 € HTVA / 18,80 € TVAC** (TVA 6 %) | BFF : ajouter au panier, lire le prix, et le retirer si on ne commande pas |
| Livraison / confirmation | Étapes 4 et 5 du panier | À explorer (non testé : ça crée une vraie commande) |

### Test du panier (15/12/2026)
1. Page Critères : les champs cachés `HiddenFromStation=0108841004` / `HiddenToStation=0108813003` confirment la correspondance avec les codes iRail.
2. « Sélectionnez employé » : recherche = **POST sur la même URL** (mise à jour partielle) ; choisir une fiche remplit prénom, nom, langue et e-mail.
3. Choisir « PDF » ajoute un champ e-mail de livraison et une case « copie à moi ».
4. « Ajouter à votre panier » = POST sur `/fr/b2b/Buy/OrderProperties?...`, puis une fenêtre propose « Nouvelle commande de ce produit / Autre produit / Vers panier ».
5. Panier : chaque ligne a des actions par postback, `…$ProductDetails1$EditButton` / `DuplicateButton` / `DeleteButton` (avec une fenêtre de confirmation). « Suivant » mène à `/fr/b2b/Buy/ShoppingBasket/Delivery`.
6. Article supprimé : le panier est revenu à 0 article / 0,00 €. Les étapes Livraison et Confirmation n'ont pas été testées.

**« Dupliquer »** existe déjà côté portail : c'est la brique idéale pour le « Racheter » de l'app.

### Architecture proposée
```
App mobile React ──► BFF (Node) ──► portail B2B (session cookie de l'utilisateur, postbacks WebForms)
        └──────────► iRail (gares, horaires)
```
Le BFF garde la session (connexion de l'utilisateur, jamais stockée en clair) et transforme les
postbacks en une petite API JSON : `GET /products`, `GET /employees?q=`, `POST /basket`, `GET /basket`, `POST /checkout`.
C'est fragile (tout changement du HTML casse le BFF) : à terme, il faut demander à la SNCB une vraie API B2B.

## Limites (simulation)
- Le prix affiché avant l'ajout est une **estimation** ; le vrai prix vient du panier du portail.
- Validation finale de la commande non branchée (voir README du BFF).

## Connexion et panier réel (BFF)
L'app passe par le BFF Node du dossier `../bff` (voir son README) :
- la recherche de trajet et les horaires restent accessibles sans compte ;
- **pour commander, l'utilisateur doit se connecter** avec son compte Business Portal (fenêtre de connexion
  qui s'ouvre au moment de choisir les voyageurs, puis reprise là où il en était) ;
- les voyageurs viennent du carnet d'adresses du portail ;
- « Ajouter au panier » crée les lignes dans le vrai panier du portail, avec les vrais prix ;
- l'onglet Panier liste et retire les lignes ; « Valider la commande » renvoie pour l'instant vers le portail.

## Lancer
    # terminal 1 : BFF (simulé : demo / demo)
    cd ../bff && npm install && npm run mock     # ou npm start pour le vrai portail
    # terminal 2 : app
    npm install && npm run dev

## App Android (APK)

Projet Capacitor dans `android/` (appId `poc.billetspro.business`, nom « Billets Pro », icône neutre `resources/icon.svg`).

**Pas de serveur pour l'app Android** : la logique du BFF (`bff/portal.js` + `bff/service.js`) est embarquée dans l'app et
parle directement au portail SNCB en HTTPS via le HTTP natif de Capacitor (`src/nativeTransport.js`) : pas de CORS,
cookies du portail gardés par Android. `src/api.js` choisit le mode : BFF HTTP dans le navigateur, local dans l'app.

```bash
npx vite build && npx cap sync android
cd android && ./gradlew assembleDebug   # → app/build/outputs/apk/debug/app-debug.apk
```

- JDK 21 et SDK Android (plateforme 37) requis ; `android/local.properties` pointe vers le SDK.
- Trafic en clair désactivé ; sauvegardes Android désactivées.
- Identifiants : chiffrés par une clé RSA de l'Android Keystore (`SecureCredentialsPlugin.java`), déchiffrables
  seulement après le verrouillage du téléphone (empreinte, visage, code). Demandé au démarrage et à la confirmation
  d'une commande. « Se déconnecter » les efface ; la clé est invalidée si le verrouillage d'écran est retiré.
- Billets hors ligne : PDF gardés dans IndexedDB (stockage privé de l'app), visibles sans connexion ni réseau.
- Session : elle dure tant que l'app tourne et que le portail ne la coupe pas.
- Les PDF des billets sont affichés avec pdf.js (le WebView Android n'a pas de lecteur PDF).
- APK de debug : installation manuelle (« sources inconnues »), non destiné à la diffusion.
