# AI Hub (AI 总管)

[简体中文](../../README.md) · [English](README.en.md) · [繁體中文](README.zh-TW.md) · [日本語](README.ja.md) · [한국어](README.ko.md) · [Español](README.es.md) · [Français](README.fr.md) · [Deutsch](README.de.md) · **Português** · [Русский](README.ru.md)

O AI Hub reúne as ferramentas de linha de comando Claude Code, Codex (GPT) e Antigravity (Gemini) em uma única janela. Compare três respostas para uma mesma pergunta, troque para outra IA quando a cota acabar e desfaça edições que deram errado. Ele usa as ferramentas e contas que você já tem, roda no seu computador e não tem servidor próprio.

**[Site](https://a3401222006-bit.github.io/ai-hub/en/)** · **[Download](https://github.com/a3401222006-bit/ai-hub/releases/latest)** · **[Guia](../GUIDE.en.md)**

![Uma pergunta enviada para três IAs, com as respostas lado a lado](compare.pt-BR.jpg)

<sub>As sessões e respostas mostradas são de demonstração.</sub>

## O que você pode fazer

- **Veja tudo em um só lugar**: as sessões das três ficam na barra lateral esquerda. Pesquise, fixe e continue cada uma; navegar por elas não altera os arquivos originais das sessões.
- **Compare respostas**: envie uma pergunta para duas ou três IAs, leia as respostas lado a lado e continue com uma delas.
- **Passe o trabalho adiante**: quando uma cota acabar, passe um resumo para outra IA.
- **Chat em grupo e delegação**: coloque várias IAs na mesma sessão e use @ para chamar uma delas. Elas também podem delegar trabalho entre si e revisá-lo.
- **Veja e desfaça**: veja qual arquivo mudou e qual teste rodou. Desfaça um turno inteiro ou aceite e rejeite pequenos trechos (precisa de Git).
- **Painel de status**: quem está ocupado, quem está esperando por você e quanto resta de cota.
- **Além dessas três**: adicione Grok, Qwen, Kimi, DeepSeek e outras em Configurações, ou entregue o [ADDING-AI.md](../../ADDING-AI.md) para a sua IA e deixe que ela faça o trabalho.

Tarefas agendadas, o modo plano, o terminal, a gota na área de trabalho e outras máquinas estão no [guia](../GUIDE.en.md).

![Painel de status](board.pt-BR.jpg)

## Instalação

Primeiro, instale e faça login em pelo menos uma ferramenta de linha de comando ([como fazer](../GUIDE.en.md#the-three-command-line-tools)).

| Sistema | Como |
| --- | --- |
| Windows 11 (64 bits) | [Baixe](https://github.com/a3401222006-bit/ai-hub/releases/latest) o `win-x64.zip`, extraia a pasta inteira em um lugar permanente e clique duas vezes em `AI 总管.exe` |
| Linux (x64 / ARM64) | [Baixe](https://github.com/a3401222006-bit/ai-hub/releases/latest) o `tar.gz`, execute `tar -xzf ai-hub-*.tar.gz -C ~` e depois `~/ai-hub/ai-hub install` |
| Mac | Ainda não há instalador. [Compile você mesmo](../GUIDE.en.md#mac) em um ou dois minutos |

Não há certificado pago de assinatura de código, então o Windows exibe “O Windows protegeu o computador”. Se você baixou o arquivo daqui, clique em “Mais informações” → “Executar assim mesmo”. Se preferir não fazer isso, [compile a partir do código-fonte](../GUIDE.en.md#run-from-source).

## O que saber antes

- Por padrão, as IAs perguntam antes de editar arquivos ou executar comandos. Com Acesso total, elas têm as mesmas permissões da sua própria conta. **O chat em grupo é a exceção: lá, as IAs agem sem perguntar.**
- Chats em grupo, comparações e repasses enviam o mesmo conteúdo para cada IA participante, e cada uma usa a própria cota.
- Este é um projeto pessoal, sem vínculo com a Anthropic, a OpenAI ou o Google.

Mais detalhes no [guia](../GUIDE.en.md#what-you-should-know).

## Desenvolvimento

Node.js 24 ou mais recente, sem outras dependências:

```
node --no-warnings server/main.mjs   # open http://127.0.0.1:4777
npm test
```

As notas de design estão em [SPEC.md](../../SPEC.md) e [UI-PLAN.md](../../UI-PLAN.md) (em chinês). Para compilar e empacotar, veja o [guia](../GUIDE.en.md#run-from-source). O site fica em `site/`; para visualizar, use `node site/build.mjs --serve`.

Licença MIT. `launcher/webview2` é o componente WebView2 da Microsoft, sob licença própria; `web/katex` é o [KaTeX](https://katex.org) (MIT).
