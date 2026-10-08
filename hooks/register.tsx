import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register, RenderElement } from 'claude-code'

import type { Action, Choice, Effort, LastRun, Mode, ModelId, Suggestion, Task } from '../types'
import { effortMeter, modelCards, modelPill } from './art'
import { EFFORT_HINT, MODELS, agentType, fitEffort, model } from './models'
import { AI_PROMPT, parseAi, recommend } from './recommend'

type $ = EngineInterface

const draftA = atom({ plugin: 'maestro', key: 'draft' } as const, '')
const suggestionA = atom({ plugin: 'maestro', key: 'suggestion' } as const, null)
const choiceA = atom({ plugin: 'maestro', key: 'choice' } as const, {
  model: 'sonnet',
  effort: 'medium',
  isOverride: false,
  isolated: false,
})
const tasksA = atom({ plugin: 'maestro', key: 'tasks' } as const, [])
const viewA = atom({ plugin: 'maestro', key: 'view' } as const, '')
const nowA = atom({ plugin: 'maestro', key: 'now' } as const, 0)
const aiBusyA = atom({ plugin: 'maestro', key: 'aiBusy' } as const, false)
const modeA = atom({ plugin: 'maestro', key: 'mode' } as const, 'here')
const collapsedA = atom({ plugin: 'maestro', key: 'collapsed' } as const, false)
const lastRunA = atom({ plugin: 'maestro', key: 'lastRun' } as const, null)

const AGENT_PROMPT = `You are a software engineering agent dispatched from the Maestro panel to work in the user's repository on one task.
Work autonomously with the tools you have: read before you edit, keep changes minimal and consistent with the codebase conventions (follow CLAUDE.md / AGENTS.md when present), and verify your work by running the project's tests, linters or build when they exist.
Do not commit, push or open pull requests unless the task asks for it. Never run destructive commands (rm -rf, git reset --hard, dropping data) unless the task explicitly asks.
If the task is ambiguous, take the most reasonable reading and state the assumption in your report.
Finish with a short report in the same language the task was written in: what you changed (files), how you verified it, and what is left open or risky.`

// Escolha aplicada a cada turno da conversa principal (modo "nesta conversa").
const turnChoice = new Map<string, { model: ModelId; effort: Effort }>()
let pendingHere: { text: string; model: ModelId; effort: Effort } | null = null
// Ações que chegam antes de o spawn devolver o agentId.
const early = new Map<string, Action[]>()

const uid = () => Math.random().toString(36).slice(2, 10)

function titleOf(prompt: string): string {
  const first = prompt.trim().split('\n')[0] ?? ''
  return first.length > 80 ? first.slice(0, 79) + '…' : first
}

function clip(s: string, n: number): string {
  const one = s.replace(/\s+/g, ' ').trim()
  return one.length > n ? one.slice(0, Math.max(1, n - 1)) + '…' : one
}

function fmtDur(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000))
  const m = Math.floor(s / 60)
  const h = Math.floor(m / 60)
  const pad = (x: number) => String(x).padStart(2, '0')
  return h > 0 ? `${h}h${pad(m % 60)}` : m > 0 ? `${m}m${pad(s % 60)}s` : `${s}s`
}

function fmtTok(n?: number): string {
  if (n === undefined) return '0'
  return n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n)
}

function describeTool(e: Record<string, unknown>): string {
  const tool = String(e.tool)
  const s = (k: string) => (typeof e[k] === 'string' ? (e[k] as string) : '')
  const short = (p: string) => p.split('/').slice(-2).join('/')
  switch (tool) {
    case 'Read':
      return `Lendo ${short(s('file_path'))}`
    case 'Write':
      return `Criando ${short(s('file_path'))}`
    case 'Edit':
    case 'NotebookEdit':
      return `Editando ${short(s('file_path') || s('notebook_path'))}`
    case 'Bash':
      return `$ ${s('command')}`
    case 'Grep':
      return `Buscando "${s('pattern')}"`
    case 'Glob':
      return `Listando ${s('pattern')}`
    case 'WebFetch':
      return `Abrindo ${s('url')}`
    case 'WebSearch':
      return `Pesquisando ${s('query')}`
    case 'Agent':
      return `Subagente: ${s('description')}`
    case 'TodoWrite':
    case 'TaskCreate':
    case 'TaskUpdate':
      return 'Atualizando o plano'
    default:
      return tool.startsWith('mcp__') ? tool.replace(/^mcp__/, '').replace('__', ': ') : tool
  }
}

