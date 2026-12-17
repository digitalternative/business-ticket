package be.digitalternative.billetspro;

import android.app.KeyguardManager;
import android.content.Context;
import android.content.SharedPreferences;
import android.os.Build;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyPermanentlyInvalidatedException;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import androidx.annotation.NonNull;
import androidx.biometric.BiometricManager;
import androidx.biometric.BiometricPrompt;
import androidx.core.content.ContextCompat;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.nio.charset.StandardCharsets;
import java.security.KeyFactory;
import java.security.KeyPairGenerator;
import java.security.KeyStore;
import java.security.PrivateKey;
import java.security.PublicKey;
import java.security.spec.MGF1ParameterSpec;
import java.security.spec.X509EncodedKeySpec;
import javax.crypto.Cipher;
import javax.crypto.spec.OAEPParameterSpec;
import javax.crypto.spec.PSource;
import org.json.JSONObject;

/**
 * Identifiant + mot de passe du portail, chiffrés par une clé RSA de l'Android Keystore (matériel sécurisé du téléphone).
 * - Chiffrer n'utilise que la clé publique : pas d'authentification à l'enregistrement.
 * - Déchiffrer exige le verrouillage du téléphone (empreinte, visage, code, schéma ou mot de passe), à chaque utilisation.
 * - La clé est invalidée si le téléphone n'a plus de verrouillage ; les données sont alors effacées.
 * Rien n'est sauvegardé hors de l'appareil (sauvegardes Android désactivées).
 */
@CapacitorPlugin(name = "SecureCredentials")
public class SecureCredentialsPlugin extends Plugin {

    private static final String KEY_ALIAS = "billetspro.credentials";
    private static final String PREFS = "billetspro.secure";
    private static final String BLOB = "credentials";
    private static final String TRANSFORMATION = "RSA/ECB/OAEPWithSHA-256AndMGF1Padding";
    // Keystore Android : OAEP SHA-256, MGF1 en SHA-1 (seule combinaison acceptée par le matériel pour le déchiffrement).
    private static final OAEPParameterSpec OAEP = new OAEPParameterSpec("SHA-256", "MGF1", MGF1ParameterSpec.SHA1, PSource.PSpecified.DEFAULT);
    private static final int AUTHENTICATORS = BiometricManager.Authenticators.BIOMETRIC_STRONG | BiometricManager.Authenticators.DEVICE_CREDENTIAL;
    private static final int AUTHENTICATORS_LEGACY = BiometricManager.Authenticators.BIOMETRIC_WEAK | BiometricManager.Authenticators.DEVICE_CREDENTIAL;

