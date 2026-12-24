# Cómo generar y actualizar el APK de **Óptica Dual** desde GitHub

Todo quedó automatizado con **GitHub Actions** (`.github/workflows/build-apk.yml`) para que no necesites Android Studio instalado en tu computadora.

## 1. Compilar el APK automáticamente en GitHub (sin PC potente)

1. Conecta y sube este proyecto a tu repositorio de **GitHub** (puedes usar el botón de GitHub aquí en el chat).
2. En tu repo de GitHub ve a **Actions → Compilar APK Android (Óptica Dual)**.
3. En cada `push` a `main` (o pulsando **Run workflow**) GitHub compilará el APK automáticamente con:
   - `android-apk/MainActivity.java` (botones físicos de **Subir/Bajar volumen** sin mover el volumen del sistema + detección nativa `OpticaDualAPK` para ocultar cualquier botón web de "Instalar App").
   - Permisos de cámara, linterna, vibración e internet (`android-apk/AndroidManifest.permissions.xml`).
   - `capacitor.config.json` conectado por HTTPS a la app en vivo (para que **WebSockets del botón remoto**, **QR** y **Gemini IA** funcionen desde el primer instante).
4. Al terminar el workflow (~3 minutos), baja **`optica-dual-apk`** al final de la ejecución y descompíme/instala `app-debug.apk` en tu Android.

## 2. Cómo lanzar actualizaciones dentro de la app

1. Configura la variable opcional `GITHUB_REPO="tu-usuario/tu-repo"` en los Secrets/Variables del servidor para que `/api/app/version` consulte automáticamente tu última release.
2. Cuando hagas mejoras:
   - Sube el campo `"version"` en `package.json` (por ejemplo de `"1.0.0"` a `"1.0.1"`).
   - Crea un tag en GitHub (`git tag v1.0.1 && git push --tags`).
3. GitHub Actions compilará el nuevo `.apk` y lo publicará automáticamente en **Releases**.
4. Dentro de la app (tanto en **APK** como en **Web**), el botón **Buscar actualizaciones** (y la barra superior automática cuando hay una nueva versión) ofrecerá **Actualizar a v1.0.1** al instante.

*(Si además quieres ver cómo luce el modo APK desde el navegador sin ocultar nada en tu PC, abre la URL agregando `?native=1`.)*
