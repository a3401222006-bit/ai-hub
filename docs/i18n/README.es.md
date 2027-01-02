# AI Hub (AI 总管)

[简体中文](../../README.md) · [English](README.en.md) · [繁體中文](README.zh-TW.md) · [日本語](README.ja.md) · [한국어](README.ko.md) · **Español** · [Français](README.fr.md) · [Deutsch](README.de.md) · [Português](README.pt-BR.md) · [Русский](README.ru.md)

AI Hub reúne las herramientas de línea de comandos de Claude Code, Codex (GPT) y Antigravity (Gemini) en una sola ventana. Compara tres respuestas a una misma pregunta, cambia a otra IA cuando se agote una cuota y deshaz los cambios que salieron mal. Usa las herramientas y cuentas que ya tienes, se ejecuta en tu equipo y no tiene servidor propio.

**[Sitio web](https://a3401222006-bit.github.io/ai-hub/en/)** · **[Descargar](https://github.com/a3401222006-bit/ai-hub/releases/latest)** · **[Guía](../GUIDE.en.md)**

![Una pregunta enviada a tres IAs, con las respuestas una junto a la otra](compare.es.jpg)

<sub>Las sesiones y respuestas que se muestran son de demostración.</sub>

## Qué puedes hacer

- **Verlo todo en un solo lugar**: las sesiones de las tres están en la barra lateral izquierda. Búscalas, fíjalas y continúalas; explorarlas no modifica los archivos de sesión originales.
- **Comparar respuestas**: envía una pregunta a dos o tres IAs, lee las respuestas una junto a la otra y sigue con una de ellas.
- **Traspasar el trabajo**: cuando se agote una cuota, pasa un resumen a otra IA.
- **Chat grupal y delegación**: pon varias IAs en una misma sesión y usa @ para llamar a una. También pueden delegarse trabajo entre ellas y revisarlo.
- **Verlo y deshacerlo**: consulta qué archivo cambió y qué prueba se ejecutó. Deshaz un turno completo, o acepta y rechaza secciones pequeñas (requiere Git).
- **Panel de estado**: quién está ocupado, quién te está esperando y cuánta cuota queda.
- **Más que estas tres**: añade Grok, Qwen, Kimi, DeepSeek y otras en Ajustes, o dale [ADDING-AI.md](../../ADDING-AI.md) a tu IA y deja que haga el trabajo.

Las tareas programadas, el modo Plan, el terminal, la gota de escritorio y otros equipos se explican en la [guía](../GUIDE.en.md).

![Panel de estado](board.es.jpg)

## Instalación

Primero instala e inicia sesión en al menos una herramienta de línea de comandos ([cómo](../GUIDE.en.md#the-three-command-line-tools)).

| Sistema | Cómo |
| --- | --- |
| Windows 11 (64 bits) | [Descarga](https://github.com/a3401222006-bit/ai-hub/releases/latest) `win-x64.zip`, extrae toda la carpeta en un sitio permanente y haz doble clic en `AI 总管.exe` |
| Linux (x64 / ARM64) | [Descarga](https://github.com/a3401222006-bit/ai-hub/releases/latest) el `tar.gz`, ejecuta `tar -xzf ai-hub-*.tar.gz -C ~` y luego `~/ai-hub/ai-hub install` |
| Mac | Todavía no hay instalador. [Compílalo tú mismo](../GUIDE.en.md#mac) en uno o dos minutos |

No hay un certificado de firma de código de pago, así que Windows muestra “Windows protegió su PC”. Si lo descargaste desde aquí, haz clic en “Más información” → “Ejecutar de todas formas”. Si prefieres no hacerlo, [compílalo desde el código fuente](../GUIDE.en.md#run-from-source).

## Ten esto en cuenta primero

- Por defecto, las IAs preguntan antes de editar archivos o ejecutar comandos. Con Acceso total, tienen los mismos permisos que tu propia cuenta. **El chat grupal es la excepción: allí, las IAs actúan sin preguntar.**
- Los chats grupales, las comparaciones y los traspasos envían el mismo contenido a cada IA participante, y cada una usa su propia cuota.
- Este es un proyecto personal, sin afiliación con Anthropic, OpenAI ni Google.

Más en la [guía](../GUIDE.en.md#what-you-should-know).

## Desarrollo

Node.js 24 o superior, sin otras dependencias:

```
node --no-warnings server/main.mjs   # open http://127.0.0.1:4777
npm test
```

Las notas de diseño están en [SPEC.md](../../SPEC.md) y [UI-PLAN.md](../../UI-PLAN.md) (en chino). Para compilar y empaquetar, consulta la [guía](../GUIDE.en.md#run-from-source). El sitio web está en `site/`; previsualízalo con `node site/build.mjs --serve`.

Licencia MIT. `launcher/webview2` es el componente WebView2 de Microsoft, bajo su propia licencia; `web/katex` es [KaTeX](https://katex.org) (MIT).
