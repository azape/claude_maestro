# Maestro

Mod para o Claude Code que acaba com o "tudo no mesmo modelo". Uma barra fixa acima do campo de mensagem sugere modelo e esforço para cada tarefa enquanto você digita, e você decide se ela roda nesta conversa ou como agente em paralelo.

## Como usar

Escreva a tarefa no campo de mensagem normal. A barra acompanha o que você digita e mostra:

- **Sugestão** com o motivo (ex.: "Opus 5.5 · high · Refatoração mexe em vários pontos").
- **Cartões dos modelos** (Haiku 5.5, Sonnet 5.5, Opus 5.5, Fable 5.1) com cor, custo e aderência à tarefa.
- **Modelo e esforço** em botões. Clique para trocar; "Voltar à sugestão" desfaz. Com a barra em foco, as teclas 1 a 4 escolhem o modelo.
- **Segunda opinião (Haiku)** quando a sugestão parecer duvidosa.

Ao apertar Enter, vale o modo escolhido no canto da barra:

- **Nesta conversa**: o turno roda aqui mesmo, com o modelo e o esforço escolhidos. A barra de status mostra com qual modelo a resposta está sendo gerada.
- **Agente paralelo**: a tarefa vira um agente em segundo plano e o campo fica livre para a próxima. Cada agente aparece na barra com cor, tempo e passo atual. Em **Detalhes** você vê a atividade completa e o relatório, e pode falar com o agente sem pará-lo. Ligue **Worktree isolada** quando várias tarefas mexerem no mesmo repositório.

`/maestro` recolhe ou abre a barra. `/maestro-run <tarefa>` despacha um agente direto, sem passar pelo campo.

## Como funciona por baixo

- A sugestão é uma heurística local (pistas em português e inglês, tamanho da descrição, arquivos citados) que roda a cada tecla, sem custo. Ajuste em `hooks/recommend.ts`; o catálogo de modelos fica em `hooks/models.ts`.
- **Nesta conversa** troca modelo e esforço só das requisições daquele turno (hook `turn.step`). O modelo padrão da sessão não muda.
- **Agente paralelo** usa tipos de agente `maestro:<modelo>-<esforço>[-wt]`, registrados na abertura da sessão e escondidos do modelo principal. Os agentes herdam o modo de permissão da sessão e leem o CLAUDE.md / AGENTS.md do repo.
- Modo e barra recolhida ficam salvos entre sessões.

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
