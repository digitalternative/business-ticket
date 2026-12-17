# Billets Pro

Application mobile pour acheter et retrouver les billets de train SNCB d'une organisation, sans passer par le
[portail Business](https://www.belgianrail.be/fr/b2b/Buy). Chaque utilisateur se connecte avec son propre compte
du portail : les commandes, les prix et la facturation restent ceux du contrat de l'organisation.

> Application indépendante, non officielle et non affiliée à la SNCB. Elle pilote le portail Business tel qu'un
> navigateur le ferait ; un changement de ce portail peut demander une mise à jour de l'app.

## Fonctionnalités

- **Acheter en trois étapes** : trajet, voyageurs, confirmation. Le produit (Toute heure, Heures creuses,
  Week-end, Train+, Intervention majorée) se déduit des choix ; les prochains trains s'affichent en temps réel.
- **Plusieurs voyageurs** du carnet d'adresses du portail en une seule commande (un billet par personne).
- **Livraison PDF ou carte eID** ; le n° de registre national est vérifié et peut être retenu sur l'appareil.
- **Panier et validation finale** dans l'app, avec les vrais prix du portail.
- **Mes billets** : billets achetés sur les 90 derniers jours, filtrés sur l'utilisateur connecté, mis en avant
  par date ; code Aztec affiché en grand pour le contrôle, PDF complet à la demande.
- **Hors ligne** : « Télécharger » garde le billet (PDF et code) sur l'appareil, consultable sans réseau.
- **Trajets récents** : racheter en un geste, ou retirer de l'historique.
- **Déverrouillage par le téléphone** (app Android) : identifiant et mot de passe chiffrés par le téléphone,
  déverrouillés par empreinte, visage ou code au démarrage et à la confirmation d'une commande.

## Architecture

```
app/  ── React + Vite ─┬─ navigateur : appels HTTP au BFF (/api)
                        └─ Android (Capacitor) : logique du BFF embarquée, HTTPS direct vers le portail
bff/  ── Node + Express : client du portail (postbacks ASP.NET) et API JSON
iRail ── gares et horaires (API publique)
```

- `bff/portal.js` et `bff/service.js` contiennent toute la logique métier. Le serveur Node les expose pour la
  version web ; l'app Android les embarque et parle directement au portail via le HTTP natif (pas de serveur).
- Le portail n'a pas d'API : voir [docs/portail-b2b.md](docs/portail-b2b.md) pour ce qui a été relevé et
  [bff/README.md](bff/README.md) pour l'API du BFF.

| Dossier | Contenu |
|---|---|
| `app/` | app React (`src/`), projet Android (`android/`), icône (`resources/icon.svg`) |
| `bff/` | serveur Node, client du portail, mode simulé, tests |
| `docs/` | notes sur le portail Business |
| `SECURITY.md` | audit de sécurité et risques restants |

## Démarrer (version web)

Node 22 ou plus.

```bash
cd bff && npm install && npm start      # vrai portail ; npm run mock pour un portail simulé (demo / demo)
```

```bash
cd app && npm install && npm run dev    # http://localhost:5173, /api proxifié vers le BFF (port 8787)
```

Tests du BFF : `cd bff && npm test`.

## App Android

Identifiant `be.digitalternative.billetspro`, nom « Billets Pro ». JDK 21 et SDK Android (plateforme 37) requis ;
`app/android/local.properties` indique le chemin du SDK.

```bash
cd app && npx vite build && npx cap sync android
cd android && ./gradlew assembleDebug   # → app/build/outputs/apk/debug/app-debug.apk
```

- Pas de serveur à déployer : l'app contacte uniquement `www.belgianrail.be` (HTTPS) et iRail.
- Identifiants chiffrés par une clé de l'Android Keystore (`SecureCredentialsPlugin.java`) ; « Se déconnecter »
  les efface, et ils deviennent illisibles si le verrouillage d'écran est retiré.
- Billets téléchargés dans le stockage privé de l'app ; trafic en clair et sauvegardes Android désactivés.
- Les APK publiés sont des builds de debug : installation manuelle (« sources inconnues »).

## Sécurité

Voir [SECURITY.md](SECURITY.md). En résumé : le mot de passe n'est jamais stocké en clair, ni par le BFF ni par
l'app ; la version web garde une session de 30 minutes ; l'usage automatisé du portail est à valider avec la SNCB.
