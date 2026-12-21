<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/logo-dark.svg">
    <img src="assets/logo-light.svg" alt="Maestro, an Azape product" width="420">
  </picture>
</p>

<p align="center"><b>English</b> · <a href="README.pt-BR.md">Português (Brasil)</a></p>

# Azape Maestro

Azape Maestro (Maestro, for short) is a visual, interactive mod for [Claude Code](https://claude.com/claude-code) that picks the right model and effort for each task, lets you correct it before it runs, and shows everything that is in progress. Built by Tiago Hintz at [Azape](https://azape.co). Open source under the [MIT license](LICENSE).

The interface is in Brazilian Portuguese.

## The problem and the goal

Most people leave Claude Code on a single model: either the strongest one for everything (expensive and slow for a commit or a rename), or the cheapest one for everything (and the hard task comes out weak). Switching by hand on every message is tedious, and nobody remembers to do it.

Maestro solves this without taking control away from you:

- **Suggests** a model and effort for each message, with the reason, from a local heuristic plus a second opinion from Haiku.
- **Holds the message for 15 seconds** so you can accept, change or cancel. Nothing runs on a model you did not see.
- **Runs where it makes sense**: in the conversation, or as a parallel agent (optionally in a separate copy of the repository, a git worktree), without blocking the conversation.
- **Shows what matters**: every model as a card, the tasks in progress, the current step, the estimated cost and a one-line summary of each finished task.
- **Saves money**: with Haiku Support, the strong model reasons and edits, and a Haiku helper does the bulk reading (logs, many files, tickets), which is most of the tokens.

## Project status

Current version: see `.claude-plugin/plugin.json` and the [CHANGELOG](CHANGELOG.md) (in Portuguese), which lists the behavior changes of each version since 0.5.0. The git history has one commit per version, from 0.1 on, each tagged `vX.Y.Z`.

## How to use it

The band appears on its own when the session opens. Type the task in the normal message field and send it:

1. **Maestro holds the message** and shows the suggestion with its reason. Haiku refines the choice in a second or two.
2. **15-second countdown**: if you do nothing, the task runs with the suggested model and effort. Changing the model or effort pauses the countdown and the button becomes "Enviar" (send). "Cancelar" discards it.
3. If you already picked a model and effort on the band before sending, the message goes straight through, with no countdown.

Short replies ("yes, go ahead") skip the countdown and go straight to the conversation, on the session model. Messages with attachments are not held either (the attachment would be lost on resend), but they already run with the suggested model and effort, and a notice says which. If you picked a model or effort by hand on the band, that choice applies to the next message, even a short one. The choice follows the message even if it waits in the queue behind another task. In headless mode (`claude -p`, scripts, orchestrators) Maestro never holds a message.

Where the message field is visible to the mod, the suggestion also appears while you type; even so, sending goes through the countdown unless you picked something by hand on the band. `/maestro status` lists the latest messages, where they came from and what Maestro did with each one, to understand why a message went straight through.

### Models and effort

Each model is a card with its color, cost and fit for the task. In the desktop app the whole card is clickable and highlights on hover (after one click, the arrow keys and Enter also work). In the terminal, the name on the card is the button. All four models (Haiku 5.5, Sonnet 5.6, Opus 5.6 and Fable 5.2) accept the five effort levels: low, medium, high, xhigh and max. In automatic suggestions, and when you click a card, Opus and Fable start at medium, where these models already perform best; high, xhigh, max and Ultracode only when you choose the effort yourself.

**Ultracode** turns on orchestrated workflows for the task and combines with any effort level, as in Claude Code itself ("Effort stays"): Fable at high with Ultracode runs at high, with workflows on. The button sits next to the levels and shows ✓ when on; changing the level does not turn it off. Under the hood, Ultracode is a session switch that only `/effort` changes; Maestro turns it on or off before each task in the conversation, only when the state needs to change, and those lines do not show in the conversation. Parallel agents (including Worktree) do not use workflows: there the task runs without Ultracode, at the chosen effort, and a notice says so. If Ultracode is not available (it needs "dynamic workflows" on in /config and a session model that accepts it), the task runs without it, at the chosen effort, and a notice explains why.

### Haiku Support

The **Apoio Haiku** button, on the right of the effort row, appears when the model is Sonnet, Opus or Fable. When on, the task runs as a pair: the chosen model reasons, decides and edits, and delegates the bulk reading to a Haiku 5.5 helper (scanning the code, reading many files or logs, querying Jira, Slack, a database or documentation, summarizing). Haiku 5.5 costs US$ 0.10 per million input tokens, against US$ 4 for Opus 5.6, and most of a task's tokens are reading.

- The suggestion already decides whether to turn support on: the heuristic looks for signs of heavy reading (logs, tickets, "all the", several services, investigate, review) and Haiku weighs in along with the model. A focused task goes without support; a pure lookup goes entirely to Haiku.
- The helper is the `azape-maestro:apoio` agent: Haiku 5.5, low effort, no permission to edit files. The task carries a note asking the model to delegate; in the conversation, the message shows without the note.
- In the task list, the task gets a "+ Haiku" badge and each call to the helper shows as "Haiku: ..." in the current step. The details show the estimated cost, what it would have cost without support and how many tokens went to Haiku.
- For a parallel agent the note goes along; if the agent cannot call other agents, it carries on alone.

### Dueto mode: one model plans, another executes

The **♫ Dueto** button, in the band header, turns on the two-phase mode. The whole card changes tone (pink outline, a pink-tinted background in the desktop app, and the brand becomes "◆◆ Maestro Dueto") and gains the **Fases** (phases) row:

- **1 Plano** (plan): a stronger model investigates the task without changing anything and ends with a complete plan (context and findings, steps, how to validate, risks).
- **2 Execução** (execution): a cheaper model executes the plan.

The suggestion now carries both phases, for example Opus at high for the plan and Sonnet at medium for the execution; Haiku can adjust the pair. Clicking "1 Plano" or "2 Execução" picks which phase the cards and the effort row adjust. Simple tasks run directly, with no plan, and the **Sem plano** / **Com plano** button switches that by hand. Ultracode applies to the execution; Haiku Support applies to both phases.

The plan and the context always reach whoever executes:

- **In the conversation**, both phases run in the same conversation. When the plan is done, the execution is held with the countdown ("Executar o plano"), already on the phase 2 model, so you can review the plan. On execution, the phase 2 model comes in with the plan and the whole investigation right above it. A short message from you at that moment ("go ahead, but skip step 3") goes along as a note to the execution. **Cancelar** leaves the plan in the conversation and executes nothing.
- **If the plan stops on a question**, your reply in the conversation goes back to the planning model, which continues where it stopped.
- **As a parallel agent**, the planning agent finishes and Maestro immediately dispatches an execution agent, which receives the task and the whole plan (it did not see the investigation, so the plan is written to be self-contained). With Worktree, only the execution runs in the isolated copy.

In the list, each phase shows as its own task ("Plano · ..." and "Execução · ..."), with its model, time and cost, and `/maestro relatorio` shows the average cost of plans and executions. The mode is kept across sessions. Messages with attachments go straight through, in a single phase.

### Cost and summaries

Each finished task gets a one-line summary written by Haiku, shown in the list, in the details and in the agent-finished notice. The details show the cost estimated from API prices (in `hooks/models.ts`); the full list shows the cost of each finished task. `/maestro relatorio` groups the last 300 tasks by model, with and without support: how many, how many finished, average time, average cost and the savings from support. Subscriptions bill differently; use the numbers to compare models with each other.

The footer says in words what is happening, for example "Respondendo com Opus 5.6, esforço high" (answering with Opus 5.6, effort high) and, afterwards, "Última resposta com Opus 5.6, esforço high" (last answer with ...).

### Where it runs

The "Rodar em" (run in) row sets where the task runs, with a sentence explaining the chosen mode:

- **Automático** (automatic, default): if the conversation is free, the task runs in it; if it is busy, it becomes a parallel agent, without interrupting the current task.
- **Esta conversa** (this conversation): always in the main conversation, with the chosen model and effort for that turn only.
- **Agente paralelo** (parallel agent): always a background agent, and the conversation stays free.

**Worktree** always sits to the right of "Rodar em". When on, the task runs as a parallel agent in a separate copy of the repository (a `git worktree`, in its own folder and branch) instead of your folder, in any mode, because the main conversation does not run in a worktree. That way two agents, or an agent and you, do not overwrite the same files at the same time. If the agent changes nothing, the copy is discarded; if it does, the changes stay on its branch for you to review and merge. It applies per task: after sending, it turns off.

### Task list

The band shows only the latest task (running ones first; during the send countdown it hides if there is not enough height, to keep the spacing), with model, effort, time and the current step. Right below, **Ver todas as tarefas** (see all tasks) opens the full list, with the main conversation and the parallel agents, one line each; if it does not fit, it is paged. Clicking a title opens the details. For a parallel agent, the **Atividade** (activity) tab shows the tools and a status line (what is running now and for how long; with no change for 2 minutes, a warning that it may be stuck), and the **Saída** (output) tab shows the last text it wrote, with ↑ and ↓ to scroll. Activity is read from the agent's conversation every 3 seconds.

When a parallel agent needs a decision from you, it ends with "Pergunta para você: ..." (question for you) and the task becomes **waiting for you**: it moves to the top with a yellow "?" and the **Responder** (reply) button, and the reply you send from the details makes the agent continue where it stopped. In the details, the question uses the whole box, with each option on its own line; if it is long, **↑** and **↓** scroll the text and **Ver inteira** (see all) writes it in full into the conversation. From the details you can also talk to the agent without stopping it; **Voltar** (back) returns to the list and then to the band. **Parar** (stop) ends an agent, **✕** removes a finished task from the list and **Limpar concluídas** (clear finished) removes all of them at once. When an agent finishes, the result also reaches the main conversation.

### Other controls

- **Confirmar envio** (confirm send, in wide windows) or `/maestro confirmar`: turns the hold before sending on or off, for the current session only.
- **▾ Minimizar** (minimize) or `/maestro`: hides and shows the band (minimized, it becomes one row with the "▴ Abrir" button).
- `/maestro status`: diagnostics (surface, band size, whether the message field is observable, latest messages).
- `/maestro diario`: the last 40 lines of the diagnostic log (see [Data and privacy](#data-and-privacy)). It helps explain why a message went through without a hold or ran on another model.
- `/maestro voz`: turns voice mode on or off by hand (see [Voice mode](#voice-mode)).
- `/maestro calibrar`: runs the reference tasks in `hooks/calibration.ts`, from trivial to very hard, through the heuristic and through Haiku, and shows the expected model and support against the suggested ones.
- `/maestro relatorio`: cost, time and completion of finished tasks, per model, with and without support.
- `/maestro-run <task>`: dispatches an agent directly, without the hold.

## How it works under the hood

- The local suggestion is a heuristic (cues in Portuguese and English, length of the description, files mentioned) and costs nothing to run. Tune it in `hooks/recommend.ts`; the model catalog is in `hooks/models.ts`.
- **In the conversation**, model and effort are switched only on the requests of that turn (the `turn.step` hook). The session's default model does not change. The model is requested by its family alias (`haiku`, `sonnet`, `opus`, `fable`), which Claude Code resolves to the newest version, so a release such as Fable 5.2 works without changing the mod (the catalog in `hooks/models.ts` only provides names and prices).
- Choices waiting for their turn live in the session state, so they survive a reload of the mod. In the desktop app the session opens without a screen; once the band has appeared once, Maestro holds the first message you type in new sessions; messages from scripts and `claude -p` are never held. If the band does not appear within 45 seconds, the task runs with the suggestion.
- **Parallel agents** use the types `azape-maestro:<model>-<effort>[-wt]`, registered when the session opens and hidden from the main model. Agents inherit the session's permission mode and read the repository's CLAUDE.md and AGENTS.md.
- The "run in" choice is kept across sessions. The hold before sending always starts on; turning it off applies to the current session only.

## What the mod does inside Claude Code

Everything Maestro does goes through Claude Code's own mod interface, in your session, with your permissions. Each part below answers one question the plugin directory asks about mods.

### What it gives the agents it starts

- **Parallel task agents** (`azape-maestro:<model>-<effort>`, and `-wt` for an isolated worktree): your task text, as you sent it, plus fixed instructions in English (work in the repository, follow CLAUDE.md and AGENTS.md, do not commit, push or run destructive commands unless the task asks, finish with a short report, and end with "Pergunta para você:" when a decision is yours). In Dueto mode the execution agent also gets the plan text the planning agent wrote. Nothing else from the conversation goes to them.
- **The Haiku helper** (`azape-maestro:apoio`): only the request the main model writes for it, plus fixed instructions to read and never change files.
- **Permission mode.** Every agent is registered with `permissionMode: 'default'`, written as fixed text, with no hooks and no MCP server of its own. Their permission prompts reach you as any agent's do; Maestro never answers one.

### What it puts in the prompts it submits

Maestro submits a prompt only when it re-sends a task you sent and it held, as your message (`$.prompt.submit` with `asUser`):

- The text you typed, unchanged.
- With Haiku Support on, one fixed paragraph asking the model to delegate bulk reading to the `azape-maestro:apoio` helper.
- In Dueto mode: in the plan phase, one fixed paragraph asking for investigation only and a complete plan; in the execution phase, "Execução do plano: <your task>", one fixed paragraph asking for the plan above to be executed and, if you wrote one, your note.

The conversation shows your message without Maestro's paragraphs. Nothing read from files, settings or other sessions goes into these prompts.

### Which commands it runs, and when

One: `/effort ultracode` or `/effort ultracode off`, only right before a task in the conversation, and only when the Ultracode state you picked differs from the session's. It runs no other command.

### Which tools it calls itself, and when

Two, and only when you press a button in the band. `SendMessage` delivers what you type in "Responder ao agente" or "Falar com o agente" to that agent. `TaskStop` stops an agent when you press Parar. Maestro calls no tool on its own.

### What it sends, and where

- **To Haiku, through your own Claude session:** the text of the task you sent (up to about 10,000 characters), to suggest a model and effort; the request and result of each finished task, to write its one-line summary; and, with `/maestro calibrar`, the sample tasks in `hooks/calibration.ts`. These go as `$.model.complete` calls under your account, like any other message to Claude.
- **To the agents it starts:** what the first section lists.
- **Nowhere else.** The mod makes no network call, has no server and no telemetry.

### What its hooks see and change

- `prompt.submit`: holds a task you sent so you can confirm it, and re-sends it as above. Short replies, slash commands, messages from other sources and voice-mode messages pass through unchanged.
- `turn.step`: sets the model and effort you picked on the requests of that turn only. The session's default does not change.
- `agent.offer`: keeps the `azape-maestro:*` agent types out of the main model's list, except the Haiku helper, so the model does not start Maestro's agents by itself. It changes nothing else.
- `agent.spawn` and `tool.call`: only observe, to show each agent's activity in the band; each returns `next(e)` with the event unchanged and never answers a permission.
- `prompt.edit` and `prompt.change`: only observe the message box, to show a suggestion while you type and to recognize dictation; both pass the event on unchanged.
- `command.run`: answers Maestro's own commands, `/maestro` and `/maestro-run`, and no other.
- `ui.render`: draws the band above the message box, the task cards, and Maestro's own command output. It never draws or answers a permission prompt or an AskUserQuestion.
- `session.start`, `turn.start`, `turn.complete`, `ui.message`: keep the task list, the cost and the diagnostic log.

### What it reads

The messages of the agents it dispatched (to show their activity and output), one key of Claude Code's settings (`ultracode`, read by key, so the rest of your settings, including `env`, is never read), the session's surfaces (to know whether there is a screen to hold a message on), and the box where you type. It reads no files, no environment variables and no credentials.

### Voice mode

When a message arrives spoken (an audio attachment, a voice or dictation block on the message, a voice note in the app's context, or, in the terminal, a box filled by dictation without a key typed), Maestro gets out of the way for ten minutes, renewed with each spoken message: no hold, no model change, no Dueto and no parallel agent, so the conversation flows and nothing is read aloud twice. The band says so. `/maestro voz` turns this on or off by hand.

## Data and privacy

Maestro runs entirely on your machine, inside Claude Code, and talks to no server of its own or of any third party. What it does with your data:

- **Haiku through your own session.** To suggest a model and effort, the text of the task you sent (up to about 10,000 characters; the beginning and the end when longer) goes to Haiku 5.5 through your Claude session, under the same account and the same data terms as any other message you send to Claude. In the same way, Haiku receives the request and the result of each finished task to write its one-line summary, and `/maestro calibrar` sends the sample tasks in `hooks/calibration.ts`. None of this goes through any other service.
- **Diagnostic log with the beginning of your messages.** Maestro keeps, in Claude Code's storage for the plugin on your machine, each session start, each message sent with its first 40 characters, the model requested and the model used on each turn, and hook errors. It keeps only the last 800 lines; `/maestro diario` shows them. Maestro writes no files of its own.
- **Preferences and cost history.** In the same storage: the "run in" mode, whether Dueto is on, whether the band has appeared in an earlier session, and the last 300 finished tasks for `/maestro relatorio`: model, effort, time, tokens and estimated cost, without the task text.
- **Nothing goes to third parties.** There is no telemetry, no analytics and no network call made by the mod.

## Install

Requires Claude Code 2.1.294 or newer (validated up to 2.1.329). Maestro is a mod for the Claude Code band: it does not run in claude.ai chat or Cowork.

**From this repository's marketplace.** In a Claude Code session:

```
/plugin install azape-maestro --marketplace azape/claude_maestro
```

To update later: `claude plugin update azape-maestro@azape-mods`.

**From the zip.** Download the latest `azape-maestro-X.Y.Z.zip` from [Releases](https://github.com/azape/claude_maestro/releases/latest) and run:

```
mkdir -p ~/.azape/mods/maestro
unzip -o azape-maestro-X.Y.Z.zip -d ~/.azape/mods/maestro
mkdir -p ~/.claude/skills
ln -sfn ~/.azape/mods/maestro ~/.claude/skills/maestro
```

Every new session loads the mod on its own. To update, unzip the new zip over it, in the same folder.

**Straight from the repository**, if you will work on the code:

```
git clone https://github.com/azape/claude_maestro.git ~/Documents/DESENV/claude_maestro
mkdir -p ~/.claude/skills
ln -sfn ~/Documents/DESENV/claude_maestro ~/.claude/skills/maestro
```

To check that it loaded: open a session; the band appears above the message field and `/maestro status` shows the version.

## Diagnostics

`/maestro status` shows the version, the surface, the state of the hold and the latest messages. `/maestro diario` shows the last lines of the diagnostic log (see [Data and privacy](#data-and-privacy)), which records each session, message, turn (model requested and model used) and hook error.

## Development

Layout:

```
.claude-plugin/   plugin.json and marketplace.json
hooks/            hooks.json and the module (register.tsx), model catalog, heuristic, calibration
types/            shared types (index.d.ts) and the state contract (state.d.ts)
tests/            tests (claude plugin test)
assets/           logo and icon
.github/          workflow that builds the zip
```

```
claude plugin validate .
claude plugin test .
```

The model catalog, with names, ids and prices, is in `hooks/models.ts`; the local suggestion rules in `hooks/recommend.ts`; the calibration reference tasks in `hooks/calibration.ts` (`/maestro calibrar`).

## Building the zip and releasing a version

GitHub Actions builds the zip on its own (`.github/workflows/build.yml`):

- On every push to `main` and on pull requests, the workflow checks that `CHANGELOG.md` has the version in `plugin.json` and builds `azape-maestro-X.Y.Z.zip` as a run artifact.
- On every push to `main`, if the version in `plugin.json` has no release yet, the workflow creates the `vX.Y.Z` tag and a GitHub Release with the zip attached and notes taken from the CHANGELOG. Promoting a new version to `main` is all it takes to publish it.

To release: bump the version in `.claude-plugin/plugin.json` and in the `VERSION` constant in `hooks/register.tsx`, and write the entry in `CHANGELOG.md`. Changes move up by pull request in the order task branch, `desenv`, `staging` and `main`. When the new version reaches `main`, the release is published automatically.

In Anthropic's plugin directory, the listing follows `main`: after the first release, each new version is checked by the directory and goes live according to the publish setting in the portal.

To build the zip locally, run the `zip` command from the "Gerar o zip" step in `.github/workflows/build.yml`; it lists every file that goes into the plugin.

## Contributing

Pull requests are welcome against the `desenv` branch. See [CONTRIBUTING.md](CONTRIBUTING.md).

## License

[MIT](LICENSE). Copyright (c) 2026 Tiago Hintz, [Azape](https://azape.co).
