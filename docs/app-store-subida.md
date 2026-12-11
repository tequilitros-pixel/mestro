# Subir la app a la App Store — guía paso a paso

App: **DESTILADORA DEL NORTE** · Identificador: `com.destiladoradelnorte` · Versión: 1.0

Todo lo del proyecto ya está configurado (nombre, identificador, versión, icono y firma automática con tu equipo). Solo sigue los pasos en tu Mac.

## Antes de empezar

- Necesitas tu Mac con **Xcode actualizado** (ábrelo una vez y acepta si pide instalar componentes).
- En Xcode, entra a **Xcode > Settings > Accounts** y confirma que esté tu cuenta de Apple Developer iniciada.
- Ten internet conectado todo el proceso.

## Pasos

1. **Trae el código más reciente.** Abre la carpeta del proyecto `mestro` (si acabas de bajar los cambios, verifica que sea la versión actualizada).

2. **Abre la Terminal** dentro de la carpeta `mestro` y corre estos dos comandos, uno por uno:
   ```
   npm install
   npx cap sync ios
   ```
   Debe terminar con un mensaje de "Sync finished". Esto deja el proyecto de iOS al día.

3. **Abre el proyecto en Xcode:** entra a la carpeta `ios/App` y abre el archivo **`App.xcodeproj`**. La primera vez, espera a que Xcode termine de descargar los paquetes (arriba verás una barra de progreso; puede tardar unos minutos).

4. **Revisa la firma:** en la barra lateral izquierda toca el proyecto **App** (el icono azul de arriba), luego la pestaña **Signing & Capabilities**. Debe decir:
   - ✅ *Automatically manage signing* activado
   - **Team:** tu equipo de desarrollador
   - **Bundle Identifier:** `com.destiladoradelnorte`

   Si el equipo aparece vacío, elige tu cuenta en el menú de Team.

5. **Elige el destino correcto:** en la barra superior de Xcode, donde se elige el dispositivo, selecciona **Any iOS Device (arm64)**. No elijas un simulador, porque con simulador no se puede archivar.

6. **Archiva la app:** en el menú superior ve a **Product > Archive**. Espera a que termine (puede tardar varios minutos). Al final se abre sola la ventana **Organizer** con tu archivo nuevo.

7. **Sube la app:** en el Organizer, con tu archivo seleccionado, pulsa **Distribute App** → **App Store Connect** → **Upload**, y acepta las opciones que vienen por defecto hasta que diga que la subida terminó.

8. **Espera el procesamiento:** Apple tarda normalmente de 15 a 45 minutos en procesar la compilación. Te llega un correo cuando esté lista y aparecerá en [App Store Connect](https://appstoreconnect.apple.com) dentro de tu app, en la versión 1.0, sección **Build**: ahí la seleccionas con el botón **+**.

9. **Completa la ficha y envía a revisión** en App Store Connect: descripción, capturas de pantalla, clasificación de edad **17+** (la app es de una destiladora / bebidas alcohólicas) y la cuenta de demostración para el revisor. Al final pulsa **Enviar para revisión**.

## Si algo sale mal

- **"Signing for 'App' requires a development team"** → Es el paso 4: falta elegir tu equipo en *Team*.
- **Xcode pide iniciar sesión o dice que la cuenta no es de desarrollador** → En **Xcode > Settings > Accounts** vuelve a iniciar sesión con tu cuenta de Apple Developer.
- **Error al descargar paquetes (Swift Packages)** → Con internet conectado, ve a **File > Packages > Resolve Package Versions** y vuelve a intentar el Archive.
- **La opción Archive aparece en gris** → El destino no es el correcto: cámbialo a **Any iOS Device (arm64)** (paso 5).
- **Apple rechaza la subida porque "el build ya existe"** → Hay que subir el número de compilación: avisa para que se incremente en el proyecto (hoy es el 1) y repite desde el paso 2.
- **La subida termina pero el build no aparece en App Store Connect** → Espera unos minutos más; si Apple detectó un problema, te llega un correo explicándolo. Reenvía ese correo o una foto del error para revisarlo.
