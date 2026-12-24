package com.opticadual.camera

import android.os.Bundle
import android.view.KeyEvent
import android.webkit.PermissionRequest
import android.webkit.WebChromeClient
import com.getcapacitor.BridgeActivity

/**
 * MainActivity nativo para el APK de Óptica Dual.
 * 1. Intercepta físicamente los botones de Volumen Arriba / Volumen Abajo / Cámara
 *    antes de que Android mueva la barra de volumen del sistema, y dispara
 *    el evento 'optica:volume-shutter' directamente en la app web.
 * 2. Concede el permiso de cámara dentro del WebView cuando el usuario ya lo aceptó en Android.
 */
class MainActivity : BridgeActivity() {

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        // Mantener la pantalla encendida mientras usas la cámara
        window.addFlags(android.view.WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)

        // Identificar que la app corre dentro del APK nativo (oculta avisos web de instalación)
        bridge?.webView?.settings?.let { ws ->
            if (!ws.userAgentString.contains("OpticaDualAPK")) {
                ws.userAgentString = ws.userAgentString + " OpticaDualAPK/1.0.0"
            }
        }

        bridge?.webView?.webChromeClient = object : WebChromeClient() {
            override fun onPermissionRequest(request: PermissionRequest) {
                runOnUiThread {
                    request.grant(request.resources)
                }
            }
        }
    }

    override fun onKeyDown(keyCode: Int, event: KeyEvent?): Boolean {
        if (event?.repeatCount ?: 0 > 0) {
            return if (keyCode == KeyEvent.KEYCODE_VOLUME_UP ||
                keyCode == KeyEvent.KEYCODE_VOLUME_DOWN ||
                keyCode == KeyEvent.KEYCODE_CAMERA
            ) true else super.onKeyDown(keyCode, event)
        }

        val direction = when (keyCode) {
            KeyEvent.KEYCODE_VOLUME_UP -> "up"
            KeyEvent.KEYCODE_VOLUME_DOWN -> "down"
            KeyEvent.KEYCODE_CAMERA -> "camera"
            else -> null
        }

        if (direction != null) {
            val js = "window.dispatchEvent(new CustomEvent('optica:volume-shutter', { detail: { key: '$direction' } }));"
            bridge?.webView?.post {
                bridge?.webView?.evaluateJavascript(js, null)
            }
            return true // Evita que Android suba o baje el volumen
        }

        return super.onKeyDown(keyCode, event)
    }
}
