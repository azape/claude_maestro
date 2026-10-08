# Maestro

Mod para o Claude Code que acaba com o "tudo no mesmo modelo". Para cada tarefa ele mostra os modelos atuais, sugere modelo e esforço, despacha um agente em segundo plano com essa escolha e deixa você acompanhar cada agente trabalhando, vários ao mesmo tempo na mesma sessão.

## O que tem

- **Painel `/maestro`**: campo da tarefa, sugestão ao vivo enquanto você digita, os quatro modelos (Haiku 5.5, Sonnet 5.5, Opus 5.5, Fable 5.1) com barra de aderência, custo relativo e para que servem, seletor de esforço (low até max, conforme o modelo) e opção de rodar em worktree isolada.
- **Perguntar ao Haiku**: segunda opinião rápida e barata quando a heurística ficar em dúvida.
- **Agentes ao vivo**: cada tarefa vira um agente em background com o seu modelo e esforço. A lista mostra status, tempo, número de ferramentas e o passo atual (`$ npm test`, `Edit src/auth.ts`...). Em **Ver** você tem a atividade completa, o relatório final em Markdown, tokens, e um campo para mandar mensagem ao agente (corrigir o rumo ou pedir continuação). **Parar** encerra o agente.
- **`/maestro-run <tarefa>`**: despacha direto com a sugestão, sem abrir o formulário.
- **Dica na barra de status**: quando você manda uma tarefa na sessão principal, a status line mostra qual modelo e esforço o Maestro escolheria, e quantos agentes estão rodando.

## Como funciona por baixo

Na abertura da sessão o mod registra um tipo de agente por combinação `maestro:<modelo>-<esforço>[-wt]`, cada um com `model` e `effort` fixos (e `isolation: worktree` na variante `-wt`). Esses tipos ficam escondidos do modelo principal; só o painel os usa. Despachar é um `$.agent.spawn` desse tipo, e o acompanhamento vem dos eventos `tool.call` e `turn.complete` de cada agente. Os agentes herdam o modo de permissão da sessão e leem o CLAUDE.md / AGENTS.md do repo.

A sugestão é uma heurística local (pistas em português e inglês, tamanho da descrição, arquivos citados) que roda a cada tecla, sem custo. Ajuste as regras em `hooks/recommend.ts` e o catálogo em `hooks/models.ts`.

## Instalar

Requer Claude Code 2.1.294 ou mais novo (mods com function hooks).

Rodar a partir da pasta, só nesta sessão:

```
claude --plugin-dir ~/.claude/mods/maestro
```

Deixar sempre ligado: em `~/.claude/settings.json`

```json
{ "env": { "CLAUDE_CODE_PLUGIN_DIRS": "~/.claude/mods/maestro" } }
```

Compartilhar com o time: suba esta pasta como repositório no GitHub (o `.claude-plugin/marketplace.json` já está aqui) e cada pessoa instala com:

```
/plugin install maestro --marketplace <owner>/<repo>
```

Responda `y` para adicionar o marketplace e escolha o escopo de usuário.

## Desenvolvimento

```
claude plugin validate .
claude plugin test .
```
