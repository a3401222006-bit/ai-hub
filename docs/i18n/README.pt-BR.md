# AI 总管 (AI Hub)

[简体中文](../../README.md) · [English](README.en.md) · [繁體中文](README.zh-TW.md) · [日本語](README.ja.md) · [한국어](README.ko.md) · [Español](README.es.md) · [Français](README.fr.md) · [Deutsch](README.de.md) · **Português** · [Русский](README.ru.md)

O AI Hub reúne em uma janela as ferramentas de linha de comando Claude Code, Codex (GPT) e Antigravity (Gemini). Você pode conversar com cada IA em particular, reunir as três em um grupo para discutir uma questão ou comparar as três respostas à mesma pergunta. Elas também podem passar tarefas umas às outras e revisar o trabalho das demais. Você pode incluir outros provedores, como o DeepSeek. O AI Hub funciona no Windows e no Linux.

O AI Hub usa as ferramentas de linha de comando já instaladas no seu computador e as suas próprias contas. Ele só roda localmente e não tem servidor próprio. A ferramenta de cada provedor envia suas mensagens e os arquivos que a IA precisa consultar diretamente para a empresa responsável.

![Comparação de respostas à mesma pergunta](compare.pt-BR.jpg)

A interface está disponível em 10 idiomas, segue o sistema por padrão e pode ser alterada nas Configurações. Basta instalar uma das ferramentas. Para conversar em grupo, comparar respostas, pedir ajuda a outra IA ou solicitar uma revisão, você precisa de pelo menos dois provedores.

## O que você pode fazer

- **Ver tudo em um só lugar**. A barra à esquerda agrupa as conversas dos três provedores por data ou projeto. Você pode pesquisar, fixar conversas, arrastá-las para seções que você criou e continuar de onde parou. Consultas e buscas não alteram os arquivos originais. Quando você envia outra mensagem, a ferramenta do provedor a registra no arquivo correspondente.
- **Usar junto com os aplicativos de desktop**. Você pode enviar mensagens aqui em uma conversa aberta no aplicativo do ChatGPT. O aplicativo responde. Se você alternar entre o AI Hub e o aplicativo do Claude, o AI Hub compara os históricos e completa aqui as trocas de mensagens que faltam. Para que o aplicativo do Claude também saiba o que você conversou aqui, adicione um hook por conta própria. Veja `server/recall.mjs` em `SPEC.md`. As conversas criadas aqui também aparecem nos aplicativos de desktop de cada provedor (você pode desativar isso nas configurações).
- **Papéis (opcionais)**. Em Configurações → Papéis (设置 → 角色), escreva como quer que a IA aja ou comece com um exemplo, como revisor de textos ou examinador. Escolha o papel ao iniciar uma conversa ou troque durante o papo à esquerda da caixa de texto. Se deixar o campo de IA em branco, o provedor atual responde. Você também pode ir direto para a conversa.
- **Passar o trabalho adiante**. Quando a cota de um provedor acabar, envie um resumo a outro para que ele continue.
- **Conversa em grupo**. Vários provedores participam da mesma conversa. Um responde primeiro e chama os outros com @. Quando ele terminar, você pode pedir a outro que revise a resposta.
- **Mais de três provedores**. Adicione Grok, Qwen, Kimi, DeepSeek e outros em Configurações → Adicionar uma IA (设置 → 加一家 AI). O uso é o mesmo. Se o provedor não estiver na lista, envie [ADDING-AI.md](../../ADDING-AI.md) à sua IA. Ela vai seguir as instruções para fazer a integração. Confira o resultado e clique em Permitir (允许).
- **Comparar respostas**. Envie a mesma pergunta a dois ou três provedores, leia as respostas lado a lado e escolha com quem continuar.
- **Acompanhar o trabalho**. Uma frase simples informa qual arquivo a IA alterou ou qual teste executou. Com o Git instalado, você pode desfazer uma rodada inteira, aceitar ou rejeitar arquivos ou trechos e deixar um comentário em uma linha para pedir alterações. Não dá para desfazer outros efeitos dos comandos, como excluir itens fora da pasta ou enviar código para um repositório remoto.
- **Planejar primeiro ou trabalhar até terminar**. O modo de planejamento cria um plano e espera sua aprovação antes de começar. O modo de objetivo continua trabalhando a cada rodada até atingir o objetivo ou precisar de uma decisão sua. Você pode parar quando quiser.
- **Painel lateral**: à direita há uma visão geral e uma fileira de abas fecháveis para ver arquivos, código, imagens, páginas web e comparações de alterações, além de editar diretamente. Páginas web abrem e executam na hora, isoladas por padrão. No aplicativo para Windows, a barra lateral direita também inclui um terminal que pode ser destacado em uma janela independente; a barra superior tem o botão "Abrir terminal". Você também pode abrir uma conversa lateral para fazer uma pergunta sem interromper o trabalho em andamento.
- **Painel de status**: mostra quem está ocupado, quem está esperando por você e o que falhou. O mapa de linhas na parte inferior exibe as branches e pastas do projeto e também permite limpar branches antigas elegíveis.
- **No meio da conversa**: você pode interromper e enviar mensagens imediatamente enquanto a IA trabalha; a lista de etapas e a caixa de próximos passos ajudam a acompanhar o progresso e continuar. Digite / para usar os comandos e habilidades de cada provedor. Clique no contexto para ver o detalhamento do uso e, se a conversa ficar longa, clique ali em "Compactar conversa".
- **Cópia isolada**: novas sessões podem trabalhar em uma cópia independente do projeto, sem ocupar a pasta original.
- **Gota na área de trabalho**: no aplicativo para Windows, pode ser ativada nas configurações ou no menu da bandeja para acompanhar o status da IA na área de trabalho. Desativada por padrão.
- **Entre as IAs**. Um fluxograma separado mostra quem passou qual tarefa para quem e qual foi o resultado, sem misturar esses dados com as suas conversas.
- **Cotas e consumo**. Confira quanto resta da cota de cada provedor, quando ela é renovada e quanto você usa por dia.
- **Tarefas agendadas, mural de decisões, memória e regras**.
- **Ctrl + K**. Encontre conversas, execute comandos ou diga o que você quer fazer.
- 10 esquemas de cores e um rosto que muda de expressão para cada provedor.

