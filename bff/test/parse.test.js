// Fixtures synthétiques reproduisant la structure HTML relevée sur le portail le 15/12/2026.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import * as cheerio from 'cheerio'
import { formFields, isLoginPage, isLoggedIn, parseUser, parseContracts, parseProducts, parseStations, parseEmployees, parseBasket, F } from '../portal.js'

const LOGIN = `<form method="post" action="./Login?ReturnUrl=%2ffr%2fb2b" id="Form1">
<input type="hidden" name="__VIEWSTATE" value="VS" /><input type="hidden" name="__EVENTVALIDATION" value="EV" />
<input name="main_0$LoginNameTextBox" type="text" /><input name="main_0$PasswordTextBox" type="password" />
<input type="submit" name="main_0$LoginButton" value="Accéder au compte" /></form>`

const HOME = `<div>SNCB Business Portal Bienvenue, ALEX DEMO</div><a href="/fr/b2b/Messages">Notifications (4)</a>
<a href="javascript:__doPostBack('HeaderControl$SignOutControl$LogoutButton','')">Déconnexion</a>
<form action="./Buy"><select name="HeaderControl$OrganisationPicker1$OrganizationDropDownList"><option selected value="1">ORG DEMO</option></select>
<select name="${F.contracts}"><option value="">Sélectionnez un contrat...</option><option value="BEVB">E-Ticketing - BEVB</option></select>
<input type="radio" id="a1" name="age" value="adult" checked><label for="a1">Adulte (26-64 ans)</label>
<input type="radio" id="p1" name="prod" value="100Q20"><label for="p1">Ticket Toute Heure Adulte(26-64 ans)</label>
<input type="radio" id="p2" name="prod" value="110800"><label for="p2">SUPPLEMENT VERS BRUSSELS AIRPORT</label>
<input type="radio" id="m1" name="meth" value="Manual"><label for="m1">Encodage manuel</label>
</form>`

const CRITERIA_JS = `<script>//<![CDATA[
$b2bAutocompleteAllowedDepartureStations = [{"label":"LIEGE-GUILLEMINS","id":"0108841004"},{"label":"BRUXELLES-CENTRAL","id":"0108813003"}];
$b2bAutocompleteAllowedArrivalStations = [];//]]></script>`

const EMPLOYEES = `<div id="PageEmployeePicker_panel"><table>
<tr><th></th><th>Nom</th><th>Prénom</th><th>Date de naissance</th><th>E-mail</th><th>Groupe</th><th>Langue</th></tr>
<tr class="dark-blue"><td><input type="radio" name="PageEmployeePicker$EmployeesListView$ctrl0$Employees" value="SelectEmployeeRadioButton"></td>
<td>DEMO</td><td>ALEX</td><td>1/01/1990</td><td>alex.demo@example.org</td><td></td><td>FR</td></tr></table></div>`

const BASKET = `<div>2 articles | 37,60 € TVA incl.</div><div id="shoppingbasket"><table><tbody>
<tr><td><a href="javascript:ToggleProductDetails('100Q20')"></a></td><td>Ticket Toute Heure Adulte(26-64 ans) (2)</td><td>35,48 €</td></tr>
<tr class="productdetailRow" id="100Q20Table"><td>
 <div class="productDetails Full" id="x_fc8cd8e4-d4df-4442-aee1-393cc995eecd"><table class="productDetails"><tbody><tr>
  <td class="col1">ALEX DEMO</td><td class="col2">Classe : 02 Type de voyage: Trajet simple</td><td class="col3">Le: 15/12/2026</td>
  <td class="col4">De: LIEGE-GUILLEMINS Vers: BRUXELLES-CENTRAL</td><td class="col5">Ref. 1: TEST Ref. 2: /</td>
  <td class="col8">17,74 € (TVA excl.) Mode de livraison: PDF (alex.demo@example.org)</td>
  <td class="col9"><a href="javascript:__doPostBack('...$ProductDetails1$DeleteButton','')">Supprimer</a></td></tr></tbody></table></div>
 <div class="productDetails Full" id="x_5cbfb389-f847-4908-8737-20f21783b416"><table class="productDetails"><tbody><tr>
  <td class="col1">JULIE MARTIN</td><td class="col2">Classe : 01</td><td class="col3">Le: 16/12/2026</td>
  <td class="col4">De: NAMUR Vers: BRUXELLES-MIDI</td><td class="col5">Ref. 1: / Ref. 2: /</td><td class="col8">1.017,74 € (TVA excl.)</td></tr></tbody></table></div>
</td></tr></tbody></table></div>`

test('détection page de connexion / session ouverte', () => {
  assert.equal(isLoginPage(cheerio.load(LOGIN)), true)
  assert.equal(isLoggedIn(cheerio.load(LOGIN)), false)
  assert.equal(isLoggedIn(cheerio.load(HOME)), true)
  assert.deepEqual(parseUser(cheerio.load(HOME)), { name: 'ALEX DEMO', organisation: 'ORG DEMO' })
})

