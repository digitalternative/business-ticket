// Identifiant + mot de passe du portail chiffrés par le Keystore Android (plugin natif SecureCredentials).
// Le déchiffrement exige le verrouillage du téléphone (empreinte, visage, code, schéma, mot de passe).
// Uniquement dans l'app Android ; dans le navigateur, c'est le gestionnaire de mots de passe qui joue ce rôle.
import { registerPlugin } from '@capacitor/core'
import { isNative } from './api.js'

const Plugin = registerPlugin('SecureCredentials')

export const secureCreds = {
  // { available: verrouillage d'écran actif, saved: identifiants enregistrés }
  status: async () => (isNative() ? Plugin.status().catch(() => ({ available: false, saved: false })) : { available: false, saved: false }),
  save: (username, password) => Plugin.save({ username, password }),
  // Affiche l'invite système ; rejet avec code 'CANCELLED' si l'utilisateur annule.
  load: (title, subtitle) => Plugin.load({ title, ...(subtitle ? { subtitle } : {}) }),
  clear: () => (isNative() ? Plugin.clear().catch(() => {}) : Promise.resolve()),
}
