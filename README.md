# Maestro

Mod para o Claude Code que acaba com o "tudo no mesmo modelo". Uma barra acima do campo de mensagem sugere modelo e esforço para cada tarefa, deixa você confirmar ou trocar, e roda a tarefa na conversa ou como agente em paralelo, com todas as tarefas visíveis numa lista só.

## Como usar

A barra aparece sozinha ao abrir a sessão. Escreva a tarefa no campo de mensagem normal e envie:

1. **O Maestro segura o envio** e mostra a sugestão com o motivo. O Haiku refina a escolha em um ou dois segundos.
2. **Contagem de 15 segundos**: se você não fizer nada, a tarefa segue com o modelo e o esforço sugeridos. Mexer em modelo ou esforço pausa a contagem e o botão vira "Enviar". "Cancelar" descarta.
3. Se você já escolheu modelo e esforço na barra antes de enviar, o envio é direto, sem contagem.

Respostas curtas ("sim, pode aplicar") e mensagens com anexo não passam pela contagem: seguem direto na conversa, no modelo da sessão. Se você escolheu modelo ou esforço à mão na barra, a escolha vale para a próxima mensagem, mesmo curta. A escolha acompanha a mensagem mesmo que ela espere na fila atrás de outra tarefa. Em modo sem tela (`claude -p`, scripts, orquestradores) o Maestro nunca segura o envio.

No terminal, onde o campo de mensagem é visível ao mod, a sugestão também aparece enquanto você digita. No app desktop o campo é do app, então a sugestão vem ao enviar.

### Modelos e esforço

Cada modelo aparece como um cartão com cor, custo e a aderência à tarefa. No app desktop o cartão inteiro é clicável e acende ao passar o mouse (depois de um clique, as setas e o Enter também funcionam). No terminal, o nome no cartão é o botão. Os quatro modelos (Haiku 5.5, Sonnet 5.5, Opus 5.5 e Fable 5.1) aceitam os cinco níveis de esforço: low, medium, high, xhigh e max. Nas sugestões automáticas, e ao clicar no cartão, Opus e Fable entram em medium, onde esses modelos já rendem o melhor; high, xhigh, max e Ultracode só quando você escolhe o esforço.

**Ultracode** é o sexto degrau do esforço, depois do max, como no seletor do próprio app: escolhido para uma tarefa, ela roda em xhigh com fluxos de trabalho orquestrados. Por baixo, o Ultracode é uma chave da sessão que só o `/effort` altera; o Maestro a liga ou desliga antes de cada tarefa na conversa, só quando o estado precisa mudar, e essas linhas não aparecem na conversa. Agentes em paralelo não usam fluxos de trabalho, então lá o Ultracode vira xhigh. Se o Ultracode não estiver disponível (exige "dynamic workflows" ligado em /config), a tarefa segue em xhigh e um aviso explica.

O rodapé mostra em frase o que está acontecendo, por exemplo "Respondendo com Opus 5.5, esforço high" e, depois, "Última resposta com Opus 5.5, esforço high".

### Rodar em

A linha "Rodar em" define onde a tarefa roda, com uma frase explicando o modo escolhido:

- **Automático** (padrão): se a conversa está livre, a tarefa roda nela; se está ocupada, vira um agente em paralelo, sem interromper a tarefa atual.
- **Esta conversa**: sempre na conversa principal, com o modelo e o esforço escolhidos só para aquele turno.
- **Agente paralelo**: sempre um agente em segundo plano, e a conversa fica livre.

**Cópia isolada** aparece quando a próxima tarefa vai para um agente paralelo. Ligada, o agente trabalha numa cópia separada do repositório (um `git worktree`, numa pasta e branch próprios) em vez da sua pasta. Assim dois agentes, ou um agente e você, não sobrescrevem os mesmos arquivos ao mesmo tempo. Se o agente não mudar nada, a cópia é descartada; se mudar, as alterações ficam no branch dela para você revisar e juntar.

### Lista de tarefas

A barra mostra só a tarefa mais recente (as que estão rodando vêm primeiro; durante a contagem de envio ela some se faltar altura, para não apertar os espaçamentos), com modelo, esforço, tempo e o passo atual. Logo abaixo, **Ver todas as tarefas** abre a lista completa, com a conversa principal e os agentes paralelos, uma linha cada; se não couber, ela é paginada. Clicar num título abre os detalhes, que mostram a atividade completa e permitem falar com um agente sem pará-lo; **Voltar** retorna à lista e, de novo, à barra. **Parar** encerra um agente, **✕** tira uma tarefa encerrada da lista e **Limpar concluídas** tira todas de uma vez. Quando um agente termina, o resultado também chega à conversa principal.

### Outros controles

- **Confirmar envio** (em janelas largas) ou `/maestro confirmar`: liga ou desliga a contenção antes do envio.
- **Recolher** ou `/maestro`: esconde e mostra a barra.
- `/maestro status`: diagnóstico (superfície, tamanho da barra, se o campo é observável).
- `/maestro calibrar`: roda 13 tarefas de referência, do trivial ao muito difícil, pela heurística e pelo Haiku, e mostra uma tabela com o modelo esperado e o sugerido. Use para conferir se as sugestões chegam a Opus e Fable.
- `/maestro-run <tarefa>`: despacha um agente direto, sem passar pela contenção.

## Como funciona por baixo

- A sugestão local é uma heurística (pistas em português e inglês, tamanho da descrição, arquivos citados) e roda sem custo. Ajuste em `hooks/recommend.ts`; o catálogo de modelos fica em `hooks/models.ts`.
- **Na conversa**, modelo e esforço são trocados só nas requisições daquele turno (hook `turn.step`). O modelo padrão da sessão não muda.
- **Agente paralelo** usa tipos `maestro:<modelo>-<esforço>[-wt]`, registrados ao abrir a sessão e escondidos do modelo principal. Os agentes herdam o modo de permissão da sessão e leem o CLAUDE.md e o AGENTS.md do repositório.
- Destino e confirmação ficam salvos entre sessões.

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