![Painel de status](board.pt-BR.jpg)

## Instalação

### Windows

Você precisa do Windows 11 de 64 bits (o Windows 10 não foi testado). O pacote inclui o ambiente de execução. Você não precisa instalar o Node.js à parte.

1. Na seção **Releases**, à direita desta página, baixe `ai-hub-VERSÃO-win-x64.zip`. Não baixe Source code. **Extraia todo o conteúdo** para uma pasta fixa. Não clique duas vezes no executável dentro do arquivo compactado.
2. Clique duas vezes em `AI 总管.exe`.
3. Na primeira execução, o AI Hub verifica se as três ferramentas estão instaladas. Para instalar as que faltam, use o comando no cartão de cada uma. Assim que uma estiver pronta, você já pode começar.

O navegador pode avisar que o download é pouco comum. Ao abrir o programa, o Windows pode exibir uma tela azul com a mensagem “O Windows protegeu o computador”. O antivírus também pode bloqueá-lo. Como não foi comprado um certificado de assinatura de código, o programa não tem assinatura e o sistema não o reconhece. Confirme que você baixou o arquivo daqui e clique em “Mais informações” → “Executar assim mesmo”. Se ficar em dúvida, não execute o pacote pronto. Compile você mesmo seguindo a última seção. O arquivo `.sha256` só permite verificar se houve corrupção no download. Ele não comprova que o programa é seguro.

Não use “Executar como administrador”. A IA tem as mesmas permissões do programa.

### Linux

O pacote também inclui o Node.js. Você não precisa de acesso root e não deve executar o programa como root. Há versões para x86 e ARM de 64 bits.

```bash
tar -xzf ai-hub-*-linux-x64.tar.gz -C ~     # Extraia em ~/ai-hub e não mova a pasta depois
~/ai-hub/ai-hub install                     # Adicione ao menu de aplicativos e instale o comando ai-hub em ~/.local/bin
~/ai-hub/ai-hub                             # Abra o aplicativo
```

Se você tiver Chrome, Chromium, Edge ou Brave, o AI Hub abre em uma janela separada. Caso contrário, usa o navegador padrão. Se aparecerem quadrados no lugar dos caracteres chineses, falta uma fonte chinesa no sistema. No Ubuntu / Debian, execute `sudo apt install fonts-noto-cjk`. Quando você fecha a janela, o serviço continua em segundo plano. Para pará-lo, use `ai-hub stop`.

