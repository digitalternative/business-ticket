# Le portail Business SNCB, vu par Billets Pro

Notes de rétro-ingénierie du portail https://www.belgianrail.be/fr/b2b (relevé du 15/12/2026), sur lesquelles
s'appuie `bff/portal.js`. Si le portail change, c'est ici qu'il faut repartir.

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
| Livraison / confirmation | Étapes 4 et 5 du panier ; validation finale en AJAX (`B2BOrder.ashx`) | BFF, voir `bff/README.md` |

## Parcours du panier (relevé le 15/12/2026)
1. Page Critères : les champs cachés `HiddenFromStation=0108841004` / `HiddenToStation=0108813003` confirment la correspondance avec les codes iRail.
2. « Sélectionnez employé » : recherche = **POST sur la même URL** (mise à jour partielle) ; choisir une fiche remplit prénom, nom, langue et e-mail.
3. Choisir « PDF » ajoute un champ e-mail de livraison et une case « copie à moi ».
4. « Ajouter à votre panier » = POST sur `/fr/b2b/Buy/OrderProperties?...`, puis une fenêtre propose « Nouvelle commande de ce produit / Autre produit / Vers panier ».
5. Panier : chaque ligne a des actions par postback, `…$ProductDetails1$EditButton` / `DuplicateButton` / `DeleteButton` (avec une fenêtre de confirmation). « Suivant » mène à `/fr/b2b/Buy/ShoppingBasket/Delivery`.
6. Article supprimé : le panier est revenu à 0 article / 0,00 €.

**« Dupliquer »** existe déjà côté portail : c'est la brique idéale pour le « Racheter » de l'app.
