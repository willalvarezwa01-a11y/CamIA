# Cómo generar y actualizar el APK de **Óptica Dual** desde GitHub

El workflow `.github/workflows/build-apk.yml` ahora genera un **`app-release.apk` firmado**, con el **ícono real de Óptica Dual** y con la app **empaquetada localmente dentro del APK** (abre al instante y funciona sin internet, sin error `ERR_HTTP_RESPONSE_CODE_FAILURE`).

## 1. Qué incluye automáticamente cada APK

- **App 100% empaquetada (`dist/`)**: cámara, HDR Pro, Retrato, Nocturno apilado, Ultra HD 2×, galería IndexedDB y teclas físicas de volumen funcionan **offline** sin depender de ligas `ais-pre-...`.
- **Íconos reales en todas las densidades Android** (`mdpi` a `xxxhdpi`): lente blanco/ámbar sobre fondo `#0A0A0C` (incluye ícono circular y adaptativo).
- **Firma Release v1 + v2 + v3** verificada con `apksigner verify`.
- **Versión sincronizada** automáticamente con `package.json`.

## 2. Cómo conservar la misma firma al actualizar sin desinstalar

Si no configuras Secrets, GitHub Actions firma cada APK con un certificado release nuevo (Android te pedirá desinstalar la versión anterior antes de instalar la nueva). Para poder actualizar **encima** de la misma app, crea un keystore una sola vez y guarda estos 4 Secrets en **GitHub → Settings → Secrets and variables → Actions**:

- `KEYSTORE_BASE64`: tu archivo `.jks` convertido con `base64 -w0 mi-llave.jks`
- `KEYSTORE_PASSWORD`: contraseña del keystore
- `KEY_ALIAS`: alias de tu llave
- `KEY_PASSWORD`: contraseña de la llave

## 3. Control Remoto entre dos teléfonos (sin servidor)

El APK incluye **conexión directa P2P por WebRTC** automática:
1. En un teléfono abre **Vincular → Este teléfono es Cámara → Activar modo Cámara y generar código** (te dará un código de 6 dígitos al instante sin pedirte URL de servidor).
2. En el segundo teléfono (otro APK o navegador web) abre **Remoto** e ingresa ese código de 6 dígitos para ver la cámara en vivo y disparar.

*(Opcional: si alguna vez publicas tu propio servidor HTTPS para también usar consejos Gemini en la nube, puedes configurarlo en la opción discreta "¿Tienes servidor propio?" dentro de Remoto.)*
