# Maestro

Mod para o Claude Code que acaba com o "tudo no mesmo modelo". Uma barra acima do campo de mensagem sugere modelo e esforço para cada tarefa, deixa você confirmar ou trocar, e roda a tarefa na conversa ou como agente em paralelo, com todas as tarefas visíveis numa lista só.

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
- O ajudante é o agente `maestro:apoio`: Haiku 5.5, esforço low, sem permissão para editar arquivos. A tarefa leva uma nota pedindo ao modelo que delegue; na conversa, a mensagem aparece sem a nota.
- Na lista, a tarefa ganha o selo "+ Haiku" e cada chamada ao ajudante aparece como "Haiku: ..." no passo atual. Os detalhes mostram o custo estimado, quanto seria sem o apoio e quantos tokens foram para a Haiku.
- Em agente paralelo a nota vai junto; se o agente não puder chamar outros agentes, ele segue sozinho.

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

A barra mostra só a tarefa mais recente (as que estão rodando vêm primeiro; durante a contagem de envio ela some se faltar altura, para não apertar os espaçamentos), com modelo, esforço, tempo e o passo atual. Logo abaixo, **Ver todas as tarefas** abre a lista completa, com a conversa principal e os agentes paralelos, uma linha cada; se não couber, ela é paginada. Clicar num título abre os detalhes. Num agente paralelo, a aba **Atividade** mostra as ferramentas e uma linha de estado (o que roda agora e há quanto tempo; sem mudança por 2 minutos, um aviso de que pode estar travado), e a aba **Saída** mostra o último texto que ele escreveu, com ↑ e ↓ para rolar. A atividade é lida da conversa do agente a cada 3 segundos. Quando um agente paralelo precisa de uma decisão sua, ele termina com "Pergunta para você: ..." e a tarefa fica **aguardando você**: sobe para o topo com "?" em amarelo e o botão **Responder**, e a resposta enviada pelos detalhes faz o agente continuar de onde parou. Nos detalhes também dá para falar com o agente sem pará-lo; **Voltar** retorna à lista e, de novo, à barra. **Parar** encerra um agente, **✕** tira uma tarefa encerrada da lista e **Limpar concluídas** tira todas de uma vez. Quando um agente termina, o resultado também chega à conversa principal.

### Outros controles

- **Confirmar envio** (em janelas largas) ou `/maestro confirmar`: liga ou desliga a contenção antes do envio, só na sessão atual.
- **Recolher** ou `/maestro`: esconde e mostra a barra.
- `/maestro status`: diagnóstico (superfície, tamanho da barra, se o campo é observável, últimos envios).
- `/maestro diario`: as últimas 40 linhas do diário de diagnóstico. O Maestro registra num arquivo local (`~/.azape/maestro-diag.log`, ou `~/.claude/maestro-diag.log` se a pasta não existir; últimas 800 linhas) cada abertura de sessão, cada envio (origem, decisão e os 40 primeiros caracteres da mensagem), cada turno (modelo que a sessão pediu e modelo que foi usado) e cada erro de hook. Serve para entender por que uma mensagem passou sem contenção ou rodou em outro modelo. Nada sai da sua máquina.
- `/maestro calibrar`: roda as tarefas de referência de `hooks/calibration.ts`, do trivial ao muito difícil, pela heurística e pela Haiku, e mostra o modelo e o apoio esperados contra os sugeridos.
- `/maestro relatorio`: custo, tempo e conclusão das tarefas encerradas, por modelo, com e sem apoio.
- `/maestro-run <tarefa>`: despacha um agente direto, sem passar pela contenção.

## Como funciona por baixo

- A sugestão local é uma heurística (pistas em português e inglês, tamanho da descrição, arquivos citados) e roda sem custo. Ajuste em `hooks/recommend.ts`; o catálogo de modelos fica em `hooks/models.ts`.
- **Na conversa**, modelo e esforço são trocados só nas requisições daquele turno (hook `turn.step`). O modelo padrão da sessão não muda. O modelo é pedido pelo alias da família (`haiku`, `sonnet`, `opus`, `fable`), que o Claude Code resolve para a versão mais nova; por isso um lançamento como o Fable 5.2 vale sem mexer no mod (o catálogo em `hooks/models.ts` só dá nome e preço).
- As escolhas à espera do turno ficam no estado da sessão, então sobrevivem a uma recarga do mod. No app desktop a sessão abre sem tela; depois que a barra aparece uma vez, o Maestro passa a segurar já a primeira mensagem das sessões novas abertas do mesmo jeito. Se a barra não aparecer em 45 segundos, a tarefa segue com a sugestão.
- **Agente paralelo** usa tipos `maestro:<modelo>-<esforço>[-wt]`, registrados ao abrir a sessão e escondidos do modelo principal. Os agentes herdam o modo de permissão da sessão e leem o CLAUDE.md e o AGENTS.md do repositório.
- O destino fica salvo entre sessões. A contenção antes do envio sempre começa ligada; desligá-la vale só para a sessão.

## Instalar

Requer Claude Code 2.1.294 ou mais novo.

```
mkdir -p ~/.claude/skills && ln -s ~/.azape/mods/maestro ~/.claude/skills/maestro
```

Toda sessão nova carrega o mod sozinha, e as edições na pasta recarregam na hora.

Para o time: suba esta pasta como repositório no GitHub (o `.claude-plugin/marketplace.json` já está aqui) e cada pessoa instala com `/plugin install maestro --marketplace <owner>/<repo>`.

## Desenvolvimento

```
claude plugin validate .
claude plugin test .
```