// Envios feitos pela pessoa: terminal, app desktop (SDK) e Remote Control (bridge).
const isPerson = (kind?: string) => kind === undefined || kind === 'composer' || kind === 'sdk' || kind === 'bridge'

const isLive = (t: Task) => t.status === 'running' || t.status === 'starting'

async function setDraft($: $, text: string) {
  const trimmed = text.trim()
  if (trimmed.startsWith('/')) return
  await update($, draftA, () => text)
  const s = recommend(trimmed)
  await update($, suggestionA, () => s)
  if (!s) {
    await update($, choiceA, c => (trimmed ? c : { ...c, isOverride: false }))
    return
  }
  await update($, choiceA, c => (c.isOverride ? c : { ...c, model: s.model, effort: s.effort }))
}

async function patchTask($: $, id: string, fn: (t: Task) => Task) {
  await update($, tasksA, list => list.map(t => (t.id === id ? fn(t) : t)))
}

async function refreshStatus($: $) {
  const tasks = await read($, tasksA)
  const running = tasks.filter(isLive).length
  const last = await read($, lastRunA)
  const parts: string[] = []
  if (last) parts.push(`${last.isLive ? 'respondendo com' : 'último turno'}: ${model(last.model).name} · ${last.effort}`)
  if (running > 0) parts.push(`${running} agente${running > 1 ? 's' : ''} em paralelo`)
  $.ui.status(parts.length ? `◆ ${parts.join('  ·  ')}` : undefined)
}

async function dispatch($: $, prompt: string, choice: Choice): Promise<Task> {
  const effort = fitEffort(choice.model, choice.effort)
  const task: Task = {
    id: uid(),
    prompt,
    title: titleOf(prompt),
    model: choice.model,
    effort,
    isolated: choice.isolated,
    status: 'starting',
    startedAt: Date.now(),
    tools: 0,
    actions: [],
  }
  await update($, tasksA, list => [task, ...list].slice(0, 60))
  await refreshStatus($)

  try {
    const r = await $.agent.spawn({
      prompt,
      description: clip(task.title, 40),
      subagentType: `maestro:${agentType(choice.model, effort, choice.isolated)}`,
    })
    if (r.deny !== undefined) {
      await patchTask($, task.id, t => ({ ...t, status: 'error', error: r.deny, endedAt: Date.now() }))
    } else {
      const agentId = r.agentId
      const pending = agentId ? (early.get(agentId) ?? []) : []
      if (agentId) early.delete(agentId)
      await patchTask($, task.id, t => ({
        ...t,
        agentId,
        actualModel: r.model,
        status: t.status === 'starting' ? 'running' : t.status,
        actions: [...pending, ...t.actions].slice(-80),
        tools: t.tools + pending.length,
      }))
    }
  } catch (err) {
    await patchTask($, task.id, t => ({
      ...t,
      status: 'error',
      error: err instanceof Error ? err.message : String(err),
      endedAt: Date.now(),
    }))
  }
  await refreshStatus($)
  return task
}

async function stopTask($: $, task: Task) {
  if (task.agentId) {
    try {
      await $.tool.call({ tool: 'TaskStop', task_id: task.agentId })
    } catch {
      // o agente pode já ter terminado
    }
  }
  await patchTask($, task.id, t => ({ ...t, status: 'stopped', endedAt: Date.now() }))
  await refreshStatus($)
}

async function sendToTask($: $, task: Task, message: string) {
  if (!task.agentId || !message.trim()) return
  const r = await $.tool.call({
    tool: 'SendMessage',
    to: task.agentId,
    summary: clip(message, 40),
    message,
  })
  if (r.deny !== undefined || r.isError) {
    $.ui.toast(`Maestro: não consegui enviar (${clip(r.deny ?? r.text ?? 'erro', 80)})`)
    return
  }
  await patchTask($, task.id, t => ({
    ...t,
    status: 'running',
    endedAt: undefined,
    actions: [...t.actions, { id: uid(), text: `Você: ${clip(message, 120)}`, state: 'ok' as const }].slice(-80),
  }))
  await refreshStatus($)
}

