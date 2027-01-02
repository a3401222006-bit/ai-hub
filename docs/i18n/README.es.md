# GluB

<sub>Antes se llamaba AI Hub (AI 总管).</sub>

[简体中文](../../README.md) · [English](README.en.md) · [繁體中文](README.zh-TW.md) · [日本語](README.ja.md) · [한국어](README.ko.md) · **Español** · [Français](README.fr.md) · [Deutsch](README.de.md) · [Português](README.pt-BR.md) · [Русский](README.ru.md)

GluB reúne en una sola ventana las IAs que usas. Claude, GPT y Gemini vienen integradas, y puedes añadir Grok, Qwen, Kimi, DeepSeek, GitHub Copilot y otras. Compara respuestas a una misma pregunta, cambia a otra IA cuando se agote una cuota y deshaz los cambios que salieron mal. Usa las herramientas de línea de comandos (Claude Code, Codex, Antigravity, etc.) y las cuentas que ya tienes, se ejecuta en tu equipo y no tiene servidor propio.

**[Sitio web](https://a3401222006-bit.github.io/ai-hub/en/)** · **[Descargar](https://github.com/a3401222006-bit/ai-hub/releases/latest)** · **[Guía](../GUIDE.en.md)**

![Una pregunta enviada a tres IAs, con las respuestas una junto a la otra](compare.es.jpg)

<sub>Las sesiones y respuestas que se muestran son de demostración.</sub>

## Gotas de escritorio

![Gotas de escritorio: esperándote, ayudándose, sin cuota](../drops.png)

Cada IA tiene una gota que flota en el escritorio. El nivel del agua es la cuota que queda. Si hay burbujas, está trabajando; si tiene una bolita ámbar encima, te está esperando; si se unen, se están ayudando; si está seca, se quedó sin cuota. Puedes arrastrarlas, lanzarlas y hacerlas chocar. Haz clic en una para ver qué hace o enviarle un mensaje. Dentro puede haber un pez o una cara; las IAs que añadas pueden dibujar los suyos.

Por ahora solo en Windows y desactivadas por defecto: actívalas en Ajustes o en el menú de la bandeja. Puedes probarlas antes en la [web](https://a3401222006-bit.github.io/ai-hub/en/) (en inglés).

## Qué puedes hacer

- **Verlo todo en un solo lugar**: las sesiones de todas las IAs están en la barra lateral izquierda. Búscalas, fíjalas y continúalas; explorarlas no modifica los archivos de sesión originales.
- **Usar las IAs que prefieras**: Claude, GPT y Gemini funcionan en cuanto sus herramientas están instaladas. Añade Grok, Qwen Code, Kimi Code, DeepSeek, GitHub Copilot, OpenCode o CodeBuddy en Ajustes. Si alguna no está en la lista, dale [ADDING-AI.md](../../ADDING-AI.md) a tu IA y deja que haga el trabajo.
- **Comparar respuestas**: envía una pregunta a dos o tres IAs, lee las respuestas una junto a la otra y sigue con una de ellas.
- **Seguir cuando se agote una cuota**: deja que otra IA la sustituya y GluB volverá a la anterior cuando se restablezca la cuota. O traspasa el trabajo de forma definitiva con un resumen.
- **Chat grupal y delegación**: pon varias IAs en una misma sesión y usa @ para llamar a una. También pueden delegarse trabajo entre ellas y revisarlo.
- **Preguntan primero**: las IAs necesitan tu aprobación antes de editar archivos o ejecutar comandos. También puedes elegir Solo lectura o Acceso total. Para tareas más grandes, empieza con un plan o fija un objetivo y deja que la IA trabaje hasta completarlo.
- **Verlo y deshacerlo**: consulta qué archivo cambió y qué prueba se ejecutó. Deshaz un turno completo, o acepta y rechaza secciones pequeñas (requiere Git).
- **Panel lateral**: archivos, cambios, páginas web y un terminal. En Windows, las IAs también pueden leer páginas web y hacer clic en ellas por ti, preguntando antes de hacerlo, y puedes recortar parte de una página y preguntar sobre ella.
- **Seguir desde el teléfono**: conecta tu teléfono y tu equipo con Tailscale y luego consulta sesiones, envía mensajes y aprueba acciones en el navegador del teléfono. Cada dispositivo tiene sus propios permisos.
- **Panel de estado**: quién está ocupado, quién te está esperando y cuánta cuota queda.

Las tareas programadas, los roles, las estadísticas de uso y cómo ejecutar IAs en otro equipo Mac o Linux se explican en la [guía](../GUIDE.en.md).

![Panel de estado](board.es.jpg)

## Instalación

Primero instala e inicia sesión en al menos una herramienta de línea de comandos ([cómo](../GUIDE.en.md#the-three-command-line-tools)).

| Sistema | Cómo |
| --- | --- |
| Windows 11 (64 bits) | [Descarga](https://github.com/a3401222006-bit/ai-hub/releases/latest) `win-x64.zip`, extrae toda la carpeta en un sitio permanente y haz doble clic en `GluB.exe` |
| Linux (x64 / ARM64) | [Descarga](https://github.com/a3401222006-bit/ai-hub/releases/latest) el `tar.gz`, ejecuta `tar -xzf ai-hub-*.tar.gz -C ~` y luego `~/ai-hub/ai-hub install` |
| Mac | Todavía no hay instalador. [Compílalo tú mismo](../GUIDE.en.md#mac) en uno o dos minutos |

No hay un certificado de firma de código de pago, así que Windows muestra “Windows protegió su PC”. Si lo descargaste desde aquí, haz clic en “Más información” → “Ejecutar de todas formas”. Si prefieres no hacerlo, [compílalo desde el código fuente](../GUIDE.en.md#run-from-source).

## Ten esto en cuenta primero

- Por defecto, las IAs preguntan antes de editar archivos o ejecutar comandos. Con Acceso total, tienen los mismos permisos que tu propia cuenta. **En un chat grupal, todas las IA respetan los permisos que elijas, incluso cuando se pasan el turno.**
- Los chats grupales, las comparaciones y los traspasos envían el mismo contenido a cada IA participante, y cada una usa su propia cuota.
- Este es un proyecto personal, sin afiliación con Anthropic, OpenAI, Google ni ningún otro proveedor de IA.

Más en la [guía](../GUIDE.en.md#what-you-should-know).

## Desarrollo

Node.js 24 o superior, sin otras dependencias:

```
node --no-warnings server/main.mjs   # open http://127.0.0.1:4777
npm test
```

Las notas de diseño están en [SPEC.md](../../SPEC.md) y [UI-PLAN.md](../../UI-PLAN.md) (en chino). Para compilar y empaquetar, consulta la [guía](../GUIDE.en.md#run-from-source). El sitio web está en `site/`; previsualízalo con `node site/build.mjs --serve`.

Licencia MIT. `launcher/webview2` es el componente WebView2 de Microsoft, bajo su propia licencia; `web/katex` es [KaTeX](https://katex.org) (MIT).
