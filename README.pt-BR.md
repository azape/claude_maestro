<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/logo-dark.svg">
    <img src="assets/logo-light.svg" alt="Maestro, um produto Azape" width="420">
  </picture>
</p>

<p align="center"><a href="README.md">English</a> · <b>Português (Brasil)</b></p>

# Azape Maestro

O Azape Maestro (ou só Maestro) é um mod visual e interativo para o [Claude Code](https://claude.com/claude-code) que escolhe o modelo e o esforço certos para cada tarefa, deixa você corrigir antes de rodar e mostra tudo o que está em andamento. Criado por Tiago Hintz, na [Azape](https://azape.co). Código aberto sob a [licença MIT](LICENSE).

## O problema e o objetivo

Quem usa o Claude Code costuma deixar tudo no mesmo modelo: ou o mais forte para tudo (caro e lento para um commit ou um renomear), ou o mais barato para tudo (e a tarefa difícil sai fraca). Trocar à mão a cada mensagem dá trabalho, e ninguém lembra.

O Maestro resolve isso sem tirar o controle de você:

- **Sugere** modelo e esforço para cada mensagem, com o motivo, por uma heurística local e uma segunda opinião da Haiku.
- **Segura o envio por 15 segundos** para você aceitar, trocar ou cancelar. Nada sai com um modelo que você não viu.
- **Roda onde fizer sentido**: na conversa, ou como agente em paralelo (inclusive numa cópia separada do repositório, um git worktree), sem travar a conversa.
- **Mostra o que importa**: todos os modelos como cartões, as tarefas em andamento, o passo atual, o custo estimado e o resumo de cada tarefa concluída.
- **Economiza**: com o Apoio Haiku, o modelo forte raciocina e edita, e um ajudante Haiku faz a leitura em volume (logs, muitos arquivos, tickets), que é a maior parte dos tokens.

## Estado do projeto

Versão atual: veja `.claude-plugin/plugin.json` e o [CHANGELOG](CHANGELOG.md), que lista as mudanças de comportamento de cada versão desde a 0.5.0. O histórico do git tem uma versão por commit, da 0.1 em diante, cada uma com uma tag `vX.Y.Z`.

## Como usar

A barra aparece sozinha ao abrir a sessão. Escreva a tarefa no campo de mensagem normal e envie:

1. **O Maestro segura o envio** e mostra a sugestão com o motivo. O Haiku refina a escolha em um ou dois segundos.
2. **Contagem de 15 segundos**: se você não fizer nada, a tarefa segue com o modelo e o esforço sugeridos. Mexer em modelo ou esforço pausa a contagem e o botão vira "Enviar". "Cancelar" descarta.
3. Se você já escolheu modelo e esforço na barra antes de enviar, o envio é direto, sem contagem.

Respostas curtas ("sim, pode aplicar") não passam pela contagem: seguem direto na conversa, no modelo da sessão. Mensagens com anexo também não são seguradas (o anexo se perderia no reenvio), mas seguem já com o modelo e o esforço sugeridos, e um aviso diz quais. Se você escolheu modelo ou esforço à mão na barra, a escolha vale para a próxima mensagem, mesmo curta. A escolha acompanha a mensagem mesmo que ela espere na fila atrás de outra tarefa. Em modo sem tela (`claude -p`, scripts, orquestradores) o Maestro nunca segura o envio.

Onde o campo de mensagem é visível ao mod, a sugestão também aparece enquanto você digita; mesmo assim o envio passa pela contagem, a menos que você tenha escolhido algo à mão na barra. `/maestro status` lista os últimos envios, de onde vieram e o que o Maestro fez com cada um, para entender por que uma mensagem passou direto.

### Modelos e esforço

Cada modelo aparece como um cartão com cor, custo e a aderência à tarefa. No app desktop o cartão inteiro é clicável e acende ao passar o mouse (depois de um clique, as setas e o Enter também funcionam). No terminal, o nome no cartão é o botão. Os quatro modelos (Haiku 5.5, Sonnet 5.5, Opus 5.5 e Fable 5.2) aceitam os cinco níveis de esforço: low, medium, high, xhigh e max. Nas sugestões automáticas, e ao clicar no cartão, Opus e Fable entram em medium, onde esses modelos já rendem o melhor; high, xhigh, max e Ultracode só quando você escolhe o esforço.

**Ultracode** liga os fluxos de trabalho orquestrados para a tarefa e vale junto com qualquer nível de esforço, como no próprio Claude Code ("Effort stays"): Fable em high com Ultracode roda em high, com os fluxos ligados. O botão fica ao lado dos níveis e marca ✓ quando ligado; trocar o nível não o desliga. Por baixo, o Ultracode é uma chave da sessão que só o `/effort` altera; o Maestro a liga ou desliga antes de cada tarefa na conversa, só quando o estado precisa mudar, e essas linhas não aparecem na conversa. Agentes em paralelo (incluindo Worktree) não usam fluxos de trabalho: lá a tarefa roda sem Ultracode, no esforço escolhido, e um aviso diz isso. Se o Ultracode não estiver disponível (exige "dynamic workflows" ligado em /config e um modelo de sessão que o aceite), a tarefa segue sem ele, no esforço escolhido, e um aviso explica.

### Apoio Haiku

O botão **Apoio Haiku**, à direita da linha do esforço, aparece quando o modelo é Sonnet, Opus ou Fable. Ligado, a tarefa roda em dupla: o modelo escolhido raciocina, decide e edita, e delega a um ajudante Haiku 5.5 o trabalho de leitura em volume (varrer o código, ler muitos arquivos ou logs, consultar Jira, Slack, banco ou documentação, resumir). A Haiku 5.5 custa US$ 0,10 por milhão de tokens de entrada, contra US$ 4 do Opus 5.5, e a maior parte dos tokens de uma tarefa é leitura.

- A sugestão já decide se liga o apoio: a heurística procura pistas de volume de leitura (logs, tickets, "todos os", vários serviços, investigar, revisar) e a Haiku opina junto com o modelo. Tarefa focada fica sem apoio; consulta pura vai inteira para a Haiku.
- O ajudante é o agente `azape-maestro:apoio`: Haiku 5.5, esforço low, sem permissão para editar arquivos. A tarefa leva uma nota pedindo ao modelo que delegue; na conversa, a mensagem aparece sem a nota.
- Na lista, a tarefa ganha o selo "+ Haiku" e cada chamada ao ajudante aparece como "Haiku: ..." no passo atual. Os detalhes mostram o custo estimado, quanto seria sem o apoio e quantos tokens foram para a Haiku.
- Em agente paralelo a nota vai junto; se o agente não puder chamar outros agentes, ele segue sozinho.

### Modo Dueto: um modelo planeja, outro executa

O botão **♫ Dueto**, no cabeçalho da barra, liga o modo em duas fases. O cartão inteiro muda de tom (contorno rosa, fundo rosado no app desktop, e a marca vira "◆◆ Maestro Dueto") e ganha a linha **Fases**:

- **1 Plano**: um modelo mais forte investiga a tarefa sem alterar nada e termina com um plano completo (contexto e achados, passos, como validar, riscos).
- **2 Execução**: um modelo mais barato executa o plano.

A sugestão passa a trazer as duas fases, por exemplo Opus em high para o plano e Sonnet em medium para a execução; a Haiku pode ajustar o par. Clicar em "1 Plano" ou "2 Execução" escolhe qual fase os cartões e o esforço ajustam. Tarefas simples rodam direto, sem plano, e o botão **Sem plano** / **Com plano** troca isso à mão. Ultracode vale para a execução; o Apoio Haiku, para as duas fases.

O plano e o contexto sempre chegam a quem executa:

- **Na conversa**, as duas fases rodam na mesma conversa. Quando o plano termina, a execução fica segurada com a contagem ("Executar o plano"), já com o modelo da fase 2, para você revisar o plano. Ao executar, o modelo da fase 2 entra com o plano e toda a investigação logo acima. Uma mensagem curta sua nesse momento ("pode seguir, mas pule o passo 3") vai junto, como recado para a execução. **Cancelar** deixa o plano na conversa e não executa nada.
- **Se o plano parar numa pergunta**, a sua resposta na conversa volta para o modelo de plano, que continua de onde parou.
- **Como agente paralelo**, o agente de plano termina e o Maestro despacha na hora um agente de execução, que recebe a tarefa e o plano inteiro (ele não viu a investigação, então o plano é escrito para ser autocontido). Com Worktree, só a execução roda na cópia isolada.

Na lista, cada fase aparece como uma tarefa ("Plano · ..." e "Execução · ..."), com o seu modelo, tempo e custo, e o `/maestro relatorio` mostra o custo médio de planos e execuções. O modo fica guardado entre sessões. Mensagens com anexo seguem direto, numa fase só.

### Custo e resumos

Cada tarefa encerrada ganha um resumo de uma linha feito pela Haiku, que aparece na lista, nos detalhes e no aviso de agente concluído. Os detalhes mostram o custo estimado pelos preços da API (em `hooks/models.ts`); a lista completa mostra o custo de cada tarefa encerrada. `/maestro relatorio` junta as últimas 300 tarefas por modelo, com e sem apoio: quantas, quantas concluídas, tempo médio, custo médio e a economia do apoio. Assinaturas cobram de outro jeito; use os valores para comparar modelos entre si.

O rodapé mostra em frase o que está acontecendo, por exemplo "Respondendo com Opus 5.5, esforço high" e, depois, "Última resposta com Opus 5.5, esforço high".

### Rodar em

A linha "Rodar em" define onde a tarefa roda, com uma frase explicando o modo escolhido:

- **Automático** (padrão): se a conversa está livre, a tarefa roda nela; se está ocupada, vira um agente em paralelo, sem interromper a tarefa atual.
- **Esta conversa**: sempre na conversa principal, com o modelo e o esforço escolhidos só para aquele turno.
- **Agente paralelo**: sempre um agente em segundo plano, e a conversa fica livre.

**Worktree** fica sempre à direita do "Rodar em". Ligado, a tarefa vai como agente paralelo numa cópia separada do repositório (um `git worktree`, numa pasta e branch próprios) em vez da sua pasta, em qualquer modo, porque a conversa principal não roda em worktree. Assim dois agentes, ou um agente e você, não sobrescrevem os mesmos arquivos ao mesmo tempo. Se o agente não mudar nada, a cópia é descartada; se mudar, as alterações ficam no branch dela para você revisar e juntar. Vale por tarefa: depois do envio, desliga.

### Lista de tarefas

A barra mostra só a tarefa mais recente (as que estão rodando vêm primeiro; durante a contagem de envio ela some se faltar altura, para não apertar os espaçamentos), com modelo, esforço, tempo e o passo atual. Logo abaixo, **Ver todas as tarefas** abre a lista completa, com a conversa principal e os agentes paralelos, uma linha cada; se não couber, ela é paginada. Clicar num título abre os detalhes. Num agente paralelo, a aba **Atividade** mostra as ferramentas e uma linha de estado (o que roda agora e há quanto tempo; sem mudança por 2 minutos, um aviso de que pode estar travado), e a aba **Saída** mostra o último texto que ele escreveu, com ↑ e ↓ para rolar. A atividade é lida da conversa do agente a cada 3 segundos. Quando um agente paralelo precisa de uma decisão sua, ele termina com "Pergunta para você: ..." e a tarefa fica **aguardando você**: sobe para o topo com "?" em amarelo e o botão **Responder**, e a resposta enviada pelos detalhes faz o agente continuar de onde parou. Nos detalhes, a pergunta usa a caixa inteira, com as alternativas uma por linha; se for longa, **↑** e **↓** rolam o texto e **Ver inteira** a escreve completa na conversa. Nos detalhes também dá para falar com o agente sem pará-lo; **Voltar** retorna à lista e, de novo, à barra. **Parar** encerra um agente, **✕** tira uma tarefa encerrada da lista e **Limpar concluídas** tira todas de uma vez. Quando um agente termina, o resultado também chega à conversa principal.

### Outros controles

- **Confirmar envio** (em janelas largas) ou `/maestro confirmar`: liga ou desliga a contenção antes do envio, só na sessão atual.
- **▾ Minimizar** ou `/maestro`: esconde e mostra a barra (minimizada, ela vira uma linha com o botão "▴ Abrir").
- `/maestro status`: diagnóstico (superfície, tamanho da barra, se o campo é observável, últimos envios).
- `/maestro diario`: as últimas 40 linhas do diário de diagnóstico (veja [Dados e privacidade](#dados-e-privacidade)). Serve para entender por que uma mensagem passou sem contenção ou rodou em outro modelo.
- `/maestro voz`: liga ou desliga o modo voz à mão (veja [Modo voz](#modo-voz)).
- `/maestro calibrar`: roda as tarefas de referência de `hooks/calibration.ts`, do trivial ao muito difícil, pela heurística e pela Haiku, e mostra o modelo e o apoio esperados contra os sugeridos.
- `/maestro relatorio`: custo, tempo e conclusão das tarefas encerradas, por modelo, com e sem apoio.
- `/maestro-run <tarefa>`: despacha um agente direto, sem passar pela contenção.

## Como funciona por baixo

- A sugestão local é uma heurística (pistas em português e inglês, tamanho da descrição, arquivos citados) e roda sem custo. Ajuste em `hooks/recommend.ts`; o catálogo de modelos fica em `hooks/models.ts`.
- **Na conversa**, modelo e esforço são trocados só nas requisições daquele turno (hook `turn.step`). O modelo padrão da sessão não muda. O modelo é pedido pelo alias da família (`haiku`, `sonnet`, `opus`, `fable`), que o Claude Code resolve para a versão mais nova; por isso um lançamento como o Fable 5.2 vale sem mexer no mod (o catálogo em `hooks/models.ts` só dá nome e preço).
- As escolhas à espera do turno ficam no estado da sessão, então sobrevivem a uma recarga do mod. No app desktop a sessão abre sem tela; depois que a barra aparece uma vez, o Maestro passa a segurar já a primeira mensagem digitada nas sessões novas; mensagens de scripts e do `claude -p` nunca são seguradas. Se a barra não aparecer em 45 segundos, a tarefa segue com a sugestão.
- **Agente paralelo** usa tipos `azape-maestro:<modelo>-<esforço>[-wt]`, registrados ao abrir a sessão e escondidos do modelo principal. Os agentes herdam o modo de permissão da sessão e leem o CLAUDE.md e o AGENTS.md do repositório.
- O destino fica salvo entre sessões. A contenção antes do envio sempre começa ligada; desligá-la vale só para a sessão.

## O que o mod faz dentro do Claude Code

Tudo o que o Maestro faz passa pela interface de mods do próprio Claude Code, na sua sessão, com as suas permissões. Cada parte abaixo responde a uma pergunta que o diretório de plugins faz sobre mods.

### O que ele passa aos agentes que inicia

- **Agentes de tarefa em paralelo** (`azape-maestro:<modelo>-<esforço>`, e `-wt` para worktree isolada): o texto da sua tarefa, como você enviou, mais instruções fixas em inglês (trabalhar no repositório, seguir o CLAUDE.md e o AGENTS.md, não fazer commit, push nem comandos destrutivos a menos que a tarefa peça, terminar com um relatório curto e fechar com "Pergunta para você:" quando a decisão for sua). No Dueto, o agente de execução também recebe o texto do plano escrito pelo agente de plano. Nada mais da conversa vai para eles.
- **O ajudante Haiku** (`azape-maestro:apoio`): só o pedido que o modelo principal escreve para ele, mais instruções fixas para só ler e nunca alterar arquivos.
- **Modo de permissão.** Todo agente é registrado com `permissionMode: 'default'`, escrito como texto fixo, sem hooks e sem servidor MCP próprio. As perguntas de permissão deles chegam a você como as de qualquer agente; o Maestro nunca responde nenhuma.

### O que ele põe nas mensagens que envia

O Maestro só envia uma mensagem quando reenvia uma tarefa sua que ele segurou, como mensagem sua (`$.prompt.submit` com `asUser`):

- O texto que você digitou, sem mudança.
- Com o Apoio Haiku ligado, um parágrafo fixo pedindo ao modelo que delegue a leitura em volume ao ajudante `azape-maestro:apoio`.
- No Dueto: na fase de plano, um parágrafo fixo pedindo só investigação e um plano completo; na fase de execução, "Execução do plano: <sua tarefa>", um parágrafo fixo pedindo a execução do plano acima e, se você escreveu, o seu recado.

A conversa mostra a sua mensagem sem os parágrafos do Maestro. Nada lido de arquivos, configurações ou outras sessões entra nessas mensagens.

### Quais comandos ele roda, e quando

Um: `/effort ultracode` ou `/effort ultracode off`, só logo antes de uma tarefa na conversa, e só quando o Ultracode que você escolheu é diferente do da sessão. Não roda nenhum outro comando.

### Quais ferramentas ele chama sozinho, e quando

Duas, e só quando você aperta um botão na barra. `SendMessage` entrega ao agente o que você digita em "Responder ao agente" ou "Falar com o agente". `TaskStop` para um agente quando você aperta Parar. O Maestro não chama nenhuma ferramenta por conta própria.

### O que ele envia, e para onde

- **Para a Haiku, pela sua própria sessão do Claude:** o texto da tarefa que você enviou (até cerca de 10.000 caracteres), para sugerir modelo e esforço; o pedido e o resultado de cada tarefa terminada, para escrever o resumo de uma linha; e, com `/maestro calibrar`, as tarefas de exemplo de `hooks/calibration.ts`. Vão como chamadas `$.model.complete` na sua conta, como qualquer outra mensagem ao Claude.
- **Para os agentes que inicia:** o que a primeira parte lista.
- **Para mais nenhum lugar.** O mod não faz chamada de rede, não tem servidor nem telemetria.

### O que os hooks veem e mudam

- `prompt.submit`: segura a tarefa que você enviou para você confirmar, e a reenvia como acima. Respostas curtas, slash commands, mensagens de outras origens e mensagens do modo voz passam sem mudança.
- `turn.step`: aplica o modelo e o esforço que você escolheu só nas requisições daquele turno. O padrão da sessão não muda.
- `agent.offer`: tira os tipos `azape-maestro:*` da lista do modelo principal, menos o ajudante Haiku, para o modelo não iniciar os agentes do Maestro sozinho. Não muda mais nada.
- `agent.spawn` e `tool.call`: só observam, para mostrar a atividade de cada agente na barra; os dois devolvem `next(e)` com o evento intacto e nunca respondem uma permissão.
- `prompt.edit` e `prompt.change`: só observam o campo de mensagem, para mostrar a sugestão enquanto você digita e reconhecer ditado; os dois passam o evento adiante sem mudança.
- `command.run`: responde aos comandos do próprio Maestro, `/maestro` e `/maestro-run`, e a nenhum outro.
- `ui.render`: desenha a barra acima do campo de mensagem, os cartões das tarefas e a saída dos comandos do Maestro. Nunca desenha nem responde uma pergunta de permissão ou um AskUserQuestion.
- `session.start`, `turn.start`, `turn.complete`, `ui.message`: mantêm a lista de tarefas, o custo e o diário de diagnóstico.

### O que ele lê

As mensagens dos agentes que despachou (para mostrar atividade e resultado), uma chave das configurações do Claude Code (`ultracode`, lida pela chave, então o resto das suas configurações, `env` incluído, nunca é lido), as superfícies da sessão (para saber se há tela para segurar uma mensagem) e o campo onde você digita. Não lê arquivos, variáveis de ambiente nem credenciais.

### Modo voz

Quando uma mensagem chega falada (um áudio anexado, um bloco de voz ou ditado na mensagem, uma nota de voz no contexto do app ou, no terminal, o campo preenchido por ditado sem nenhuma tecla digitada), o Maestro sai do caminho por dez minutos, renovados a cada mensagem falada: sem contenção, sem troca de modelo, sem Dueto e sem agente paralelo, para a conversa fluir e nada ser lido duas vezes em voz alta. A barra avisa. `/maestro voz` liga ou desliga isso à mão.

## Dados e privacidade

O Maestro roda inteiro na sua máquina, dentro do Claude Code, e não fala com nenhum servidor próprio nem de terceiros. O que ele faz com os seus dados:

- **Haiku pela sua própria sessão.** Para sugerir modelo e esforço, o texto da tarefa que você enviou (até cerca de 10 mil caracteres, o começo e o fim quando for maior) vai para a Haiku 5.5 pela sua sessão do Claude, a mesma conta e as mesmas regras de dados de qualquer outra mensagem que você manda ao Claude. Do mesmo jeito, a Haiku recebe o pedido e o resultado de cada tarefa encerrada para escrever o resumo de uma linha, e `/maestro calibrar` envia as tarefas de exemplo de `hooks/calibration.ts`. Nada disso passa por outro serviço.
- **Diário com o começo das mensagens.** O Maestro guarda, no armazenamento do Claude Code para o plugin, na sua máquina, cada abertura de sessão, cada envio com os 40 primeiros caracteres da mensagem, o modelo pedido e o usado em cada turno e os erros de hook. Ele mantém só as últimas 800 linhas; `/maestro diario` mostra. O Maestro não grava arquivos próprios.
- **Preferências e histórico de custo.** No mesmo armazenamento: o modo "Rodar em", se o Dueto está ligado, se a barra já apareceu numa sessão anterior e as últimas 300 tarefas encerradas para o `/maestro relatorio`: modelo, esforço, tempo, tokens e custo estimado, sem o texto das tarefas.
- **Nada vai para terceiros.** Não há telemetria, analytics nem chamadas de rede feitas pelo mod.

## Instalar

Requer Claude Code 2.1.294 ou mais novo (validado até a 2.1.329). O Maestro é um mod da barra do Claude Code: no chat e no Cowork do claude.ai ele não roda.

**Pelo marketplace deste repositório.** Numa sessão do Claude Code:

```
/plugin install azape-maestro --marketplace azape/claude_maestro
```

Para atualizar depois: `claude plugin update azape-maestro@azape-mods`.

**Pelo zip.** Baixe o `azape-maestro-X.Y.Z.zip` mais recente em [Releases](https://github.com/azape/claude_maestro/releases/latest) e rode:

```
mkdir -p ~/.azape/mods/maestro
unzip -o azape-maestro-X.Y.Z.zip -d ~/.azape/mods/maestro
mkdir -p ~/.claude/skills
ln -sfn ~/.azape/mods/maestro ~/.claude/skills/maestro
```

Toda sessão nova carrega o mod sozinha. Para atualizar, descompacte o zip novo por cima, na mesma pasta.

**Direto do repositório**, para quem vai mexer no código:

```
git clone https://github.com/azape/claude_maestro.git ~/Documents/DESENV/claude_maestro
mkdir -p ~/.claude/skills
ln -sfn ~/Documents/DESENV/claude_maestro ~/.claude/skills/maestro
```

Para conferir que carregou: abra uma sessão, a barra aparece acima do campo de mensagem, e `/maestro status` mostra a versão.

## Diagnóstico

`/maestro status` mostra a versão, a superfície, o estado da contenção e os últimos envios. `/maestro diario` mostra as últimas linhas do diário de diagnóstico (veja [Dados e privacidade](#dados-e-privacidade)), que registra cada sessão, envio, turno (modelo pedido e modelo usado) e erro de hook.

## Desenvolvimento

Estrutura:

```
.claude-plugin/   plugin.json e marketplace.json
hooks/            hooks.json e o módulo (register.tsx), catálogo de modelos, heurística, calibração
types/            tipos (index.d.ts) e o contrato de estado (state.d.ts)
tests/            testes (claude plugin test)
assets/           logo e ícone
.github/          workflow que gera o zip
```

```
claude plugin validate .
claude plugin test .
```

O catálogo de modelos, com nome, id e preço, fica em `hooks/models.ts`; as regras da sugestão local, em `hooks/recommend.ts`; as tarefas de referência da calibração, em `hooks/calibration.ts` (`/maestro calibrar`).

## Gerar o zip e publicar uma versão

O zip é gerado sozinho pelo GitHub Actions (`.github/workflows/build.yml`):

- A cada push na `main` e em pull requests, o workflow valida que o `CHANGELOG.md` tem a versão do `plugin.json` e gera o `azape-maestro-X.Y.Z.zip` como artefato da execução.
- A cada push na `main`, se a versão do `plugin.json` ainda não tem release, o workflow cria a tag `vX.Y.Z` e uma Release do GitHub com o zip anexado e as notas tiradas do CHANGELOG. Basta promover a versão nova até a `main` para publicá-la.

Para publicar: aumente a versão em `.claude-plugin/plugin.json` e na constante `VERSION` de `hooks/register.tsx` e escreva a entrada no `CHANGELOG.md`. O desenvolvimento sobe por pull request na ordem branch da tarefa, `desenv`, `staging` e `main`. Quando a versão nova chega à `main`, a release é publicada sozinha.

No diretório de plugins da Anthropic, a listagem acompanha a `main`: depois da primeira publicação, cada versão nova é verificada pelo diretório e vai ao ar conforme a configuração de publicação do portal.

Para gerar o zip na sua máquina, rode o comando `zip` do passo "Gerar o zip" em `.github/workflows/build.yml`; ele lista cada arquivo que vai no plugin.

## Como contribuir

Pull requests são bem-vindos na branch `desenv`. Veja o [CONTRIBUTING.md](CONTRIBUTING.md#contribuindo-com-o-maestro).

## Licença

[MIT](LICENSE). Copyright (c) 2026 Tiago Hintz, [Azape](https://azape.co).