test('formFields : champs cachés, pas de bouton submit, radios cochés seulement', () => {
  const fd = formFields(cheerio.load(LOGIN))
  assert.equal(fd.get('__VIEWSTATE'), 'VS')
  assert.equal(fd.get('__EVENTVALIDATION'), 'EV')
  assert.equal(fd.has('main_0$LoginButton'), false)
  const fd2 = formFields(cheerio.load(HOME))
  assert.equal(fd2.get('age'), 'adult')
  assert.equal(fd2.has('prod'), false)
})

test('contrats et produits', () => {
  const $ = cheerio.load(HOME)
  assert.deepEqual(parseContracts($), [{ code: 'BEVB', label: 'E-Ticketing - BEVB' }])
  assert.deepEqual(parseProducts($).map((p) => p.code), ['100Q20', '110800'])
})

test('gares autorisées', () => {
  assert.deepEqual(parseStations(CRITERIA_JS), [{ id: '0108841004', label: 'LIEGE-GUILLEMINS' }, { id: '0108813003', label: 'BRUXELLES-CENTRAL' }])
})

test('employés (sans date de naissance)', () => {
  assert.deepEqual(parseEmployees(cheerio.load(EMPLOYEES)), [{ lastName: 'DEMO', firstName: 'ALEX', email: 'alex.demo@example.org', group: null, lang: 'fr' }])
})

test('panier', () => {
  const b = parseBasket(cheerio.load(BASKET))
  assert.equal(b.count, 2)
  assert.equal(b.totalInclVat, 37.6)
  assert.equal(b.lines.length, 2)
  assert.deepEqual(b.lines[0], {
    guid: 'fc8cd8e4-d4df-4442-aee1-393cc995eecd', productCode: '100Q20', productName: 'Ticket Toute Heure Adulte(26-64 ans)',
    traveller: 'ALEX DEMO', class: '02', date: '15/12/2026', from: 'LIEGE-GUILLEMINS', to: 'BRUXELLES-CENTRAL',
    ref1: 'TEST', ref2: null, priceExclVat: 17.74, delivery: 'PDF',
  })
  assert.equal(b.lines[1].priceExclVat, 1017.74)
  assert.equal(b.lines[1].class, '01')
})

test('étape de confirmation : bouton principal, cases, total, boutons parasites ignorés', async () => {
  const { parseStep } = await import('../portal.js')
  const $ = cheerio.load(`<body><div>1. Choix produit 2. Critères 3. Panier 4. Livraison 5. Confirmation</div>
  <form><div>E-Ticketing - BEVB Total : 18,80 € TVA incl.</div>
  <input type="checkbox" id="cgv" name="main_0$ContentPlaceHolder$content_0$AcceptTerms"><label for="cgv">J'accepte les conditions</label>
  <input type="submit" name="PageEmployeePicker$SearchButton" value="Chercher">
  <input type="submit" name="main_0$ContentPlaceHolder$content_0$PreviousBtn" value="Précédent">
  <input type="submit" name="main_0$ContentPlaceHolder$content_0$ConfirmBtn" value="Confirmer la commande">
  </form><div>Information sur l'utilisation de cookies blabla</div></body>`)
  const s = parseStep($)
  assert.equal(s.primary.name, 'main_0$ContentPlaceHolder$content_0$ConfirmBtn')
  assert.equal(s.checkboxes.length, 1)
  assert.equal(s.checkboxes[0].label, "J'accepte les conditions")
  assert.equal(s.total, 18.8)
  assert.equal(s.buttons.some((b) => /Search/.test(b.name)), false)
  assert.match(s.text, /^E-Ticketing - BEVB Total/)
  assert.doesNotMatch(s.text, /cookies/)
})

