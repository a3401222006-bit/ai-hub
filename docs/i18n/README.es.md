# AI 总管 (AI Hub)

[简体中文](../../README.md) · [English](README.en.md) · [繁體中文](README.zh-TW.md) · [日本語](README.ja.md) · [한국어](README.ko.md) · **Español** · [Français](README.fr.md) · [Deutsch](README.de.md) · [Português](README.pt-BR.md) · [Русский](README.ru.md)

AI Hub reúne en una ventana las herramientas de línea de comandos de Claude Code, Codex (GPT) y Antigravity (Gemini). Puedes hablar con cada IA por separado, reunirlas en un grupo o comparar sus tres respuestas a una misma pregunta. También pueden encargarse tareas y revisar el trabajo de las demás. Puedes añadir otros proveedores, como DeepSeek. Funciona en Windows y Linux.

Usa las herramientas de línea de comandos que ya tienes instaladas y tus propias cuentas. AI Hub solo se ejecuta en tu equipo y no tiene servidor propio. La herramienta de cada proveedor le envía directamente tus mensajes y los archivos que la IA necesita consultar.

![Comparación de respuestas a una misma pregunta](compare.es.jpg)

La interfaz está disponible en 10 idiomas, sigue el idioma del sistema por defecto y puedes cambiarlo en Ajustes. Basta con instalar una herramienta. Para los chats de grupo, las comparaciones, las consultas a otra IA y las revisiones necesitas al menos dos proveedores.

## Qué puedes hacer

- **Verlo todo en un sitio**. La barra izquierda agrupa las conversaciones de los tres proveedores por fecha o proyecto. Puedes buscarlas, fijarlas, arrastrarlas a secciones que crees y retomarlas. Consultarlas o buscarlas no modifica los archivos originales. Cuando envías otro mensaje, la herramienta del proveedor lo guarda en el archivo correspondiente.
- **Usar las aplicaciones de escritorio a la vez**. Puedes seguir escribiendo aquí en una conversación abierta en la aplicación de ChatGPT. La aplicación responde. Si alternas entre AI Hub y la aplicación de Claude, AI Hub completa aquí los intercambios que faltan al comparar ambos historiales. Para que la aplicación de Claude sepa qué has hablado aquí, añade tú un hook. Consulta `server/recall.mjs` en `SPEC.md`. Las conversaciones creadas aquí también aparecen en las aplicaciones de escritorio de cada proveedor (puedes desactivarlo en Ajustes).
- **Roles (opcionales)**. En Ajustes → Roles (设置 → 角色), escribe cómo quieres que actúe la IA o parte de un ejemplo, como revisor de textos o examinador. Elige el rol al iniciar la conversación o cámbialo a la izquierda del cuadro de texto mientras hablas. Si dejas en blanco el campo de IA, responde el proveedor actual. También puedes empezar a hablar sin más.
- **Pasar el trabajo a otra IA**. Cuando agotes la cuota de un proveedor, pasa un resumen a otro para que continúe.
- **Chat de grupo**. Varios proveedores participan en una conversación. Uno responde primero y llama a otros con @. Cuando termine, puedes pedir a otro que revise la respuesta.
- **Más de tres proveedores**. Añade Grok, Qwen, Kimi, DeepSeek y otros en Ajustes → Añadir una IA (设置 → 加一家 AI). Se usan igual. Si falta alguno en la lista, envía [ADDING-AI.md](../../ADDING-AI.md) a tu IA. Seguirá las instrucciones para conectarlo. Comprueba el resultado y pulsa Permitir (允许).
- **Comparar respuestas**. Envía la misma pregunta a dos o tres proveedores, lee las respuestas una al lado de otra y elige con cuál seguir hablando.
- **Ver qué hace la IA**. Una frase sencilla te indica qué archivo modificó o qué prueba ejecutó. Con Git instalado puedes deshacer un turno entero, aceptar o rechazar archivos o fragmentos y dejar comentarios en una línea para pedir cambios. No puedes revertir otros efectos de los comandos, como borrar algo fuera de la carpeta o subir código al repositorio remoto.
- **Planificar primero o trabajar hasta terminar**. El modo de planificación escribe un plan y espera tu aprobación antes de empezar. El modo de objetivos sigue trabajando por turnos hasta alcanzar el objetivo o necesitar tu decisión. Puedes detenerlo cuando quieras.
- **Panel lateral**: A la derecha tienes una vista general y una fila de pestañas cerrables para ver archivos, código, imágenes, páginas web y diferencias, y también editarlos directamente. Las páginas web se ejecutan al abrirlas y están aisladas por defecto. En la aplicación de Windows, la barra lateral derecha incluye además una terminal que se puede separar en su propia ventana, con un botón «Abrir terminal» en la barra superior. También puedes abrir una conversación lateral para hacer una pregunta sin interrumpir el trabajo en curso.
- **Panel de estado**: Muestra quién está ocupado, quién te está esperando y qué ha fallado. El mapa inferior enseña las ramas y carpetas del proyecto y permite limpiar ramas antiguas que cumplan los requisitos.
- **A mitad de conversación**: Puedes intervenir y enviar un mensaje al instante mientras la IA trabaja; la lista de pasos y el cuadro de siguiente paso te ayudan a seguir el progreso y continuar. Escribe / para usar los comandos y habilidades de cada proveedor. Haz clic en el contexto para ver el detalle de uso y, si la conversación es demasiado larga, pulsa allí «Compactar».
- **Copia independiente**: Las nuevas sesiones pueden trabajar en una copia separada del proyecto sin tocar la carpeta original.
- **Gota de escritorio**: En la aplicación de Windows se puede activar desde los ajustes o el menú de la bandeja para ver el estado de la IA en el escritorio. Desactivada por defecto.
- **Entre IAs**. Un diagrama de flujo aparte muestra quién encargó qué a quién y con qué resultado, sin mezclarlo con tus conversaciones.
- **Cuotas y consumo**. Consulta cuánto te queda con cada proveedor, cuándo se renueva la cuota y cuánto usas cada día.
- **Tareas programadas, mural de decisiones, memoria y reglas**.
- **Ctrl + K**. Busca conversaciones, ejecuta comandos o di directamente qué quieres hacer.
- 10 combinaciones de colores y una cara que cambia de expresión para cada proveedor.

