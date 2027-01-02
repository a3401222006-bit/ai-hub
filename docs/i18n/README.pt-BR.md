# GluB

<sub>Antes se chamava AI Hub (AI 总管).</sub>

[简体中文](../../README.md) · [English](README.en.md) · [繁體中文](README.zh-TW.md) · [日本語](README.ja.md) · [한국어](README.ko.md) · [Español](README.es.md) · [Français](README.fr.md) · [Deutsch](README.de.md) · **Português** · [Русский](README.ru.md)

O GluB reúne as IAs que você usa em uma única janela. Claude, GPT e Gemini já vêm integrados, e você pode adicionar Grok, Qwen, Kimi, DeepSeek, GitHub Copilot e outras. Compare respostas para uma mesma pergunta, troque para outra IA quando a cota acabar e desfaça edições que deram errado. Ele usa as ferramentas de linha de comando (Claude Code, Codex, Antigravity, entre outras) e as contas que você já tem, roda no seu computador e não tem servidor próprio.

**[Site](https://a3401222006-bit.github.io/ai-hub/en/)** · **[Download](https://github.com/a3401222006-bit/ai-hub/releases/latest)** · **[Guia](../GUIDE.en.md)**

![Uma pergunta enviada para três IAs, com as respostas lado a lado](compare.pt-BR.jpg)

<sub>As sessões e respostas mostradas são de demonstração.</sub>

## Gotas na área de trabalho

![Gotas na área de trabalho: esperando você, se ajudando, sem cota](../drops.png)

Cada IA tem uma gota que flutua na área de trabalho. O nível da água é a cota que resta. Bolhas significam que ela está trabalhando; uma bolinha âmbar, que está esperando você; gotas unidas estão se ajudando; uma gota seca ficou sem cota. Você pode arrastar, arremessar e fazer as gotas colidirem. Clique em uma para ver o que ela está fazendo ou enviar uma mensagem. Dentro pode haver um peixe ou um rosto; as IAs que você adicionar podem desenhar os próprios.

Por enquanto só no Windows e desativadas por padrão: ative em Configurações ou no menu da bandeja. Dá para brincar com elas antes no [site](https://a3401222006-bit.github.io/ai-hub/en/) (em inglês).

## O que você pode fazer

- **Veja tudo em um só lugar**: as sessões de todas as IAs ficam na barra lateral esquerda. Pesquise, fixe e continue cada uma; navegar por elas não altera os arquivos originais das sessões.
- **Use as IAs que você prefere**: Claude, GPT e Gemini funcionam assim que as ferramentas delas estiverem instaladas. Adicione Grok, Qwen Code, Kimi Code, DeepSeek, GitHub Copilot, OpenCode ou CodeBuddy em Configurações. Para alguma que não esteja na lista, entregue o [ADDING-AI.md](../../ADDING-AI.md) para a sua IA e deixe que ela faça o trabalho.
- **Compare respostas**: envie uma pergunta para duas ou três IAs, leia as respostas lado a lado e continue com uma delas.
- **Continue quando a cota acabar**: deixe outra IA assumir por enquanto, e o GluB volta para a anterior quando a cota for renovada. Ou passe o trabalho adiante de vez, com um resumo.
- **Chat em grupo e delegação**: coloque várias IAs na mesma sessão e use @ para chamar uma delas. Elas também podem delegar trabalho entre si e revisá-lo.
- **Elas perguntam antes**: as IAs precisam da sua aprovação antes de editar arquivos ou executar comandos. Você também pode escolher Somente leitura ou Acesso total. Para tarefas maiores, comece com um plano ou defina um objetivo e deixe a IA trabalhar até concluí-lo.
- **Veja e desfaça**: veja qual arquivo mudou e qual teste rodou. Desfaça um turno inteiro ou aceite e rejeite pequenos trechos (precisa de Git).
- **Painel lateral**: arquivos, alterações, páginas da web e um terminal. No Windows, as IAs também podem ler e clicar em páginas da web para você, perguntando antes de clicar, e você pode recortar uma parte da página e perguntar sobre ela.
- **Continue pelo celular**: conecte seu celular e seu computador com o Tailscale e depois leia sessões, envie mensagens e aprove ações no navegador do celular. Cada dispositivo tem suas próprias permissões.
- **Painel de status**: quem está ocupado, quem está esperando por você e quanto resta de cota.

Tarefas agendadas, papéis, estatísticas de uso e como rodar IAs em outro Mac ou máquina Linux estão no [guia](../GUIDE.en.md).

![Painel de status](board.pt-BR.jpg)

## Instalação

Primeiro, instale e faça login em pelo menos uma ferramenta de linha de comando ([como fazer](../GUIDE.en.md#the-three-command-line-tools)).

| Sistema | Como |
| --- | --- |
| Windows 11 (64 bits) | [Baixe](https://github.com/a3401222006-bit/ai-hub/releases/latest) o `win-x64.zip`, extraia a pasta inteira em um lugar permanente e clique duas vezes em `GluB.exe` |
| Linux (x64 / ARM64) | [Baixe](https://github.com/a3401222006-bit/ai-hub/releases/latest) o `tar.gz`, execute `tar -xzf ai-hub-*.tar.gz -C ~` e depois `~/ai-hub/ai-hub install` |
| Mac | Ainda não há instalador. [Compile você mesmo](../GUIDE.en.md#mac) em um ou dois minutos |

Não há certificado pago de assinatura de código, então o Windows exibe “O Windows protegeu o computador”. Se você baixou o arquivo daqui, clique em “Mais informações” → “Executar assim mesmo”. Se preferir não fazer isso, [compile a partir do código-fonte](../GUIDE.en.md#run-from-source).

## O que saber antes

- Por padrão, as IAs perguntam antes de editar arquivos ou executar comandos. Com Acesso total, elas têm as mesmas permissões da sua própria conta. **No chat em grupo, todas as IAs seguem as permissões que você escolher, inclusive quando uma passa a vez para outra.**
- Chats em grupo, comparações e repasses enviam o mesmo conteúdo para cada IA participante, e cada uma usa a própria cota.
- Este é um projeto pessoal, sem vínculo com a Anthropic, a OpenAI, o Google ou qualquer outro provedor de IA.

Mais detalhes no [guia](../GUIDE.en.md#what-you-should-know).

## Desenvolvimento

Node.js 24 ou mais recente, sem outras dependências:

```
node --no-warnings server/main.mjs   # open http://127.0.0.1:4777
npm test
```

As notas de design estão em [SPEC.md](../../SPEC.md) e [UI-PLAN.md](../../UI-PLAN.md) (em chinês). Para compilar e empacotar, veja o [guia](../GUIDE.en.md#run-from-source). O site fica em `site/`; para visualizar, use `node site/build.mjs --serve`.

Licença MIT. `launcher/webview2` é o componente WebView2 da Microsoft, sob licença própria; `web/katex` é o [KaTeX](https://katex.org) (MIT).