test('commandes E-Ticketing : liste et détail', async () => {
  const { parseOrders, parseOrderDetails } = await import('../portal.js')
  const LIST = `<table><tr><th></th><th>Date de commande</th><th>Type contrat</th><th>Contrat</th><th>Référence client</th><th>N° dossier</th><th>Prix total</th><th>Statut</th></tr>
  <tr><td><input type="image" name="main_0$x$CtolSalesControl$SalesRepeater$ctl01$ShowDetailsButton"></td><td>15/12/2026</td><td>E-Ticketing</td><td>BEVB</td><td>Projet A</td><td>707146IE4F</td><td>4,30 €</td><td>À comptabiliser</td></tr>
  <tr><td colspan="8"><div class="salesDetails"></div></td></tr></table>`
  assert.deepEqual(parseOrders(cheerio.load(LIST)), [{ detailsButton: 'main_0$x$CtolSalesControl$SalesRepeater$ctl01$ShowDetailsButton', orderDate: '2026-12-15', contractType: 'E-Ticketing', contract: 'BEVB', customerRef: 'Projet A', dossier: '707146IE4F', totalInclVat: 4.3, status: 'À comptabiliser' }])
  const DET = `<div class="salesDetails"></div><div class="salesDetails"><table><tr><td><table><tr><td>Produit</td><td>Ticket Toute Heure Adulte(26-64 ans)</td></tr><tr><td>Type</td><td>VENTE</td></tr>
  <tr><td>Donneur d'ordre</td><td>ALEX DEMO</td></tr><tr><td>Voyageur</td><td>ALEX DEMO</td></tr><tr><td></td></tr><tr><td>Billet</td><td><a href="../../../Handler/TicketDownload.ashx?a=1&b=2">Télécharger</a></td></tr></table></td>
  <td><table><tr><td>Nombre</td><td>1</td></tr><tr><td>Prix brut</td><td>4,30 €</td></tr><tr><td>Classe</td><td>02</td></tr><tr><td>Trajet</td><td>Trajet simple</td></tr><tr><td>Le</td><td>15/12/2026</td></tr><tr><td></td><td></td></tr><tr><td>Mode de livraison</td><td>PDF</td></tr></table></td>
  <td><table><tr><td>Départ</td><td>GEMBLOUX</td></tr><tr><td>Fin</td><td>NAMUR</td></tr><tr><td>Via</td><td>/</td></tr></table></td></tr></table></div>`
  assert.deepEqual(parseOrderDetails(cheerio.load(DET)), [{
    product: 'Ticket Toute Heure Adulte(26-64 ans)', type: 'VENTE', orderedBy: 'ALEX DEMO', traveller: 'ALEX DEMO', quantity: 1, grossPrice: 4.3,
    class: '02', trip: 'Trajet simple', travelDate: '2026-12-15', delivery: 'PDF', from: 'GEMBLOUX', to: 'NAMUR', via: null,
    downloadHref: '../../../Handler/TicketDownload.ashx?a=1&b=2',
  }])
})

test('n° de registre national : clé de contrôle', async () => {
  const { validNrn } = await import('../portal.js')
  assert.equal(validNrn('85.07.30-033.28'), true) // 850730033 mod 97 = 69 -> clé 28
  assert.equal(validNrn('85073003329'), false)
  assert.equal(validNrn('01010101215'), true) // né en 2000+ : 2010101012 mod 97 = 82 -> clé 15
  assert.equal(validNrn('123'), false)
})

test('détail de commande : lit le bloc de la ligne cliquée, pas le premier déplié', async () => {
  const { parseOrderDetails } = await import('../portal.js')
  const cheerio = await import('cheerio')
  const box = (dep, price) => `<div class="salesDetails"><table><tr><td><table><tr><td>Produit</td><td>Ticket</td></tr></table></td><td><table><tr><td>Prix brut</td><td>${price}</td></tr><tr><td>Le</td><td>15/12/2026</td></tr></table></td><td><table><tr><td>Départ</td><td>${dep}</td></tr><tr><td>Fin</td><td>NAMUR</td></tr></table></td></tr></table></div>`
  const $ = cheerio.load(box('GEMBLOUX', '4,30 €') + '<div class="salesDetails"></div>' + box('LIEGE', '6,80 €'))
  assert.equal(parseOrderDetails($, 2)[0].from, 'LIEGE')
  assert.equal(parseOrderDetails($, 1).length, 0)
  assert.equal(parseOrderDetails($)[0].from, 'GEMBLOUX')
})

test('étape Confirmation : bouton JavaScript détecté, boutons de pop-in ignorés', async () => {
  const { parseStep } = await import('../portal.js')
  const cheerio = await import('cheerio')
  const $ = cheerio.load(`<form><div class="pop-in-grid"><a href="javascript:__doPostBack('main_0$x$content_0$LinkButton1','')">Imprimer</a></div>
    <div id="faiConfirmationDialog"><a href="javascript:__doPostBack('main_0$ShoppingBasketConfirmation$LinkButton1','')">Fermer</a></div>
    <input type="checkbox" name="main_0$content_0$AcceptTerms"><div class="btn-orange"><input type="button" id="triggerCommit" value="Confirmer"></div>
    <script>var x = "Error livraison";</script></form>`)
  const st = parseStep($)
  assert.equal(st.primary.kind, 'ajax-commit')
  assert.ok(!st.buttons.some((b) => /Fermer|Imprimer/.test(b.label)))
  assert.ok(!/Error livraison/.test(st.text))
})

test('étape Confirmation : mot de passe, référence client, URL de fin', async () => {
  const { parseStep } = await import('../portal.js')
  const cheerio = await import('cheerio')
  const $ = cheerio.load(`<form><input id="CustomerReference" maxlength="40"><input id="Password" type="password">
    <input type="hidden" id="checkoutUrl" value="/fr/b2b/Buy/ShoppingBasket/Confirmation?BasketId=x"><input type="button" id="triggerCommit" value="Confirmer"></form>`)
  const st = parseStep($)
  assert.equal(st.needsPassword, true)
  assert.equal(st.customerRefMax, 40)
  assert.match(st.checkoutUrl, /Confirmation/)
})
