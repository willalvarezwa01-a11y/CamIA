# Cómo generar el APK real de **Óptica Dual**

Este entorno web no puede compilar un archivo `.apk` binario firmado directamente en el navegador, pero el proyecto ya quedó listo para convertirlo en **APK de Android** con soporte real de **botones de volumen** (sin que aparezca la barra de volumen del sistema) y **control remoto en vivo**.

## Opción 1 (Recomendada): APK nativo con botones de volumen físicos (Capacitor)

En tu computadora (con Node.js y Android Studio instalados), descarga o clona este proyecto y ejecuta:

```bash
npm install
npm run build
npm install @capacitor/core @capacitor/cli @capacitor/android
npx cap add android
```

1. **Copia el puente de teclas de volumen:**
   Reemplaza el archivo `android/app/src/main/java/com/opticadual/camera/MainActivity.kt` por el archivo incluido en:
   `android-apk/MainActivity.kt`

2. **Agrega los permisos de cámara:**
   Pega las líneas de `android-apk/AndroidManifest.permissions.xml` dentro de `<manifest>` en `android/app/src/main/AndroidManifest.xml`.

3. **Sincroniza y compila el APK:**
   ```bash
   npx cap sync android
   npx cap open android
   ```
   En Android Studio pulsa **Build → Build Bundle(s) / APK(s) → Build APK(s)**.
   El archivo final aparecerá en:
   `android/app/build/outputs/apk/debug/app-debug.apk`

> **Nota:** `capacitor.config.json` ya apunta a la URL HTTPS publicada de Óptica Dual para que el **control remoto por WebSocket**, el **emparejamiento por QR** y **Gemini IA** funcionen al instante dentro del APK.

## Opción 2 (Rápida sin Android Studio): PWABuilder / TWA

1. Publica tu app desde AI Studio.
2. Abre [https://www.pwabuilder.com](https://www.pwabuilder.com) y pega la URL publicada:
   `https://ais-pre-naxrhomtk6zpgo3abt6nkm-800205625901.us-west2.run.app`
3. Selecciona **Package for Stores → Android** y descarga el `.apk` listo para instalar.

*(En modo PWABuilder/navegador también funcionan controles remotos Bluetooth tipo AB Shutter3 que envían señales de volumen o cámara, aunque en algunos teléfonos Android el sistema intercepta los botones físicos si no usas la Opción 1 con Capacitor.)*