async function askHaiku($: $) {
  const text = (await read($, draftA)).trim()
  const base = recommend(text)
  if (!base) return
  await update($, aiBusyA, () => true)
  try {
    const r = await $.model.complete({
      model: 'haiku',
      prompt: AI_PROMPT(text),
      effort: 'low',
      maxTokens: 300,
      timeoutMs: 45000,
    })
    const s = r.isAnswered ? parseAi(r.text, base) : null
    if (s) {
      await update($, suggestionA, () => s)
      await update($, choiceA, c => ({ ...c, model: s.model, effort: s.effort, isOverride: false }))
    } else {
      $.ui.toast('Maestro: o Haiku não respondeu em formato válido; mantive a sugestão local')
    }
  } finally {
    await update($, aiBusyA, () => false)
  }
}

async function setMode($: $, mode: Mode) {
  await update($, modeA, () => mode)
  await $.store.set('mode', mode)
}

async function setCollapsed($: $, collapsed: boolean) {
  await update($, collapsedA, () => collapsed)
  await $.store.set('collapsed', collapsed)
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: 'maestro',
      description: 'Mostra ou recolhe a barra do Maestro (modelo e esforço por tarefa)',
    })
    await $.command.register({
      name: 'maestro-run',
      description: 'Despacha a tarefa como agente paralelo, com o modelo e esforço sugeridos',
      argumentHint: '<tarefa>',
    })

    const savedMode = await $.store.get('mode')
    if (savedMode === 'here' || savedMode === 'agent') await update($, modeA, () => savedMode)
    const savedCollapsed = await $.store.get('collapsed')
    if (typeof savedCollapsed === 'boolean') await update($, collapsedA, () => savedCollapsed)

    for (const m of MODELS) {
      for (const effort of m.efforts) {
        for (const isolated of [false, true]) {
          try {
            await $.agent.register({
              name: agentType(m.id, effort, isolated),
              description: `Maestro: ${m.name} com esforço ${effort}${isolated ? ' em worktree isolada' : ''}`,
              prompt: AGENT_PROMPT,
              model: m.id,
              effort,
              background: true,
              ...(isolated ? { isolation: 'worktree' as const } : {}),
            })
          } catch {
            // um modelo indisponível nesta conta não impede os outros
          }
        }
      }
    }

    $.clock.every(1000, () => {
      void (async () => {
        const tasks = await read($, tasksA)
        if (tasks.some(isLive)) await update($, nowA, () => Date.now())
      })()
    })

    // Reserva ao prompt.edit: onde o campo não emite edições (app desktop), lê o rascunho.
    let lastSeen = ''
    $.clock.every(500, () => {
      void (async () => {
        if (await read($, collapsedA)) return
        const box = await $.prompt.read()
        if (box.text === lastSeen) return
        lastSeen = box.text
        if (box.text !== (await read($, draftA))) await setDraft($, box.text)
      })().catch(() => undefined)
    })

    // Rede de segurança: agentes que terminaram ou foram parados por fora da barra.
    $.clock.every(4000, () => {
      void (async () => {
        const tasks = await read($, tasksA)
        const live = tasks.filter(t => t.status === 'running' && t.agentId)
        if (live.length === 0) return
        const list = await $.agent.list()
        for (const t of live) {
          const info = list.find(a => a.id === t.agentId)
          if (info && (info.status === 'failed' || info.status === 'killed')) {
            await patchTask($, t.id, x => ({
              ...x,
              status: info.status === 'failed' ? 'error' : 'stopped',
              endedAt: x.endedAt ?? Date.now(),
            }))
          }
        }
        await refreshStatus($)
      })()
    })

    await update($, nowA, () => Date.now())
    return next(e)
  })

  // Os tipos maestro:* são da barra; o modelo principal não os vê.
  on('agent.offer', ($, e, next) => (e.agent.startsWith('maestro:') ? { isOffered: false } : next(e))).catch(
    ($, e, next) => next(e),
  )

  on('command.run', { command: 'maestro' }, async $ => {
    const collapsed = await read($, collapsedA)
    await setCollapsed($, !collapsed)
    await update($, viewA, () => '')
    return { text: collapsed ? 'Maestro aberto acima do campo de mensagem.' : 'Maestro recolhido. /maestro abre de novo.' }
  })

  on('command.run', { command: 'maestro-run' }, async ($, e) => {
    const prompt = e.args.trim()
    if (!prompt) return { text: 'Uso: /maestro-run <tarefa>' }
    const s = recommend(prompt)
    const choice: Choice = {
      model: s?.model ?? 'sonnet',
      effort: s?.effort ?? 'medium',
      isOverride: false,
      isolated: (await read($, choiceA)).isolated,
    }
    await dispatch($, prompt, choice)
    await setCollapsed($, false)
    return { text: `Agente em paralelo: ${model(choice.model).name} · ${choice.effort}.` }
  })

  // O campo nativo de mensagem é o campo da tarefa: cada edição atualiza a sugestão.
  on('prompt.edit', async ($, e, next) => {
    const r = await next(e)
    void setDraft($, r.text).catch(() => undefined)
    return r
  }).catch(($, e, next) => next(e))

  on('prompt.submit', async ($, e, next) => {
    const text = e.text.trim()
    if (!isPerson(e.origin?.kind) || !text || text.startsWith('/')) return next(e)

    const mode = await read($, modeA)
    const stored = await read($, choiceA)
    // Recalcula a partir do texto enviado: um colar seguido de Enter chega antes da barra se atualizar.
    const fresh = recommend(text)
    const choice: Choice =
      stored.isOverride || !fresh ? stored : { ...stored, model: fresh.model, effort: fresh.effort }
    const hasChoice = fresh !== null || stored.isOverride

    await update($, draftA, () => '')
    await update($, suggestionA, () => null)
    await update($, choiceA, c => ({ ...c, isOverride: false }))

    if (mode === 'agent') {
      void dispatch($, text, choice)
      return { drop: `Enviado ao Maestro: agente ${model(choice.model).name} · ${fitEffort(choice.model, choice.effort)} trabalhando em paralelo.` }
    }

    if (hasChoice) {
      pendingHere = { text, model: choice.model, effort: fitEffort(choice.model, choice.effort) }
    }
    return next(e)
  }).catch(($, e, next) => next(e))

  on('turn.start', async ($, e, next) => {
    let p = pendingHere
    // Avisos de tarefas em segundo plano chegam como turnos com marcação; esses seguem o padrão.
    if (!p && !e.text.trimStart().startsWith('<') && (await read($, modeA)) === 'here') {
      const s = recommend(e.text)
      if (s) p = { text: e.text, model: s.model, effort: s.effort }
    }
    if (p && e.text.includes(p.text.slice(0, 60))) {
      turnChoice.set(e.turnId, { model: p.model, effort: p.effort })
      pendingHere = null
      const run: LastRun = { model: p.model, effort: p.effort, isLive: true }
      await update($, lastRunA, () => run)
      await refreshStatus($)
      $.ui.toast(`◆ Respondendo com ${model(p.model).name} · ${p.effort}`, { timeoutMs: 3000 })
    }
    return next(e)
  })

  on('turn.step', async function* ($, e, next) {
    const c = e.agentId ? undefined : turnChoice.get(e.turnId)
    if (!c) return yield* next(e)
    return yield* next({ ...e, model: model(c.model).fullId, effort: c.effort })
  })

  on('tool.call', async ($, e, next) => {
    const aid = e.agentId
    if (!aid) return next(e)

    const act: Action = { id: e.tool_use_id, text: describeTool(e as unknown as Record<string, unknown>), state: 'run' }
    let tracked = false
    try {
      const tasks = await read($, tasksA)
      const task = tasks.find(t => t.agentId === aid)
      if (task) {
        tracked = true
        await patchTask($, task.id, t => ({
          ...t,
          status: t.status === 'stopped' ? t.status : 'running',
          endedAt: t.status === 'stopped' ? t.endedAt : undefined,
          tools: t.tools + 1,
          actions: [...t.actions, act].slice(-80),
        }))
      } else if (tasks.some(t => t.status === 'starting')) {
        tracked = true
        early.set(aid, [...(early.get(aid) ?? []), act].slice(-80))
      }
    } catch {
      // só observa
    }

    const res = await next(e)

    if (tracked) {
      try {
        const state: Action['state'] = res.deny !== undefined || res.isError ? 'err' : 'ok'
        const buffered = early.get(aid)
        if (buffered) early.set(aid, buffered.map(a => (a.id === act.id ? { ...a, state } : a)))
        await update($, tasksA, list =>
          list.map(t =>
            t.agentId === aid ? { ...t, actions: t.actions.map(a => (a.id === act.id ? { ...a, state } : a)) } : t,
          ),
        )
      } catch {
        // só observa
      }
    }
    return res
  }).catch(($, e, next) => next(e))

  on('turn.complete', async ($, e, next) => {
    const aid = e.agentId
    if (!aid) {
      const c = turnChoice.get(e.turnId)
      if (c) {
        turnChoice.delete(e.turnId)
        await update($, lastRunA, () => ({ model: c.model, effort: c.effort, isLive: false }))
        await refreshStatus($)
      }
      return next(e)
    }
    try {
      const tasks = await read($, tasksA)
      const task = tasks.find(t => t.agentId === aid)
      if (task && task.status !== 'stopped') {
        const status: Task['status'] = e.reason === 'answer' ? 'done' : e.reason === 'aborted' ? 'stopped' : 'error'
        await patchTask($, task.id, t => ({
          ...t,
          status,
          answer: e.answer || t.answer,
          error: e.reason === 'refusal' ? 'O modelo recusou a tarefa' : e.reason === 'error' ? 'Erro de API' : undefined,
          endedAt: Date.now(),
          tokensIn:
            (t.tokensIn ?? 0) +
            (e.usage?.input_tokens ?? 0) +
            (e.usage?.cache_read_input_tokens ?? 0) +
            (e.usage?.cache_creation_input_tokens ?? 0),
          tokensOut: (t.tokensOut ?? 0) + (e.usage?.output_tokens ?? 0),
          actualModel: e.usage?.model ?? t.actualModel,
        }))
        const icon = status === 'done' ? '✓' : status === 'stopped' ? '■' : '✕'
        $.ui.toast(`${icon} ${model(task.model).name}: ${clip(task.title, 60)}`)
        await refreshStatus($)
      }
    } catch {
      // só observa
    }
    return next(e)
  })

  // ── A barra acima do campo de mensagem ────────────────────────────────
  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (e.props.hasSurvey) return next(e)

    const width = e.props.bodyColumns || e.viewport?.columns || 100
    const isDesktop = e.surface === 'desktop'
    const { Box, Text, Button } = $.ui.resolve(e)
    const Svg = e.surface === 'desktop' ? $.ui.resolve(e).Svg : undefined
    const Markdown = $.ui.resolve(e).Markdown
    const Input = e.surface === 'terminal' || e.surface === 'desktop' ? $.ui.resolve(e).Input : undefined

    const tasks = await read($, tasksA)
    const now = Math.max(await read($, nowA), Date.now())
    const view = await read($, viewA)
    const collapsed = await read($, collapsedA)
    const mode = await read($, modeA)
    const draft = await read($, draftA)
    const suggestion: Suggestion | null = await read($, suggestionA)
    const choice: Choice = await read($, choiceA)
    const aiBusy = await read($, aiBusyA)
    const sel = model(choice.model)
    const effort = fitEffort(choice.model, choice.effort)
    const running = tasks.filter(isLive)
    const hasDraft = draft.trim().length > 0
    const elapsed = (t: Task) => fmtDur((t.endedAt ?? now) - t.startedAt)

    const badge = (id: ModelId, key: string): RenderElement => {
      const m = model(id)
      return Svg ? (
        <Svg key={key} source={modelPill(m.name, m.color)} alt={m.name} />
      ) : (
        <Text backgroundColor={m.color} color="#ffffff" bold>
          {` ${m.name} `}
        </Text>
      )
    }

    const statusDot = (t: Task): RenderElement => (
      <Text color={t.status === 'done' ? 'success' : t.status === 'error' ? 'error' : t.status === 'stopped' ? 'warning' : model(t.model).color}>
        {t.status === 'done' ? '✓' : t.status === 'error' ? '✕' : t.status === 'stopped' ? '■' : '●'}
      </Text>
    )

    // ── Recolhido: uma linha só ─────────────────────────────────────────
    if (collapsed) {
      return (
        <Box flexDirection="row" gap={1} alignItems="center">
          <Text color="claude" bold>◆ Maestro</Text>
          {badge(choice.model, 'pill-c')}
          <Text dimColor>
            {effort} · {mode === 'here' ? 'nesta conversa' : 'agente paralelo'}
            {running.length ? ` · ${running.length} rodando` : ''}
          </Text>
          <Button key="expand" label="Abrir" plain dimColor onPress={() => setCollapsed($, false)} />
        </Box>
      )
    }

    // ── Detalhe de um agente ────────────────────────────────────────────
    const focused = view ? tasks.find(t => t.id === view) : undefined
    if (focused) {
      const t = focused
      const m = model(t.model)
      const live = isLive(t)
      const rows = Math.max(4, Math.min(14, (e.props.maxRows || 24) - 12))
      return (
        <Box flexDirection="column" gap={1} paddingX={1}>
          <Box flexDirection="row" gap={1} alignItems="center">
            <Button key="back" label="← Voltar" onPress={() => update($, viewA, () => '')} />
            {badge(t.model, 'pill-d')}
            <Text dimColor>
              esforço {t.effort}
              {t.isolated ? ' · worktree' : ''} · {elapsed(t)} · {t.tools} ferramentas
              {t.tokensOut !== undefined ? ` · ${fmtTok(t.tokensIn)} in / ${fmtTok(t.tokensOut)} out` : ''}
            </Text>
            <Box flexGrow={1} />
            {live && <Button key="stop" label="Parar agente" onPress={() => stopTask($, t)} />}
          </Box>
          <Box flexDirection="column" borderStyle="round" borderColor={m.color} paddingX={1}>
            <Text bold wrap="wrap">{clip(t.prompt, 400)}</Text>
            <Box flexDirection="column" marginTop={1}>
              {t.actions.length === 0 && <Text dimColor>{live ? 'Analisando a tarefa…' : 'Nenhuma ferramenta usada.'}</Text>}
              {t.actions.slice(-rows).map(a => (
                <Text wrap="truncate-end" color={a.state === 'err' ? 'error' : a.state === 'run' ? m.color : undefined} dimColor={a.state === 'ok'}>
                  {a.state === 'run' ? '▸ ' : a.state === 'ok' ? '✓ ' : '✕ '}
                  {a.text}
                </Text>
              ))}
            </Box>
          </Box>
          {t.error && <Text color="error">{t.error}</Text>}
          {t.answer && (
            <Box flexDirection="column" borderStyle="round" borderDimColor paddingX={1}>
              <Text bold color="success">Relatório</Text>
              <Markdown key="answer" text={t.answer} />
            </Box>
          )}
          {t.agentId && Input && (
            <Input
              key={`msg-${t.id}`}
              label="Falar com o agente "
              placeholder={live ? 'corrija o rumo sem parar o agente' : 'peça um ajuste ou uma continuação'}
              submitLabel="enviar"
              onSubmit={v => sendToTask($, t, v)}
            />
          )}
        </Box>
      )
    }

    // ── Barra completa ──────────────────────────────────────────────────
    const pickModel = (id: ModelId) =>
      update($, choiceA, c => ({
        ...c,
        model: id,
        effort: suggestion && suggestion.model === id ? suggestion.effort : fitEffort(id, c.effort),
        isOverride: true,
      }))
    const pickEffort = (ef: Effort) => update($, choiceA, c => ({ ...c, effort: ef, isOverride: true }))
    const resetChoice = () =>
      update($, choiceA, c => (suggestion ? { ...c, model: suggestion.model, effort: suggestion.effort, isOverride: false } : { ...c, isOverride: false }))

    const sugM = suggestion ? model(suggestion.model) : undefined
    const visibleTasks = tasks.slice(0, 4)

    const headline: RenderElement = sugM ? (
      <Box flexDirection="row" gap={1} alignItems="center">
        <Text dimColor>{suggestion?.source === 'haiku' ? 'O Haiku sugere' : 'Sugestão'}</Text>
        {badge(suggestion!.model, 'pill-s')}
        <Text bold>{suggestion!.effort}</Text>
        <Text dimColor wrap="truncate-end">{suggestion!.reasons.join(' · ')}</Text>
        {suggestion!.planOnly && <Text color="planMode">· parece só planejamento</Text>}
      </Box>
    ) : (
      <Text dimColor wrap="truncate-end">
        {hasDraft
          ? 'Continue descrevendo a tarefa…'
          : mode === 'here'
            ? 'Escreva a tarefa no campo abaixo: eu sugiro o modelo e o esforço, e o próximo turno roda com eles.'
            : 'Escreva a tarefa no campo abaixo: ao enviar, um agente com o modelo escolhido assume em paralelo.'}
      </Text>
    )

    return (
      <Box flexDirection="column" paddingX={1} gap={1}>
        {/* Cabeçalho: marca, sugestão e modo */}
        <Box flexDirection="row" gap={2} alignItems="center">
          <Text color="claude" bold>◆ Maestro</Text>
          <Box flexGrow={1} flexShrink={1}>
            {headline}
          </Box>
          <Box flexDirection="row" gap={1}>
            <Button
              key="mode-here"
              label="Nesta conversa"
              variant={mode === 'here' ? 'primary' : undefined}
              dimColor={mode !== 'here'}
              onPress={() => setMode($, 'here')}
            />
            <Button
              key="mode-agent"
              label="Agente paralelo"
              variant={mode === 'agent' ? 'primary' : undefined}
              dimColor={mode !== 'agent'}
              onPress={() => setMode($, 'agent')}
            />
            <Button key="collapse" label="Recolher" role="dismiss" dimColor onPress={() => setCollapsed($, true)} />
          </Box>
        </Box>

        {/* Modelos */}
        {Svg ? (
          <Svg
            key="cards"
            source={modelCards({ selected: choice.model, suggestion, width: Math.round(width * 7.6) })}
            alt={`Modelos: ${MODELS.map(m => m.name).join(', ')}. Selecionado: ${sel.name}.`}
          />
        ) : (
          <Box flexDirection="column">
            {MODELS.map(m => {
              const fit = suggestion?.fits[m.id]
              const barW = 10
              const filled = fit === undefined ? 0 : Math.round((fit / 100) * barW)
              const isSel = choice.model === m.id
              return (
                <Box flexDirection="row" gap={1}>
                  <Text color={m.color} bold={isSel}>{isSel ? '▶' : ' '} {m.name.padEnd(10)}</Text>
                  <Text color={m.color}>{'━'.repeat(filled)}</Text>
                  <Text dimColor>{'━'.repeat(barW - filled)}</Text>
                  <Text dimColor>{(fit === undefined ? '' : `${fit}%`).padStart(4)}  {'$'.repeat(m.cost).padEnd(4)}</Text>
                  <Text dimColor={!isSel} wrap="truncate-end">
                    {m.tagline}
                    {width >= 110 ? ` · ${m.bestFor}` : ''}
                    {suggestion?.model === m.id ? '  ◀ sugerido' : ''}
                  </Text>
                </Box>
              )
            })}
          </Box>
        )}

        {/* Seleção: modelo e esforço */}
        <Box flexDirection="row" gap={3} alignItems="center" flexWrap="wrap">
          <Box flexDirection="row" gap={1} alignItems="center">
            <Text dimColor>Modelo</Text>
            {MODELS.map((m, i) => (
              <Box flexDirection="row" alignItems="center">
                <Text color={m.color}>● </Text>
                <Button
                  key={`m-${m.id}`}
                  label={m.name}
                  hotkey={String(i + 1)}
                  variant={choice.model === m.id ? 'primary' : undefined}
                  dimColor={choice.model !== m.id}
                  onPress={() => pickModel(m.id)}
                />
              </Box>
            ))}
          </Box>
          <Box flexDirection="row" gap={1} alignItems="center">
            <Text dimColor>Esforço</Text>
            {Svg && <Svg key="meter" source={effortMeter(effort, sel.color)} alt={`Esforço ${effort}`} />}
            {sel.efforts.map(ef => (
              <Button
                key={`e-${ef}`}
                label={ef}
                variant={effort === ef ? 'primary' : undefined}
                dimColor={effort !== ef}
                onPress={() => pickEffort(ef)}
              />
            ))}
          </Box>
        </Box>

        {/* Linha de ação */}
        <Box flexDirection="row" gap={2} alignItems="center">
          <Text>
            <Text dimColor>{mode === 'here' ? 'Próximo turno: ' : 'Próximo agente: '}</Text>
            <Text color={sel.color} bold>{sel.name}</Text>
            <Text bold> · {effort}</Text>
            <Text dimColor>  {EFFORT_HINT[effort]}</Text>
            {sel.note && choice.model === 'fable' ? <Text color="warning">  ({sel.note})</Text> : ''}
            {!suggestion && !choice.isOverride && mode === 'here' ? <Text dimColor>  (sem tarefa: vale o padrão da sessão)</Text> : ''}
          </Text>
          <Box flexGrow={1} />
          {choice.isOverride && suggestion && (
            <Button key="reset" label="Voltar à sugestão" dimColor onPress={resetChoice} />
          )}
          {hasDraft && (
            <Button
              key="ai"
              label={aiBusy ? 'Consultando…' : 'Segunda opinião (Haiku)'}
              dimColor
              onPress={() => (aiBusy ? undefined : askHaiku($))}
            />
          )}
          {mode === 'agent' && (
            <Button
              key="iso"
              label={choice.isolated ? 'Worktree isolada ✓' : 'Worktree isolada'}
              variant={choice.isolated ? 'primary' : undefined}
              dimColor={!choice.isolated}
              onPress={() => update($, choiceA, c => ({ ...c, isolated: !c.isolated }))}
            />
          )}
          <Text dimColor>{isDesktop ? '' : 'Enter envia'}</Text>
        </Box>

        {/* Agentes */}
        {visibleTasks.length > 0 && (
          <Box flexDirection="column" borderStyle="round" borderDimColor paddingX={1}>
            <Box flexDirection="row" gap={1}>
              <Text bold>Agentes</Text>
              <Text dimColor>
                {running.length} rodando · {tasks.filter(t => t.status === 'done').length} concluídos
              </Text>
            </Box>
            {visibleTasks.map(t => {
              const last = t.actions[t.actions.length - 1]
              const detail = isLive(t)
                ? last
                  ? last.text
                  : 'analisando a tarefa…'
                : t.error
                  ? t.error
                  : t.answer
                    ? clip(t.answer, 200)
                    : t.status === 'stopped'
                      ? 'parado'
                      : ''
              return (
                <Box key={`t-${t.id}`} flexDirection="row" gap={1} alignItems="center" marginTop={1}>
                  {statusDot(t)}
                  {badge(t.model, `pill-${t.id}`)}
                  <Box width={7}>
                    <Text dimColor>{t.effort}</Text>
                  </Box>
                  <Box width={7}>
                    <Text dimColor>{elapsed(t)}</Text>
                  </Box>
                  <Box flexDirection="column" flexGrow={1} flexShrink={1}>
                    <Text wrap="truncate-end" bold>{t.title}</Text>
                    <Text wrap="truncate-end" dimColor color={t.error ? 'error' : undefined}>
                      {detail}
                    </Text>
                  </Box>
                  <Button key={`v-${t.id}`} label="Detalhes" dimColor onPress={() => update($, viewA, () => t.id)} />
                  {isLive(t) ? (
                    <Button key={`s-${t.id}`} label="Parar" dimColor onPress={() => stopTask($, t)} />
                  ) : (
                    <Button
                      key={`r-${t.id}`}
                      label="Dispensar"
                      dimColor
                      onPress={() => update($, tasksA, list => list.filter(x => x.id !== t.id))}
                    />
                  )}
                </Box>
              )
            })}
            {tasks.length > visibleTasks.length && <Text dimColor>+ {tasks.length - visibleTasks.length} anteriores</Text>}
          </Box>
        )}
      </Box>
    )
  })
}
