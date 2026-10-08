import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { Action, Choice, Effort, ModelId, Suggestion, Task } from '../types'
import { MODELS, agentType, fitEffort, model } from './models'
import { AI_PROMPT, parseAi, recommend } from './recommend'

const PANE = 'maestro'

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

const AGENT_PROMPT = `You are a software engineering agent dispatched from the Maestro panel to work in the user's repository on one task.
Work autonomously with the tools you have: read before you edit, keep changes minimal and consistent with the codebase conventions (follow CLAUDE.md / AGENTS.md when present), and verify your work by running the project's tests, linters or build when they exist.
Do not commit, push or open pull requests unless the task asks for it. Never run destructive commands (rm -rf, git reset --hard, dropping data) unless the task explicitly asks.
If the task is ambiguous, take the most reasonable reading and state the assumption in your report.
Finish with a short report in the same language the task was written in: what you changed (files), how you verified it, and what is left open or risky.`

type $ = EngineInterface

// Ações que chegam antes de o spawn devolver o agentId (corrida rara).
const early = new Map<string, Action[]>()
let lastHint = ''

const uid = () => Math.random().toString(36).slice(2, 10)

function titleOf(prompt: string): string {
  const first = prompt.trim().split('\n')[0] ?? ''
  return first.length > 70 ? first.slice(0, 69) + '…' : first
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
  return h > 0 ? `${h}:${pad(m % 60)}:${pad(s % 60)}` : `${pad(m)}:${pad(s % 60)}`
}

function fmtTok(n?: number): string {
  if (n === undefined) return ''
  return n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n)
}

function describeTool(e: Record<string, unknown>): string {
  const tool = String(e.tool)
  const s = (k: string) => (typeof e[k] === 'string' ? (e[k] as string) : '')
  const short = (p: string) => p.split('/').slice(-2).join('/')
  switch (tool) {
    case 'Read':
    case 'Write':
    case 'Edit':
    case 'NotebookEdit':
      return `${tool} ${short(s('file_path') || s('notebook_path'))}`
    case 'Bash':
      return `$ ${s('command')}`
    case 'Grep':
      return `Grep "${s('pattern')}"`
    case 'Glob':
      return `Glob ${s('pattern')}`
    case 'WebFetch':
      return `WebFetch ${s('url')}`
    case 'WebSearch':
      return `WebSearch ${s('query')}`
    case 'Agent':
      return `Agent: ${s('description')}`
    case 'TodoWrite':
    case 'TaskCreate':
    case 'TaskUpdate':
      return `${tool} (plano de tarefas)`
    default:
      return tool.startsWith('mcp__') ? tool.replace(/^mcp__/, '').replace('__', ': ') : tool
  }
}

async function setDraft($: $, text: string) {
  await update($, draftA, () => text)
  const s = recommend(text)
  await update($, suggestionA, () => s)
  if (s) {
    await update($, choiceA, c => (c.isOverride ? c : { ...c, model: s.model, effort: s.effort }))
  }
}

async function patchTask($: $, id: string, fn: (t: Task) => Task) {
  await update($, tasksA, list => list.map(t => (t.id === id ? fn(t) : t)))
}

async function refreshStatus($: $) {
  const tasks = await read($, tasksA)
  const running = tasks.filter(t => t.status === 'running' || t.status === 'starting').length
  const parts: string[] = []
  if (running > 0) parts.push(`maestro: ${running} agente${running > 1 ? 's' : ''} rodando`)
  if (lastHint) parts.push(lastHint)
  $.ui.status(parts.length ? parts.join(' · ') : undefined)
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
  if (!task.agentId) return
  try {
    await $.tool.call({ tool: 'TaskStop', task_id: task.agentId })
  } catch {
    // o agente pode já ter terminado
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
    $.ui.toast(`maestro: não consegui enviar (${clip(r.deny ?? r.text ?? 'erro', 80)})`)
    return
  }
  await patchTask($, task.id, t => ({
    ...t,
    status: 'running',
    endedAt: undefined,
    actions: [...t.actions, { id: uid(), text: `você: ${clip(message, 120)}`, state: 'ok' as const }].slice(-80),
  }))
  await refreshStatus($)
}