![Panel de estado](board.es.jpg)

## Instalación

### Windows

Necesitas Windows 11 de 64 bits (no se ha probado en Windows 10). El archivo comprimido incluye el entorno de ejecución. No hace falta instalar Node.js por separado.

1. Descarga `ai-hub-VERSIÓN-win-x64.zip` desde **Releases**, a la derecha de esta página. Evita Source code. **Descomprime todo el contenido** en una carpeta fija. No hagas doble clic en el ejecutable dentro del archivo comprimido.
2. Haz doble clic en `AI 总管.exe`.
3. Al abrirse por primera vez, AI Hub comprueba si están instaladas las tres herramientas. Instala las que falten con el comando de cada tarjeta. En cuanto tengas una lista, puedes empezar.

El navegador puede avisarte de que la descarga es poco habitual. Al abrir el programa, Windows puede mostrar una pantalla azul con el mensaje «Windows protegió su PC». El antivirus también puede bloquearlo. El programa está sin firmar porque no se ha comprado un certificado de firma de código, así que el sistema no lo reconoce. Comprueba que lo has descargado de aquí y pulsa «Más información» → «Ejecutar de todas formas». Si tienes dudas, no ejecutes el paquete. Compílalo tú siguiendo el último apartado. El archivo `.sha256` solo permite detectar daños en la descarga. No demuestra que el programa sea seguro.

No uses «Ejecutar como administrador». La IA tiene los mismos permisos que el programa.

### Linux

El paquete también incluye Node.js. No necesitas permisos de root ni debes ejecutarlo como root. Hay versiones para x86 y ARM de 64 bits.

```bash
tar -xzf ai-hub-*-linux-x64.tar.gz -C ~     # Extrae el contenido en ~/ai-hub y no lo muevas después
~/ai-hub/ai-hub install                     # Añade la aplicación al menú e instala el comando ai-hub en ~/.local/bin
~/ai-hub/ai-hub                             # Abre la aplicación
```

Si tienes Chrome, Chromium, Edge o Brave, AI Hub se abre en una ventana independiente. Si no, usa el navegador predeterminado. Si ves cuadrados en lugar de caracteres chinos, falta una fuente para chino. En Ubuntu / Debian, ejecuta `sudo apt install fonts-noto-cjk`. Al cerrar la ventana, el servicio sigue activo en segundo plano. Para detenerlo, ejecuta `ai-hub stop`.

