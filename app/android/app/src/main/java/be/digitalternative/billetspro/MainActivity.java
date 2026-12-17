package be.digitalternative.billetspro;

import android.os.Bundle;
import androidx.activity.EdgeToEdge;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(SecureCredentialsPlugin.class); // identifiants chiffrés, déverrouillés par le verrouillage du téléphone
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);
    }
}
