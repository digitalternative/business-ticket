# BFF Billets Pro

Petit serveur Node (Express + cheerio) qui transforme le portail B2B SNCB (ASP.NET WebForms)
en API JSON pour l'app mobile. Chaque utilisateur se connecte avec **son** compte Business Portal :
le BFF ouvre une session portail à son nom et ne garde **jamais** le mot de passe.

## Lancer
```bash
npm install
npm run mock      # portail simulé, identifiants demo / demo
npm start         # vrai portail (https://www.belgianrail.be)
npm test          # tests des parseurs HTML
```
Variables : `PORT` (8787), `BFF_MOCK=1`, `APP_ORIGIN` (CORS, défaut `http://localhost:5179`), `PORTAL_BASE`.
En dev, Vite proxifie `/api` vers le BFF (`BFF_URL` pour changer l'adresse).

## API
Toutes les routes sauf `health` et `login` demandent `Authorization: Bearer <token>`.

| Route | Rôle | Côté portail |
|---|---|---|
| `GET /api/health` | mode (mock/portail) | — |
| `POST /api/login` `{username, password}` → `{token, user}` | ouvre une session | GET `/fr/b2b/Public/Login`, POST du formulaire (`main_0$LoginNameTextBox`, `main_0$PasswordTextBox`, `main_0$LoginButton`) |
| `POST /api/logout` | ferme la session | postback `HeaderControl$SignOutControl$LogoutButton` |
| `GET /api/contracts` | contrats | `<select …DropDownListContracts>` sur `/fr/b2b/Buy` |
| `GET /api/products?contract=` | produits | boutons radio de `/fr/b2b/Buy?Contract=` |
| `GET /api/employees?lastName=&firstName=` | carnet d'adresses | postback `PageEmployeePicker$SearchButton` (la date de naissance n'est pas renvoyée) |
| `GET /api/basket` | panier, prix HTVA par ligne + total TVAC | `/fr/b2b/Buy/ShoppingBasket` (`div.productDetails`, colonnes `col1`…`col8`) |
| `POST /api/basket` | ajoute une ligne **par voyageur** ; renvoie `{added, failed, basket}` | page Critères : postback livraison PDF (`…DeliveryMethod$0`) puis bouton `AddOrUpdateToShoppingBasketButton` |
| `DELETE /api/basket/:guid` | retire une ligne | `HiddenDeleteItemsType=DeleteOrderLines` + `HiddenOrderlineGuid` + `DeleteItemsButton` |
| `POST /api/checkout/prepare` | valide l'étape Livraison, renvoie le récapitulatif de l'étape Confirmation (cases à cocher, libellé du bouton final, total) — rien n'est commandé | `/fr/b2b/Buy/ShoppingBasket/Delivery` → `SaveAndNextBtn` |
| `POST /api/checkout/confirm` `{confirm: true, accepted: [...]}` | **commande réelle** : clique le bouton final détecté | bouton détecté par libellé (Confirmer / Commander / Valider…) ; structure journalisée (noms seulement) |
| `GET /api/tickets?from=&to=` | commandes E-Ticketing (90 j par défaut) avec leurs billets | `/fr/b2b/Reporting/CtolSalesOverview` : recherche (tous les contrats), puis un clic « détail » (bouton image `.x/.y`) par commande |
| `GET /api/tickets/:id/pdf` | PDF du billet, relayé par le BFF (l'URL du portail n'est jamais exposée) | `/Handler/TicketDownload.ashx` |

`POST /api/basket` :
```json
{ "contract": "BEVB", "product": "100Q20", "date": "2026-12-16", "firstClass": false,
  "fromId": "0108841004", "toId": "0108813003", "delivery": "pdf", "ref1": "Projet X",
  "travellers": [{ "firstName": "Alex", "lastName": "Demo", "email": "alex@example.org", "lang": "fr" }] }
```
Les gares sont les identifiants du portail (`"01"` + code UIC iRail sans son premier `0`). Le BFF
vérifie qu'elles figurent dans la liste autorisée du produit (`$b2bAutocompleteAllowedDepartureStations`).

## Ce qui a été vérifié sur le vrai portail (15/12/2026)
- Recherche d'employé, postback de livraison PDF, **ajout au panier**, lecture du panier et **suppression** :
  testés avec exactement ces requêtes (depuis une session ouverte dans Chrome), puis panier remis à 0.
- Page de connexion : le client la récupère et la reconnaît ; sans session, le BFF renvoie bien 401.
- Commandes E-Ticketing : recherche, détail et téléchargement du PDF vérifiés depuis la session Chrome (lecture seule).
- **Pas testé** : la connexion avec de vrais identifiants (à faire par toi), la livraison sur carte eID
  et les étapes Livraison / Confirmation (la dernière crée une vraie commande facturée).

## Sécurité (POC)
- Mot de passe transmis une fois au portail, jamais stocké ni journalisé ; jeton aléatoire de 256 bits.
- Sessions en mémoire, expirées après 30 min d'inactivité ; déconnexion du portail à la fermeture.
- 5 tentatives de connexion / minute / IP ; CORS limité à `APP_ORIGIN` ; corps JSON limité à 50 ko.
- Pour la production : HTTPS obligatoire, sessions dans un store partagé (Redis), journal d'audit,
  et accord de la SNCB pour l'usage automatisé du portail (ou mieux, une API B2B officielle).

## Limites connues
- Tout repose sur la structure HTML du portail : un changement de leur côté casse le parseur concerné
  (les tests `npm test` décrivent la structure attendue).
- On ne sait pas encore si le panier est lié au **compte** ou à la **session** : si c'est à la session,
  le lien « Ouvrir le panier du portail » ouvrira un panier vide, et il faudra brancher la validation dans le BFF.
- Suppléments Brussels Airport et livraison eID non gérés.

## Livraison eID

`POST /api/basket` accepte `delivery: "eid"` ; chaque voyageur doit alors porter `nrn` (n° de registre national, 11 chiffres, clé de contrôle vérifiée par `validNrn`).
Le BFF sélectionne « Carte-ID électronique » (postback, valeur `1025`) puis remplit `FieldControl_TravellerSocialSecurityNumber$TextBoxField`.
Le numéro n'est ni stocké ni journalisé par le BFF ; l'app le mémorise sur l'appareil (localStorage `poc.eid`, masqué, bouton « Oublier »).

## Session

Une session expire après 30 min d'inactivité. Dans l'app Android, ce sont les identifiants chiffrés (déverrouillés par le téléphone) qui remplacent une session longue.

## Validation finale (étape « Confirmer commande »)

Le bouton « Confirmer » du portail (`#triggerCommit`) n'est pas un envoi de formulaire : `script.js` → `commitShoppingBasket()`.
1. `POST /Handler/B2BOrder.ashx?action=commitshoppingbasket` (multipart : `action=CommitShoppingBasket`, `customerReference`, `password`) → en-tête `location` = id du traitement.
2. `GET /Handler/B2BOrder.ashx?action=status&type=commit&jobId=<id>` toutes les 3 s jusqu'à `{status: "committed"}` (2 min max).
3. Page Confirmation (`#checkoutUrl`, `…/ShoppingBasket/Confirmation?BasketId=…`).

Le portail exige le **mot de passe** à cette étape : l'app le demande dans la feuille de confirmation et le BFF le transmet sans le conserver ni le journaliser.
La case `AcceptTerms` n'est vérifiée que côté navigateur par le portail ; l'app l'exige quand même.
Les boutons de pop-in (« Fermer », « Imprimer ») ne sont jamais pris pour le bouton d'étape.