- Otros comandos disponibles son `ai-hub status` para consultar el estado, `ai-hub autostart on` para activar el inicio automático y `ai-hub uninstall` para desinstalar sin borrar los datos.
- Con cada cambio se ejecutan pruebas automáticas en Ubuntu y se instala y desinstala el programa una vez. No se ha probado en otras distribuciones. Aún no se ha probado a iniciar sesión y conversar en un equipo físico con Linux. Si encuentras problemas, abre una incidencia.
- El icono de la bandeja y las notificaciones del sistema solo están disponibles en Windows.
- Las claves de API que escribes en los ajustes se guardan sin cifrar en `~/.ai-hub/keys/` y solo tu cuenta puede leerlas (en Windows se cifran).

Todavía no hay instalador para Mac y las pruebas siguen pendientes de finalizar.

### Las tres herramientas de línea de comandos

| Proveedor | Windows | Linux | Cuenta necesaria |
| --- | --- | --- | --- |
| Claude | `winget install Anthropic.ClaudeCode` | `curl -fsSL https://claude.ai/install.sh \| bash` | Suscripción de pago a Claude |
| GPT | `winget install OpenAI.Codex` | `npm install -g @openai/codex` | Cuenta de ChatGPT |
| Gemini | `winget install Google.AntigravityCLI` | Consulta la web oficial de Antigravity | Cuenta de Google |

AI Hub también detecta las instalaciones con npm. La versión de Windows no detecta las de WSL.

- La herramienta del proveedor ya debe funcionar en tu terminal. Cada proveedor tiene sus propios requisitos de región y red.
- Las herramientas no reciben las claves ni las direcciones de servidores intermediarios definidas en variables de entorno (`ANTHROPIC_…`, `CODEX_…`). Inicia sesión con tu cuenta.
- Si no hay variables de entorno de proxy y un programa escucha en el puerto local 7897 (el predeterminado de Clash Verge), AI Hub lo usa como proxy. Si no quieres que lo haga, configura `HTTPS_PROXY` manualmente.
- Si sigue apareciendo Sin instalar (还没装) tras la instalación, pulsa Volver a comprobar (重新检查). Si persiste, cierra el programa por completo y vuelve a abrirlo.

## Conectar con otro equipo

En Ajustes → Otros equipos (设置 → 别的机器), introduce `usuario@dirección` para que la IA trabaje en otro equipo con macOS o Linux mientras sigues el trabajo y conversas aquí. Usa las herramientas instaladas y las cuentas con sesión iniciada en ese equipo. Sigue trabajando aunque cierres AI Hub aquí. Una vez conectado, las conversaciones de ese equipo también aparecen en la barra izquierda y puedes cambiar entre equipos. (La función es nueva y aún se ha probado en pocos equipos.)

- Debes poder acceder al equipo con una clave SSH. En Mac, activa primero Sesión remota (远程登录) en Ajustes del Sistema → General → Compartir (系统设置 → 通用 → 共享). AI Hub no pide ni guarda contraseñas. En la primera conexión debes comprobar tú la huella digital en una terminal.
- AI Hub te pide permiso antes de instalar un servicio en segundo plano en `~/.ai-hub-remote` en ese equipo. Si falta Node 24, descarga la versión oficial de nodejs.org y verifica la suma de comprobación. No requiere permisos de administrador. El servicio remoto no abre puertos de red y solo admite conexiones por SSH.
- Instala las herramientas en el equipo remoto con `curl -fsSL https://claude.ai/install.sh | bash` para Claude y `npm install -g @openai/codex` para GPT.
- Para desinstalar, elige Detener el servicio remoto (停掉那边的后台) en los ajustes y borra `~/.ai-hub-remote` en el equipo remoto.
- Por ahora, solo puedes arrastrar archivos, dictar y recibir notificaciones del sistema en la interfaz local. No se admite Windows como equipo remoto.

## Cerrar y desinstalar

Windows:

- Al pulsar ×, el programa se minimiza en la bandeja inferior derecha (puede estar oculto bajo `^`). El trabajo en curso y las tareas programadas continúan. Para detenerlo por completo, haz clic derecho en el icono de la bandeja y selecciona Salir de todo (全部退出).
- El inicio automático está desactivado por defecto. Puedes activarlo en los ajustes o en el menú de la bandeja. Las tareas programadas no se ejecutan si el equipo está en suspensión o el programa está cerrado.
- **Actualizar**. A partir de la versión 0.3.0 se actualiza automáticamente: comprueba una vez al día, descarga la nueva versión en segundo plano y la aplica cuando pulsas «Actualizar ahora» abajo a la izquierda o la próxima vez que abras el programa; antes de cambiar hace una copia de seguridad del historial de chat y, si la nueva versión no se abre, vuelve automáticamente a la anterior. Puedes desactivarlo en Ajustes → Aplicación. Para actualizar desde 0.2.0 hace falta hacerlo manualmente una vez: selecciona Salir de todo (全部退出), borra la carpeta antigua `AI 总管` y extrae la nueva versión en el mismo lugar; las conversaciones y los ajustes no están en esa carpeta y no se perderán.
- **Desinstalar**. Desactiva primero el inicio automático en los ajustes, cierra el programa por completo y borra la carpeta que descomprimiste.

En Linux, `ai-hub stop` detiene el servicio en segundo plano y `ai-hub update` aplica una nueva versión ya descargada. Para actualizar desde 0.2.0, detenlo primero, borra la carpeta antigua `~/ai-hub` y extrae la nueva versión. Para desinstalar, ejecuta primero `ai-hub uninstall` y borra esa carpeta.

Tus datos (índices, ajustes, borradores e instantáneas previas a los cambios) están en `%USERPROFILE%\.ai-hub` en Windows y en `~/.ai-hub` en Linux. Si no quieres conservarlos, bórralos también. Los archivos de conversación de los proveedores se guardan aparte.

El historial de chat se respalda automáticamente en `backups` dentro de la carpeta de datos: una copia al día, conservando tres; también se guarda una copia antes de actualizar la base de datos.

## Lo que debes saber

- **Cambia los permisos de la IA debajo del cuadro de texto**: Solo lectura, Preguntar antes de cambiar (por defecto) y Acceso total. Con Acceso total, la IA puede editar archivos y ejecutar comandos directamente con los mismos permisos que tu cuenta, sin limitarse a la carpeta elegida. Pruébalo primero en una carpeta con Git. Las comparaciones sobre una misma tarea, las revisiones y las tareas programadas son de solo lectura por defecto. Esta configuración no se aplica a los chats grupales: en los chats grupales, la IA editará archivos y ejecutará comandos directamente sin preguntar antes.
- Cada proveedor adicional en un grupo, comparación o revisión consume su propia cuota. Las tareas programadas consumen cuota aunque nadie las supervise.
- Al crear un grupo, comparar respuestas o pasar el trabajo a otra IA, se envía el mismo contenido a las empresas implicadas. Piénsalo bien antes de usar información de tu empresa o datos sensibles.
- La interfaz solo acepta conexiones locales (`127.0.0.1:4777`). Otras páginas web no pueden acceder a ella, pero no se puede impedir el acceso de otros programas de tu equipo. Las claves con formatos habituales se ocultan en pantalla, aunque podrían pasar algunas inadvertidas. El índice local se guarda sin cifrar.
- Las tres herramientas se actualizan con frecuencia. Si el chat empieza a fallar, consulta primero Autodiagnóstico (自检) abajo a la izquierda.
- Es un proyecto personal sin relación con Anthropic, OpenAI ni Google.

## Ejecutar desde el código fuente

Necesitas Node.js 24 o posterior. No hay más dependencias.

```
node --no-warnings server/main.mjs        # Inicia solo el servicio en segundo plano y abre http://127.0.0.1:4777 en el navegador
powershell -ExecutionPolicy Bypass -File launcher/build.ps1   # Compila la aplicación gráfica con el compilador del sistema
powershell -ExecutionPolicy Bypass -File launcher/pack.ps1    # Crea el paquete en dist
bash launcher/linux/pack.sh "$(command -v node)"              # Crea el paquete en Linux
npm test
```

El servidor está en `server/` y la interfaz web en `web/` (JS puro, sin paso de compilación). La aplicación gráfica de Windows es `launcher/launcher.cs` y el script de inicio de Linux es `launcher/linux/ai-hub`. Consulta el diseño en `SPEC.md` y `UI-PLAN.md`.

`launcher/webview2` contiene el componente [WebView2](https://www.nuget.org/packages/Microsoft.Web.WebView2) de Microsoft, distribuido bajo su propia licencia. `web/katex` contiene [KaTeX](https://katex.org) (MIT) para componer fórmulas. El resto se distribuye bajo la licencia MIT.
