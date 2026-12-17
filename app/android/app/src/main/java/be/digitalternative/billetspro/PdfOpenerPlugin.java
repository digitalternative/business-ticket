package be.digitalternative.billetspro;

import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.net.Uri;
import android.util.Base64;
import androidx.core.content.FileProvider;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileOutputStream;

/**
 * Ouvre un PDF dans l'application PDF du téléphone (visionneuse système, Drive, Acrobat…).
 * Le fichier est écrit dans le cache de l'app et partagé en lecture seule via le FileProvider.
 */
@CapacitorPlugin(name = "PdfOpener")
public class PdfOpenerPlugin extends Plugin {

    @PluginMethod
    public void open(PluginCall call) {
        String data = call.getString("data");
        String name = call.getString("name", "billet.pdf").replaceAll("[^A-Za-z0-9._-]", "_");
        if (data == null) { call.reject("Aucun PDF", "FAILED"); return; }
        try {
            File dir = new File(getContext().getCacheDir(), "pdf");
            if (!dir.exists() && !dir.mkdirs()) throw new Exception("Dossier cache indisponible");
            File file = new File(dir, name.endsWith(".pdf") ? name : name + ".pdf");
            try (FileOutputStream out = new FileOutputStream(file)) {
                out.write(Base64.decode(data, Base64.DEFAULT));
            }
            Uri uri = FileProvider.getUriForFile(getContext(), getContext().getPackageName() + ".fileprovider", file);
            Intent intent = new Intent(Intent.ACTION_VIEW)
                .setDataAndType(uri, "application/pdf")
                .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
            try {
                getActivity().startActivity(intent);
            } catch (ActivityNotFoundException e) {
                call.reject("Aucune application pour lire les PDF", "NO_APP");
                return;
            }
            call.resolve();
        } catch (Exception e) {
            call.reject(e.getMessage(), "FAILED");
        }
    }
}
