package com.opticadual.camera;

import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Intent;
import android.graphics.Color;
import android.media.MediaScannerConnection;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.provider.MediaStore;
import android.util.Base64;
import android.view.KeyEvent;
import android.view.View;
import android.view.Window;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.PermissionRequest;
import android.webkit.WebChromeClient;
import android.webkit.WebSettings;
import android.webkit.WebView;
import androidx.core.content.FileProvider;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import com.getcapacitor.BridgeActivity;
import java.io.File;
import java.io.FileOutputStream;
import java.io.OutputStream;
import org.json.JSONObject;

/**
 * MainActivity nativo para el APK de Óptica Dual.
 * 1. Marca el User-Agent con OpticaDualAPK/1.0.0 para ocultar avisos web de instalación.
 * 2. Ajusta márgenes automáticos para barras de estado, notch y barra de navegación Android.
 * 3. Puente nativo OpticaNative.savePhoto() para guardar JPEGs directo en la Galería (Pictures/Optica Dual).
 * 4. Intercepta teclas físicas de Volumen Arriba / Abajo / Cámara para disparar sin mover el volumen.
 */
public class MainActivity extends BridgeActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        Window window = getWindow();
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        window.setStatusBarColor(Color.parseColor("#0A0A0C"));
        window.setNavigationBarColor(Color.parseColor("#0A0A0C"));
        WindowInsetsControllerCompat insetsController =
            new WindowInsetsControllerCompat(window, window.getDecorView());
        insetsController.setAppearanceLightStatusBars(false);
        insetsController.setAppearanceLightNavigationBars(false);

        // Apply real system-bar & display-cutout insets so header/buttons are never covered
        View rootView = findViewById(android.R.id.content);
        if (rootView != null) {
            rootView.setBackgroundColor(Color.parseColor("#0A0A0C"));
            ViewCompat.setOnApplyWindowInsetsListener(rootView, (v, windowInsets) -> {
                Insets bars = windowInsets.getInsets(
                    WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout()
                );
                v.setPadding(bars.left, bars.top, bars.right, bars.bottom);
                return WindowInsetsCompat.CONSUMED;
            });
        }

        if (getBridge() != null && getBridge().getWebView() != null) {
            WebView webView = getBridge().getWebView();
            webView.setBackgroundColor(Color.parseColor("#0A0A0C"));
            WebSettings settings = webView.getSettings();
            settings.setMediaPlaybackRequiresUserGesture(false);
            settings.setDomStorageEnabled(true);
            settings.setDatabaseEnabled(true);
            settings.setAllowFileAccess(true);
            settings.setUseWideViewPort(true);
            settings.setLoadWithOverviewMode(true);
            settings.setTextZoom(100);

            String ua = settings.getUserAgentString();
            if (ua != null && !ua.contains("OpticaDualAPK")) {
                settings.setUserAgentString(ua + " OpticaDualAPK/1.0.0");
            }

            webView.addJavascriptInterface(new OpticaNativeBridge(), "OpticaNative");

            webView.setWebChromeClient(new WebChromeClient() {
                @Override
                public void onPermissionRequest(final PermissionRequest request) {
                    runOnUiThread(() -> request.grant(request.getResources()));
                }
            });

            // Fallback download listener in case any blob/data URL hits the WebView directly
            webView.setDownloadListener((url, userAgent, contentDisposition, mimetype, contentLength) -> {
                if (url != null && url.startsWith("data:image/")) {
                    String name = "optica-dual-" + System.currentTimeMillis() + ".jpg";
                    saveImageBytesToGallery(decodeBase64Payload(url), name);
                }
            });
        }
    }

    private byte[] decodeBase64Payload(String base64OrDataUrl) {
        String clean = base64OrDataUrl;
        int commaIdx = clean.indexOf(',');
        if (commaIdx >= 0) {
            clean = clean.substring(commaIdx + 1);
        }
        return Base64.decode(clean, Base64.DEFAULT);
    }

    private String sanitizeFilename(String raw) {
        String safe = (raw == null || raw.trim().isEmpty())
            ? "optica-dual-" + System.currentTimeMillis() + ".jpg"
            : raw.replaceAll("[^a-zA-Z0-9._-]", "_");
        if (!safe.toLowerCase().endsWith(".jpg") && !safe.toLowerCase().endsWith(".jpeg")) {
            safe = safe + ".jpg";
        }
        return safe;
    }

    private JSONObject saveImageBytesToGallery(byte[] bytes, String filenameRaw) {
        JSONObject result = new JSONObject();
        String filename = sanitizeFilename(filenameRaw);
        try {
            if (bytes == null || bytes.length == 0) {
                result.put("ok", false);
                result.put("error", "La imagen está vacía.");
                return result;
            }

            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                ContentResolver resolver = getContentResolver();
                ContentValues values = new ContentValues();
                values.put(MediaStore.MediaColumns.DISPLAY_NAME, filename);
                values.put(MediaStore.MediaColumns.MIME_TYPE, "image/jpeg");
                values.put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_PICTURES + "/Optica Dual");
                values.put(MediaStore.MediaColumns.IS_PENDING, 1);

                Uri uri = resolver.insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, values);
                if (uri == null) {
                    result.put("ok", false);
                    result.put("error", "No se pudo crear el archivo en la Galería.");
                    return result;
                }

                try (OutputStream out = resolver.openOutputStream(uri)) {
                    if (out == null) {
                        throw new IllegalStateException("No se pudo abrir el archivo de salida.");
                    }
                    out.write(bytes);
                    out.flush();
                }

                values.clear();
                values.put(MediaStore.MediaColumns.IS_PENDING, 0);
                resolver.update(uri, values, null, null);

                result.put("ok", true);
                result.put("location", "Pictures/Optica Dual");
                result.put("uri", uri.toString());
                return result;
            } else {
                File dir = new File(
                    Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_PICTURES),
                    "Optica Dual"
                );
                if (!dir.exists() && !dir.mkdirs()) {
                    result.put("ok", false);
                    result.put("error", "No se pudo crear la carpeta Pictures/Optica Dual.");
                    return result;
                }
                File file = new File(dir, filename);
                try (FileOutputStream out = new FileOutputStream(file)) {
                    out.write(bytes);
                    out.flush();
                }
                MediaScannerConnection.scanFile(
                    this,
                    new String[]{file.getAbsolutePath()},
                    new String[]{"image/jpeg"},
                    null
                );
                result.put("ok", true);
                result.put("location", "Pictures/Optica Dual");
                result.put("path", file.getAbsolutePath());
                return result;
            }
        } catch (Exception e) {
            try {
                result.put("ok", false);
                result.put("error", e.getMessage() != null ? e.getMessage() : "Error al guardar la foto.");
            } catch (Exception ignored) {}
            return result;
        }
    }

    private class OpticaNativeBridge {
        @JavascriptInterface
        public String savePhoto(String base64OrDataUrl, String filename) {
            try {
                byte[] bytes = decodeBase64Payload(base64OrDataUrl);
                return saveImageBytesToGallery(bytes, filename).toString();
            } catch (Exception e) {
                return "{\"ok\":false,\"error\":\"Error al decodificar la imagen.\"}";
            }
        }

        @JavascriptInterface
        public String sharePhoto(String base64OrDataUrl, String filename) {
            try {
                byte[] bytes = decodeBase64Payload(base64OrDataUrl);
                String safeName = sanitizeFilename(filename);
                File cacheDir = new File(getCacheDir(), "shared_photos");
                if (!cacheDir.exists()) {
                    cacheDir.mkdirs();
                }
                File outFile = new File(cacheDir, safeName);
                try (FileOutputStream out = new FileOutputStream(outFile)) {
                    out.write(bytes);
                    out.flush();
                }
                Uri contentUri = FileProvider.getUriForFile(
                    MainActivity.this,
                    getPackageName() + ".fileprovider",
                    outFile
                );
                runOnUiThread(() -> {
                    Intent shareIntent = new Intent(Intent.ACTION_SEND);
                    shareIntent.setType("image/jpeg");
                    shareIntent.putExtra(Intent.EXTRA_STREAM, contentUri);
                    shareIntent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                    startActivity(Intent.createChooser(shareIntent, "Compartir foto"));
                });
                return "{\"ok\":true}";
            } catch (Exception e) {
                return "{\"ok\":false,\"error\":\"No se pudo compartir la foto.\"}";
            }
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
            return true;
        }

        return super.onKeyDown(keyCode, event);
    }
}