- Outros comandos disponíveis são `ai-hub status` para consultar o status, `ai-hub autostart on` para ativar a inicialização automática e `ai-hub uninstall` para desinstalar sem apagar os dados.
- A cada alteração, os testes rodam automaticamente no Ubuntu, com uma instalação e uma desinstalação. Outras distribuições não foram testadas. Também não foi testado o uso de uma conta para entrar e conversar em um computador físico com Linux. Se encontrar problemas, abra uma issue.
- O ícone na bandeja e as notificações do sistema só estão disponíveis no Windows.
- As chaves de API informadas nas configurações ficam sem criptografia em `~/.ai-hub/keys/`, e só a sua conta pode lê-las (no Windows, elas são criptografadas).

Ainda não há instalador para Mac e os testes não terminaram.

### As três ferramentas de linha de comando

| Provedor | Windows | Linux | Conta necessária |
| --- | --- | --- | --- |
| Claude | `winget install Anthropic.ClaudeCode` | `curl -fsSL https://claude.ai/install.sh \| bash` | Assinatura paga do Claude |
| GPT | `winget install OpenAI.Codex` | `npm install -g @openai/codex` | Conta do ChatGPT |
| Gemini | `winget install Google.AntigravityCLI` | Consulte o site oficial do Antigravity | Conta do Google |

O AI Hub também reconhece instalações feitas pelo npm. A versão para Windows não reconhece instalações dentro do WSL.

- A ferramenta do provedor já precisa funcionar no seu terminal. Cada provedor tem seus próprios requisitos de região e rede.
- As ferramentas não recebem as chaves e os endereços de servidores intermediários definidos nas variáveis de ambiente (`ANTHROPIC_…`, `CODEX_…`). Entre com a sua conta.
- Se não houver variável de ambiente de proxy e algum programa estiver escutando na porta local 7897 (padrão do Clash Verge), o AI Hub vai usá-lo como proxy. Se você não quiser isso, defina `HTTPS_PROXY` manualmente.
- Se ainda aparecer Não instalado (还没装) após a instalação, clique em Verificar novamente (重新检查). Se não resolver, encerre o programa por completo e abra de novo.

## Conectar a outro computador

Em Configurações → Outros computadores (设置 → 别的机器), digite `usuario@endereco` para que a IA trabalhe em outro Mac ou computador com Linux enquanto você acompanha e conversa por aqui. Ela usa as ferramentas instaladas e as contas já conectadas naquele computador. Mesmo que você feche o AI Hub aqui, o trabalho continua lá. Depois de conectar, as conversas desse computador também aparecem na barra à esquerda, e você pode alternar entre os computadores. (O recurso acabou de ficar pronto e ainda foi testado em poucos computadores.)

- Você precisa conseguir entrar no outro computador com uma chave SSH. No Mac, primeiro ative Login Remoto (远程登录) em Ajustes do Sistema → Geral → Compartilhamento (系统设置 → 通用 → 共享). O AI Hub não pede nem armazena senhas. Na primeira conexão, você precisa conferir a impressão digital da chave no terminal.
- O AI Hub pede sua autorização antes de instalar um serviço em segundo plano em `~/.ai-hub-remote` no outro computador. Se faltar o Node 24, baixa a versão oficial de nodejs.org e confere a soma de verificação. Não exige permissões de administrador. O serviço remoto não abre portas de rede e só aceita conexões via SSH.
- Instale as ferramentas no computador remoto com `curl -fsSL https://claude.ai/install.sh | bash` para o Claude e `npm install -g @openai/codex` para o GPT.
- Para desinstalar, escolha Parar o serviço remoto (停掉那边的后台) nas configurações e exclua `~/.ai-hub-remote` no outro computador.
- Por enquanto, só é possível arrastar arquivos, ditar e receber notificações do sistema na interface local. Não há suporte a computadores remotos com Windows.

## Fechar e desinstalar

Windows:

- Ao clicar em ×, você minimiza o aplicativo para a bandeja no canto inferior direito (o ícone pode estar oculto em `^`). O trabalho em andamento e as tarefas agendadas continuam. Para encerrar de vez, clique com o botão direito no ícone da bandeja e escolha Sair de tudo (全部退出).
- A inicialização automática vem desativada. Você pode ativá-la nas configurações ou no menu da bandeja. As tarefas agendadas não rodam quando o computador está suspenso ou o programa está fechado.
- **Atualização**. Atualização automática a partir da versão 0.3.0: verifica uma vez por dia, baixa a nova versão em segundo plano e aplica quando você clica em “Atualizar agora” no canto inferior esquerdo ou na próxima vez que abrir o programa; faz backup do histórico de conversas antes de trocar e volta automaticamente para a versão anterior se a nova não abrir. Dá para desativar em Configurações → Aplicativo. Para atualizar a partir da versão 0.2.0, é preciso fazer uma vez manualmente: escolha Sair de tudo (全部退出), apague a pasta antiga `AI 总管` e extraia a nova versão no mesmo local; as conversas e configurações não ficam nessa pasta e não serão perdidas.
- **Desinstalação**. Desative a inicialização automática nas configurações, encerre o programa por completo e exclua a pasta extraída.

No Linux, `ai-hub stop` para o serviço em segundo plano e `ai-hub update` aplica uma nova versão já baixada. Para atualizar a partir da versão 0.2.0, pare o serviço primeiro, apague a pasta antiga `~/ai-hub` e extraia a nova versão. Para desinstalar, execute primeiro `ai-hub uninstall` e depois apague essa pasta.

Seus dados (índices, configurações, rascunhos e cópias do estado anterior às alterações) ficam em `%USERPROFILE%\.ai-hub` no Windows e em `~/.ai-hub` no Linux. Se não quiser guardá-los, apague-os também. Os arquivos de conversa de cada provedor ficam em outro local.

O histórico de conversas é salvo automaticamente na pasta `backups` dentro da pasta de dados: um backup por dia, mantendo três cópias; também é feita uma cópia antes de atualizações do banco de dados.

## O que você precisa saber

- **Alterne as permissões da IA abaixo da caixa de texto**: somente leitura, perguntar antes de alterar (padrão) e acesso total. No modo de acesso total, a IA pode editar arquivos e executar comandos diretamente com as mesmas permissões da sua conta, não se limitando à pasta selecionada. Teste primeiro em uma pasta com Git. Comparações lado a lado, revisões e tarefas agendadas são somente leitura por padrão. Esta configuração não se aplica a chats em grupo: nos chats em grupo, a IA editará arquivos e executará comandos diretamente, sem perguntar antes.
- Cada provedor a mais em um grupo, comparação ou revisão consome a própria cota. Tarefas agendadas consomem cota mesmo sem ninguém acompanhando.
- Ao reunir IAs em grupo, comparar respostas ou passar o trabalho adiante, você envia o mesmo conteúdo às empresas envolvidas. Pense bem antes de usar dados da empresa ou informações sensíveis.
- A interface só aceita conexões locais (`127.0.0.1:4777`). Outras páginas da web não conseguem acessá-la, mas não dá para bloquear outros programas do seu computador. Chaves em formatos comuns ficam ocultas na tela, sem garantia de que todas sejam reconhecidas. O índice local fica sem criptografia.
- As três ferramentas recebem atualizações frequentes. Se a conversa começar a falhar, confira primeiro o Autodiagnóstico (自检) no canto inferior esquerdo.
- Este é um projeto pessoal sem vínculo com a Anthropic, a OpenAI ou o Google.

## Executar a partir do código-fonte

Você precisa do Node.js 24 ou mais recente. Não há outras dependências.

```
node --no-warnings server/main.mjs        # Inicie só o serviço em segundo plano e abra http://127.0.0.1:4777 no navegador
powershell -ExecutionPolicy Bypass -File launcher/build.ps1   # Compile o aplicativo gráfico com o compilador do sistema
powershell -ExecutionPolicy Bypass -File launcher/pack.ps1    # Gere o pacote em dist
bash launcher/linux/pack.sh "$(command -v node)"              # Gere o pacote no Linux
npm test
```

O backend fica em `server/` e a interface web em `web/` (JS puro, sem etapa de compilação). O aplicativo gráfico do Windows fica em `launcher/launcher.cs` e o script de inicialização do Linux em `launcher/linux/ai-hub`. Veja as notas de projeto em `SPEC.md` e `UI-PLAN.md`.

`launcher/webview2` contém o componente [WebView2](https://www.nuget.org/packages/Microsoft.Web.WebView2) da Microsoft, distribuído sob licença própria. `web/katex` contém o [KaTeX](https://katex.org) (MIT) para a composição de fórmulas. O restante usa a licença MIT.
