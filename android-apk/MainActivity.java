package com.opticadual.camera;

import android.os.Bundle;
import android.view.KeyEvent;
import android.view.WindowManager;
import android.webkit.PermissionRequest;
import android.webkit.WebChromeClient;
import android.webkit.WebSettings;
import com.getcapacitor.BridgeActivity;

/**
 * MainActivity nativo para el APK de Óptica Dual (Java puro para compatibilidad
 * directa con cualquier versión de Capacitor Android sin configurar Kotlin).
 * 1. Marca el User-Agent con OpticaDualAPK/1.0.0 para ocultar botones web de descarga.
 * 2. Concede el permiso de cámara al WebView cuando el usuario ya aceptó en Android.
 * 3. Intercepta los botones físicos de Volumen Arriba / Abajo / Cámara sin mover
 *    el volumen del sistema y dispara el evento 'optica:volume-shutter' en la app.
 */
public class MainActivity extends BridgeActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        // Mantener la pantalla encendida mientras usas la cámara
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);

        if (getBridge() != null && getBridge().getWebView() != null) {
            WebSettings settings = getBridge().getWebView().getSettings();
            String ua = settings.getUserAgentString();
            if (ua != null && !ua.contains("OpticaDualAPK")) {
                settings.setUserAgentString(ua + " OpticaDualAPK/1.0.0");
            }

            getBridge().getWebView().setWebChromeClient(new WebChromeClient() {
                @Override
                public void onPermissionRequest(final PermissionRequest request) {
                    runOnUiThread(() -> request.grant(request.getResources()));
                }
            });
        }
    }

    @Override
    public boolean onKeyDown(int keyCode, KeyEvent event) {
        if (event != null && event.getRepeatCount() > 0) {
            if (keyCode == KeyEvent.KEYCODE_VOLUME_UP
                || keyCode == KeyEvent.KEYCODE_VOLUME_DOWN
                || keyCode == KeyEvent.KEYCODE_CAMERA) {
                return true;
            }
            return super.onKeyDown(keyCode, event);
        }

        String direction = null;
        if (keyCode == KeyEvent.KEYCODE_VOLUME_UP) {
            direction = "up";
        } else if (keyCode == KeyEvent.KEYCODE_VOLUME_DOWN) {
            direction = "down";
        } else if (keyCode == KeyEvent.KEYCODE_CAMERA) {
            direction = "camera";
        }

        if (direction != null && getBridge() != null && getBridge().getWebView() != null) {
            final String js = "window.dispatchEvent(new CustomEvent('optica:volume-shutter', { detail: { key: '"
                + direction + "' } }));";
            getBridge().getWebView().post(() -> getBridge().getWebView().evaluateJavascript(js, null));
            return true; // Evita que Android suba o baje el volumen
        }

        return super.onKeyDown(keyCode, event);
    }
}