    private SharedPreferences prefs() {
        return getContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    private boolean deviceSecure() {
        KeyguardManager km = (KeyguardManager) getContext().getSystemService(Context.KEYGUARD_SERVICE);
        return km != null && km.isDeviceSecure();
    }

    @PluginMethod
    public void status(PluginCall call) {
        JSObject r = new JSObject();
        r.put("available", deviceSecure());
        r.put("saved", prefs().contains(BLOB));
        call.resolve(r);
    }

    @PluginMethod
    public void save(PluginCall call) {
        String username = call.getString("username"), password = call.getString("password");
        if (username == null || password == null) { call.reject("Identifiant et mot de passe requis."); return; }
        if (!deviceSecure()) { call.reject("Aucun verrouillage d'écran sur ce téléphone.", "NO_LOCK"); return; }
        try {
            JSONObject json = new JSONObject();
            json.put("u", username);
            json.put("p", password);
            Cipher cipher = Cipher.getInstance(TRANSFORMATION);
            cipher.init(Cipher.ENCRYPT_MODE, publicKey(), OAEP);
            byte[] enc = cipher.doFinal(json.toString().getBytes(StandardCharsets.UTF_8));
            prefs().edit().putString(BLOB, Base64.encodeToString(enc, Base64.NO_WRAP)).apply();
            call.resolve();
        } catch (Exception e) {
            call.reject("Enregistrement sécurisé impossible : " + e.getMessage());
        }
    }

    @PluginMethod
    public void load(PluginCall call) {
        String blob = prefs().getString(BLOB, null);
        if (blob == null) { call.reject("Aucun identifiant enregistré.", "NONE"); return; }
        if (!deviceSecure()) { clearAll(); call.reject("Verrouillage d'écran désactivé : identifiants effacés.", "NO_LOCK"); return; }
        String title = call.getString("title", "Déverrouiller Billets Pro");
        String subtitle = call.getString("subtitle", null);
        getActivity().runOnUiThread(() -> {
            try {
                PrivateKey key = privateKey();
                if (key == null) { clearAll(); call.reject("Clé introuvable : reconnectez-vous.", "NONE"); return; }
                Cipher cipher = Cipher.getInstance(TRANSFORMATION);
                boolean perUse = Build.VERSION.SDK_INT >= Build.VERSION_CODES.R;
                if (perUse) cipher.init(Cipher.DECRYPT_MODE, key, OAEP);

                BiometricPrompt.PromptInfo.Builder info = new BiometricPrompt.PromptInfo.Builder()
                    .setTitle(title)
                    .setAllowedAuthenticators(perUse ? AUTHENTICATORS : AUTHENTICATORS_LEGACY);
                if (subtitle != null) info.setSubtitle(subtitle);

                BiometricPrompt prompt = new BiometricPrompt(getActivity(), ContextCompat.getMainExecutor(getContext()), new BiometricPrompt.AuthenticationCallback() {
                    @Override
                    public void onAuthenticationSucceeded(@NonNull BiometricPrompt.AuthenticationResult result) {
                        try {
                            Cipher c = cipher;
                            if (perUse) c = result.getCryptoObject().getCipher();
                            else c.init(Cipher.DECRYPT_MODE, key, OAEP); // clé valable quelques secondes après l'authentification
                            byte[] dec = c.doFinal(Base64.decode(blob, Base64.NO_WRAP));
                            JSONObject json = new JSONObject(new String(dec, StandardCharsets.UTF_8));
                            JSObject r = new JSObject();
                            r.put("username", json.getString("u"));
                            r.put("password", json.getString("p"));
                            call.resolve(r);
                        } catch (Exception e) {
                            call.reject("Déchiffrement impossible : " + e.getMessage(), "FAILED");
                        }
                    }

                    @Override
                    public void onAuthenticationError(int code, @NonNull CharSequence msg) {
                        boolean cancelled = code == BiometricPrompt.ERROR_USER_CANCELED || code == BiometricPrompt.ERROR_NEGATIVE_BUTTON || code == BiometricPrompt.ERROR_CANCELED;
                        call.reject(msg.toString(), cancelled ? "CANCELLED" : "FAILED");
                    }
                });
                if (perUse) prompt.authenticate(info.build(), new BiometricPrompt.CryptoObject(cipher));
                else prompt.authenticate(info.build());
            } catch (KeyPermanentlyInvalidatedException e) {
                clearAll();
                call.reject("La sécurité du téléphone a changé : reconnectez-vous.", "NONE");
            } catch (Exception e) {
                call.reject("Déverrouillage impossible : " + e.getMessage(), "FAILED");
            }
        });
    }

    @PluginMethod
    public void clear(PluginCall call) {
        clearAll();
        call.resolve();
    }

    private void clearAll() {
        prefs().edit().remove(BLOB).apply();
        try {
            KeyStore ks = KeyStore.getInstance("AndroidKeyStore");
            ks.load(null);
            ks.deleteEntry(KEY_ALIAS);
        } catch (Exception ignored) {}
    }

    private PrivateKey privateKey() throws Exception {
        KeyStore ks = KeyStore.getInstance("AndroidKeyStore");
        ks.load(null);
        return (PrivateKey) ks.getKey(KEY_ALIAS, null);
    }

    private PublicKey publicKey() throws Exception {
        KeyStore ks = KeyStore.getInstance("AndroidKeyStore");
        ks.load(null);
        if (!ks.containsAlias(KEY_ALIAS)) {
            KeyGenParameterSpec.Builder spec = new KeyGenParameterSpec.Builder(KEY_ALIAS, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                .setKeySize(2048)
                .setDigests(KeyProperties.DIGEST_SHA256, KeyProperties.DIGEST_SHA1)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_RSA_OAEP)
                .setUserAuthenticationRequired(true);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                spec.setUserAuthenticationParameters(0, KeyProperties.AUTH_BIOMETRIC_STRONG | KeyProperties.AUTH_DEVICE_CREDENTIAL);
            } else {
                spec.setUserAuthenticationValidityDurationSeconds(15);
            }
            KeyPairGenerator g = KeyPairGenerator.getInstance(KeyProperties.KEY_ALGORITHM_RSA, "AndroidKeyStore");
            g.initialize(spec.build());
            g.generateKeyPair();
        }
        // Copie logicielle de la clé publique : le chiffrement n'a pas besoin d'authentification.
        PublicKey pub = ks.getCertificate(KEY_ALIAS).getPublicKey();
        return KeyFactory.getInstance(pub.getAlgorithm()).generatePublic(new X509EncodedKeySpec(pub.getEncoded()));
    }
}
