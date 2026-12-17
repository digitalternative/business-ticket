# Audit de sécurité — POC « Billets Pro » (app React/Android + BFF Node)

Date : 15/12/2026. Périmètre : `bff/` (server.js, portal.js), `sncb-poc/` (app web), APK de debug.

## Corrigé pendant l'audit

| Point | Correction |
|---|---|
| Les données de l'app (jeton de session, n° de registre national, historique) partaient dans les sauvegardes Android (`allowBackup=true`) | `allowBackup=false`, `fullBackupContent=false`, règles d'extraction excluant tout (cloud et transfert d'appareil) |
| Le mot de passe de confirmation de commande pouvait être essayé sans limite avec un jeton volé | 5 essais / minute / session sur `/api/checkout/confirm` |
| Une redirection du portail vers un autre domaine aurait reçu les cookies de session du portail | Redirection hors `belgianrail.be` refusée |
| En-têtes de sécurité absents sur l'API | `nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer` |
| Liste des tentatives de connexion jamais purgée | Purge chaque minute |

## Risques restants (par gravité)

1. **Résolu pour l'app Android** (la logique du BFF tourne dans l'app, appels directs en HTTPS au portail, trafic en clair désactivé). **Reste valable pour la version web si le BFF est exposé :** BFF en HTTP clair. Pour l'APK, le BFF écoute sur toutes les interfaces (`*:8787`) et le trafic est en clair (Android autorise le cleartext). Sur le même Wi‑Fi, n'importe qui peut lire l'identifiant, le mot de passe du portail (connexion et confirmation), le jeton de session, le n° de registre national et les billets. → Avant toute utilisation hors démo : HTTPS avec un certificat valide (reverse proxy, ou tunnel type Tailscale), puis supprimer `cleartext` dans `capacitor.config.json`.
2. **Résolu : jeton de session de 7 jours (« Rester connecté » supprimé ; sessions de 30 min).** Ancien constat : Stocké en `localStorage` (privé à l'app sur Android, lisible par tout script de la page en web). Un jeton volé donne accès au panier, aux billets (PDF valides) et aux noms/e‑mails des voyageurs pendant 7 jours ; la commande reste protégée par la ressaisie du mot de passe. → Durée plus courte, liaison du jeton à l'appareil, stockage dans le Keystore Android (plugin de stockage sécurisé).
3. **Moyen : n° de registre national mémorisé en clair** (`localStorage`, clé `poc.eid`). Donnée personnelle sensible (RGPD). Sur Android il reste dans le stockage privé de l'app et n'est plus sauvegardé ; dans le navigateur, il est lisible par l'utilisateur du poste. → Keystore Android / chiffrement, ou ne pas le mémoriser.
4. **Moyen : APK de debug.** `debuggable=true` (inspection WebView et données via USB), signé avec la clé de debug. → Build de release signé avant toute diffusion.
5. **Faible : sessions en mémoire, sans plafond.** Un redémarrage déconnecte tout le monde ; pas de limite de sessions (limité indirectement par 5 connexions / minute / IP). Derrière le proxy Vite, toutes les connexions web partagent l'IP 127.0.0.1.
6. **Faible : keep-alive du portail.** L'app Android ping le portail toutes les 10 min tant qu'elle est au premier plan (le BFF ne le fait plus) ; au‑delà de ce que le portail prévoit ; à valider avec la SNCB (et plus largement l'usage automatisé du portail au regard de ses conditions d'utilisation).
7. **Faible : dépendance `cheerio` → `css-what` (avis modérés).** Les sélecteurs passés à cheerio sont fixes dans le code, donc non exploitables ici ; à mettre à jour quand une version corrigée de cheerio sortira.
8. **Faible : CORS autorise `http://localhost` et `https://localhost`.** Nécessaire pour l'app Android ; l'API utilise un jeton Bearer (pas de cookies), donc pas de risque CSRF.

## Points vérifiés sans problème

- Mot de passe : jamais stocké ni journalisé par l'app ou le BFF ; le journal ne contient que des noms de champs et libellés de boutons.
- Sessions isolées : une instance de client portail par jeton (cookies, panier, liens PDF non partagés) ; jeton aléatoire 256 bits.
- Téléchargement PDF : liens du portail jamais exposés à l'app, ids opaques, contrôle de même origine (pas de SSRF).
- Entrées validées (dates, ids de gares, GUID de ligne, n° de registre national avec clé de contrôle), tailles bornées.
- Pas d'injection HTML côté app (React, aucun `dangerouslySetInnerHTML`).
- La commande réelle exige : case CGV, confirmation explicite (`confirm: true`) et mot de passe du portail ; boutons de pop-in jamais cliqués.
- App web : `npm audit` sans vulnérabilité. Serveur Vite limité à 127.0.0.1.