async function askHaiku($: $) {
  const text = await read($, draftA)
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
      $.ui.toast('maestro: o Haiku não respondeu em formato válido; mantive a heurística')
    }
  } finally {
    await update($, aiBusyA, () => false)
  }
}

async function runDraft($: $, text?: string) {
  const prompt = (text ?? (await read($, draftA))).trim()
  if (!prompt) {
    $.ui.toast('maestro: escreva a tarefa primeiro')
    return
  }
  const choice = await read($, choiceA)
  await update($, draftA, () => '')
  await update($, suggestionA, () => null)
  await update($, choiceA, c => ({ ...c, isOverride: false }))
  await dispatch($, prompt, choice)
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: 'maestro',
      description: 'Painel de modelos e agentes: sugere modelo e esforço por tarefa e mostra os agentes trabalhando',
      argumentHint: '[tarefa]',
    })
    await $.command.register({
      name: 'maestro-run',
      description: 'Despacha a tarefa direto com o modelo e esforço sugeridos',
      argumentHint: '<tarefa>',
    })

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
        if (tasks.some(t => t.status === 'running' || t.status === 'starting')) {
          await update($, nowA, () => Date.now())
        }
      })()
    })

    // Rede de segurança: pega agentes que terminaram ou foram parados por fora do painel.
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

  // Os tipos maestro:* são do painel; o modelo principal não os vê.
  on('agent.offer', ($, e, next) => (e.agent.startsWith('maestro:') ? { isOffered: false } : next(e))).catch(($, e, next) =>
    next(e),
  )

  on('command.run', { command: 'maestro' }, async ($, e) => {
    if (e.args.trim()) await setDraft($, e.args.trim())
    await update($, viewA, () => '')
    await $.ui.open({ id: PANE, title: 'Maestro', focus: true, rows: 34, columns: 96 })
    return { text: 'Painel do Maestro aberto.' }
  })

  on('command.run', { command: 'maestro-run' }, async ($, e) => {
    const prompt = e.args.trim()
    if (!prompt) return { text: 'Uso: /maestro-run <tarefa>' }
    const s = recommend(prompt)
    const choice: Choice = {
      model: s?.model ?? 'sonnet',
      effort: s?.effort ?? 'medium',
      isOverride: false,
      isolated: false,
    }
    await dispatch($, prompt, choice)
    await $.ui.open({ id: PANE, title: 'Maestro', rows: 34, columns: 96 })
    return { text: `Despachado para ${model(choice.model).name} · ${choice.effort}. Acompanhe no painel /maestro.` }
  })

  // Sugestão discreta para o que você digita na sessão principal.
  on('prompt.submit', async ($, e, next) => {
    try {
      if (e.origin.kind === 'composer' && !e.text.trim().startsWith('/')) {
        const s = recommend(e.text)
        lastHint = s ? `sugestão p/ esta tarefa: ${model(s.model).name} · ${s.effort}` : ''
        await refreshStatus($)
      }
    } catch {
      // nunca atrapalha o envio
    }
    return next(e)
  }).catch(($, e, next) => next(e))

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
        if (buffered) {
          early.set(aid, buffered.map(a => (a.id === act.id ? { ...a, state } : a)))
        }
        await update($, tasksA, list =>
          list.map(t =>
            t.agentId === aid
              ? { ...t, actions: t.actions.map(a => (a.id === act.id ? { ...a, state } : a)) }
              : t,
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
    if (aid) {
      try {
        const tasks = await read($, tasksA)
        const task = tasks.find(t => t.agentId === aid)
        if (task && task.status !== 'stopped') {
          const status: Task['status'] =
            e.reason === 'answer' ? 'done' : e.reason === 'aborted' ? 'stopped' : 'error'
          await patchTask($, task.id, t => ({
            ...t,
            status,
            answer: e.answer || t.answer,
            error: e.reason === 'refusal' ? 'O modelo recusou a tarefa' : e.reason === 'error' ? 'Erro de API' : undefined,
            endedAt: Date.now(),
            tokensIn: (t.tokensIn ?? 0) + (e.usage?.input_tokens ?? 0) + (e.usage?.cache_read_input_tokens ?? 0) + (e.usage?.cache_creation_input_tokens ?? 0),
            tokensOut: (t.tokensOut ?? 0) + (e.usage?.output_tokens ?? 0),
            actualModel: e.usage?.model ?? t.actualModel,
          }))
          const icon = status === 'done' ? '✓' : status === 'stopped' ? '■' : '✗'
          $.ui.toast(`${icon} ${model(task.model).name}: ${clip(task.title, 60)}`)
          await refreshStatus($)
        }
      } catch {
        // só observa
      }
    }
    return next(e)
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const width = e.props.bodyColumns || e.viewport?.columns || 90
    const room = Math.max(12, e.props.scroll?.bodyRows || (e.viewport?.rows ?? 40) - 2)
    const tasks = await read($, tasksA)
    const now = Math.max(await read($, nowA), Date.now())
    const view = await read($, viewA)

    if (e.surface === 'mobile') {
      const { Box, Text } = $.ui.resolve(e)
      return (
        <Box flexDirection="column">
          <Text bold>Maestro</Text>
          {tasks.slice(0, 10).map(t => (
            <Text color={model(t.model).color}>
              {statusIcon(t)} {model(t.model).name} · {t.effort} · {t.title}
            </Text>
          ))}
        </Box>
      )
    }

    const { Box, Text, Button, Input, Markdown } = $.ui.resolve(e)
    const elapsed = (t: Task) => fmtDur((t.endedAt ?? now) - t.startedAt)
    const running = tasks.filter(t => t.status === 'running' || t.status === 'starting').length
    const finished = tasks.filter(t => t.status === 'done').length

    // ── Detalhe de um agente ──────────────────────────────────────────
    const focused = view ? tasks.find(t => t.id === view) : undefined
    if (focused) {
      const t = focused
      const m = model(t.model)
      const isLive = t.status === 'running' || t.status === 'starting'
      const showActions = Math.max(4, Math.min(30, room - 18))
      return (
        <Box flexDirection="column" gap={1}>
          <Box flexDirection="row" gap={2}>
            <Button key="back" label="← Voltar" onPress={() => update($, viewA, () => '')} />
            {isLive && <Button key="stop" label="Parar" onPress={() => stopTask($, t)} />}
          </Box>
          <Box flexDirection="column">
            <Text bold wrap="truncate-end">{t.title}</Text>
            <Text>
              <Text color={statusColor(t)}>{statusIcon(t)} {statusLabel(t)}</Text>
              <Text dimColor>  ·  </Text>
              <Text color={m.color} bold>{m.name}</Text>
              <Text dimColor> · esforço {t.effort}{t.isolated ? ' · worktree' : ''}  ·  {elapsed(t)}  ·  {t.tools} ferramentas</Text>
              {t.tokensOut !== undefined && <Text dimColor>  ·  {fmtTok(t.tokensIn)} entrada / {fmtTok(t.tokensOut)} saída</Text>}
            </Text>
            {(t.actualModel || t.agentId) && (
              <Text dimColor>
                {t.actualModel ? `modelo efetivo: ${t.actualModel}` : ''}
                {t.agentId ? `${t.actualModel ? '  ·  ' : ''}agente: ${t.agentId}` : ''}
              </Text>
            )}
          </Box>
          <Box flexDirection="column" borderStyle="round" borderDimColor paddingX={1}>
            <Text dimColor>Tarefa</Text>
            <Text wrap="wrap">{clip(t.prompt, 600)}</Text>
          </Box>
          <Box flexDirection="column">
            <Text bold>Atividade</Text>
            {t.actions.length === 0 && <Text dimColor>{isLive ? 'Pensando…' : 'Nenhuma ferramenta usada.'}</Text>}
            {t.actions.slice(-showActions).map(a => (
              <Text wrap="truncate-end" color={a.state === 'err' ? 'error' : undefined} dimColor={a.state === 'ok'}>
                {a.state === 'run' ? '▸' : a.state === 'ok' ? '✓' : '✗'} {a.text}
              </Text>
            ))}
          </Box>
          {t.error && <Text color="error">{t.error}</Text>}
          {t.answer && (
            <Box flexDirection="column" borderStyle="round" borderColor={m.color} paddingX={1}>
              <Text bold>Relatório</Text>
              <Markdown key="answer" text={t.answer} />
            </Box>
          )}
          {t.agentId && (
            <Input
              key={`msg-${t.id}`}
              label="Mensagem p/ o agente: "
              placeholder={isLive ? 'ajuste o rumo sem parar o agente' : 'peça um ajuste ou continuação'}
              submitLabel="enviar"
              onSubmit={v => sendToTask($, t, v)}
            />
          )}
        </Box>
      )
    }

    // ── Painel principal ──────────────────────────────────────────────
    const draft = await read($, draftA)
    const suggestion: Suggestion | null = await read($, suggestionA)
    const choice: Choice = await read($, choiceA)
    const aiBusy = await read($, aiBusyA)
    const sel = model(choice.model)
    const barW = width >= 90 ? 12 : 8

    const pickModel = (id: ModelId) =>
      update($, choiceA, c => ({
        ...c,
        model: id,
        effort: suggestion && suggestion.model === id ? suggestion.effort : fitEffort(id, c.effort),
        isOverride: true,
      }))
    const pickEffort = (ef: Effort) => update($, choiceA, c => ({ ...c, effort: ef, isOverride: true }))

    const listRoom = Math.max(2, Math.floor((room - 22) / 3))

    return (
      <Box flexDirection="column" gap={1}>
        <Box flexDirection="row" justifyContent="space-between">
          <Text>
            <Text bold>Maestro</Text>
            <Text dimColor>  modelo e esforço por tarefa</Text>
          </Text>
          <Text dimColor>
            {running} rodando · {finished} concluída{finished === 1 ? '' : 's'}
          </Text>
        </Box>

        <Box flexDirection="column" borderStyle="round" borderColor={sel.color} paddingX={1}>
          <Input
            key="task"
            label="Tarefa: "
            placeholder="descreva o que o agente deve fazer"
            value={draft}
            submitLabel="executar"
            autoFocus
            onInput={v => setDraft($, v)}
            onSubmit={v => runDraft($, v)}
          />

          {suggestion ? (
            <Box flexDirection="column" marginTop={1}>
              <Text>
                <Text dimColor>Sugestão{suggestion.source === 'haiku' ? ' do Haiku' : ''}: </Text>
                <Text bold color={model(suggestion.model).color}>{model(suggestion.model).name}</Text>
                <Text bold> · {suggestion.effort}</Text>
                {suggestion.planOnly && <Text color="planMode">  · parece só planejamento</Text>}
                {choice.isOverride && <Text color="warning">  (você escolheu outro)</Text>}
              </Text>
              <Text dimColor wrap="truncate-end">  {suggestion.reasons.join(' · ')}</Text>
            </Box>
          ) : (
            <Text dimColor>Digite a tarefa para ver a sugestão de modelo e esforço.</Text>
          )}

          <Box flexDirection="column" marginTop={1}>
            {MODELS.map(m => {
              const fit = suggestion ? suggestion.fits[m.id] : undefined
              const filled = fit === undefined ? 0 : Math.round((fit / 100) * barW)
              const isSel = choice.model === m.id
              const isSug = suggestion?.model === m.id
              return (
                <Box flexDirection="row" gap={1}>
                  <Box width={14}>
                    <Button
                      key={`m-${m.id}`}
                      label={m.name}
                      variant={isSel ? 'primary' : undefined}
                      dimColor={!isSel}
                      onPress={() => pickModel(m.id)}
                    />
                  </Box>
                  <Text color={m.color}>{'█'.repeat(filled)}</Text>
                  <Text dimColor>{'░'.repeat(barW - filled)}</Text>
                  <Box width={5}>
                    <Text dimColor>{fit === undefined ? '' : `${fit}%`}</Text>
                  </Box>
                  <Text dimColor>{'$'.repeat(m.cost).padEnd(4)}</Text>
                  <Text wrap="truncate-end" dimColor={!isSel}>
                    {m.tagline}{width >= 100 ? `: ${m.bestFor}` : ''}
                    {isSug ? ' ◀ sugerido' : ''}
                    {m.note && isSel ? ` (${m.note})` : ''}
                  </Text>
                </Box>
              )
            })}
          </Box>

          <Box flexDirection="row" gap={1} marginTop={1}>
            <Text dimColor>Esforço:</Text>
            {sel.efforts.map(ef => (
              <Button
                key={`e-${ef}`}
                label={ef}
                variant={choice.effort === ef ? 'primary' : undefined}
                dimColor={choice.effort !== ef}
                onPress={() => pickEffort(ef)}
              />
            ))}
          </Box>

          <Box flexDirection="row" gap={2} marginTop={1}>
            <Button
              key="iso"
              label={choice.isolated ? 'Worktree isolada: sim' : 'Worktree isolada: não'}
              dimColor={!choice.isolated}
              onPress={() => update($, choiceA, c => ({ ...c, isolated: !c.isolated }))}
            />
            <Button
              key="ai"
              label={aiBusy ? 'Consultando o Haiku…' : 'Perguntar ao Haiku'}
              dimColor
              onPress={() => (aiBusy ? undefined : askHaiku($))}
            />
            <Button key="run" label={`Executar com ${sel.name} · ${choice.effort}`} variant="primary" onPress={() => runDraft($)} />
          </Box>
        </Box>

        <Box flexDirection="column">
          <Text bold>Agentes</Text>
          {tasks.length === 0 && (
            <Text dimColor>Nenhum agente ainda. Cada tarefa roda em paralelo, no seu próprio modelo e esforço.</Text>
          )}
          {tasks.slice(0, listRoom).map(t => {
            const m = model(t.model)
            const isLive = t.status === 'running' || t.status === 'starting'
            const last = t.actions[t.actions.length - 1]
            const detail = isLive
              ? last
                ? `↳ ${last.text}`
                : '↳ pensando…'
              : t.error
                ? `↳ ${t.error}`
                : t.answer
                  ? `↳ ${t.answer}`
                  : ''
            return (
              <Box key={`t-${t.id}`} flexDirection="column" marginTop={1}>
                <Box flexDirection="row" gap={1}>
                  <Text color={statusColor(t)}>{statusIcon(t)}</Text>
                  <Box width={11}>
                    <Text color={m.color} bold>{m.name}</Text>
                  </Box>
                  <Box width={7}>
                    <Text dimColor>{t.effort}</Text>
                  </Box>
                  <Box width={6}>
                    <Text dimColor>{elapsed(t)}</Text>
                  </Box>
                  <Box width={4}>
                    <Text dimColor>{t.tools}⚒</Text>
                  </Box>
                  <Text wrap="truncate-end">{t.title}</Text>
                </Box>
                <Box flexDirection="row" gap={1} paddingLeft={2}>
                  <Box flexGrow={1}>
                    <Text dimColor wrap="truncate-end" color={t.error ? 'error' : undefined}>
                      {clip(detail, Math.max(20, width - 30))}
                    </Text>
                  </Box>
                  <Button key={`v-${t.id}`} label="Ver" dimColor onPress={() => update($, viewA, () => t.id)} />
                  {isLive ? (
                    <Button key={`s-${t.id}`} label="Parar" dimColor onPress={() => stopTask($, t)} />
                  ) : (
                    <Button
                      key={`r-${t.id}`}
                      label="Remover"
                      dimColor
                      onPress={() => update($, tasksA, list => list.filter(x => x.id !== t.id))}
                    />
                  )}
                </Box>
              </Box>
            )
          })}
          {tasks.length > listRoom && <Text dimColor>+ {tasks.length - listRoom} mais antigos</Text>}
        </Box>
      </Box>
    )
  })
}

function statusIcon(t: Task): string {
  switch (t.status) {
    case 'starting':
      return '○'
    case 'running':
      return '●'
    case 'done':
      return '✓'
    case 'stopped':
      return '■'
    default:
      return '✗'
  }
}

function statusLabel(t: Task): string {
  switch (t.status) {
    case 'starting':
      return 'iniciando'
    case 'running':
      return 'trabalhando'
    case 'done':
      return 'concluído'
    case 'stopped':
      return 'parado'
    default:
      return 'erro'
  }
}

function statusColor(t: Task): string {
  switch (t.status) {
    case 'running':
    case 'starting':
      return 'claude'
    case 'done':
      return 'success'
    case 'stopped':
      return 'warning'
    default:
      return 'error'
  }
}
