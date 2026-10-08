import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register, RenderElement } from 'claude-code'

import type { Action, Choice, Effort, LastRun, Mode, ModelId, Suggestion, Task } from '../types'
import { effortMeter, modelCards, modelPill } from './art'
import { EFFORT_HINT, MODELS, agentType, family, fitEffort, model } from './models'
import { AI_PROMPT, parseAi, recommend } from './recommend'
import { clip, describeTool, fmtDur, fmtTok, isLive, isPerson, isTaskText, resolveRoute, titleOf, uid } from './util'

type $ = EngineInterface

const VERSION = '0.3.0'
const COUNTDOWN = 6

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
const modeA = atom({ plugin: 'maestro', key: 'mode' } as const, 'auto')
const collapsedA = atom({ plugin: 'maestro', key: 'collapsed' } as const, false)
const lastRunA = atom({ plugin: 'maestro', key: 'lastRun' } as const, null)
const heldA = atom({ plugin: 'maestro', key: 'held' } as const, null)
const confirmA = atom({ plugin: 'maestro', key: 'confirm' } as const, true)
const cardsA = atom({ plugin: 'maestro', key: 'cards' } as const, false)
const mainBusyA = atom({ plugin: 'maestro', key: 'mainBusy' } as const, false)

const AGENT_PROMPT = `You are a software engineering agent dispatched from the Maestro panel to work in the user's repository on one task.
Work autonomously with the tools you have: read before you edit, keep changes minimal and consistent with the codebase conventions (follow CLAUDE.md / AGENTS.md when present), and verify your work by running the project's tests, linters or build when they exist.
Do not commit, push or open pull requests unless the task asks for it. Never run destructive commands (rm -rf, git reset --hard, dropping data) unless the task explicitly asks.
If the task is ambiguous, take the most reasonable reading and state the assumption in your report.
Finish with a short report in the same language the task was written in: what you changed (files), how you verified it, and what is left open or risky.`

// Estado que só vive enquanto o módulo está carregado.
type Pending = { model: ModelId; effort: Effort; at: number }
let pendingMain: Pending | null = null
const turnChoice = new Map<string, { model: ModelId; effort: Effort }>()
const turnText = new Map<string, string>()
const early = new Map<string, Action[]>()
let currentMain: string | null = null
let observedDraft = false
let bandRenders = 0
let lastBand: { surface: string; maxRows: number; cols: number; at: number } | null = null

// ── Ações ────────────────────────────────────────────────────────────────

async function patchTask($: $, id: string, fn: (t: Task) => Task) {
  await update($, tasksA, list => list.map(t => (t.id === id ? fn(t) : t)))
}

async function refreshStatus($: $) {
  const tasks = await read($, tasksA)
  const agents = tasks.filter(t => t.kind === 'agent' && isLive(t)).length
  const main = tasks.find(t => t.id === currentMain)
  const last = await read($, lastRunA)
  const parts: string[] = []
  if (main) parts.push(`conversa: ${model(main.model).name} · ${main.effort}`)
  else if (last) parts.push(`último turno: ${model(last.model).name} · ${last.effort}`)
  if (agents > 0) parts.push(`${agents} agente${agents > 1 ? 's' : ''} em paralelo`)
  $.ui.status(parts.length ? `◆ ${parts.join('  ·  ')}` : undefined)
}

async function resetDraft($: $) {
  await update($, draftA, () => '')
  await update($, suggestionA, () => null)
  await update($, choiceA, c => ({ ...c, isOverride: false }))
}

async function setDraft($: $, text: string) {
  const trimmed = text.trim()
  if (trimmed.startsWith('/')) return
  if (trimmed) observedDraft = true
  await update($, draftA, () => text)
  const s = recommend(trimmed)
  await update($, suggestionA, () => s)
  if (!s) {
    if (!trimmed) await update($, choiceA, c => ({ ...c, isOverride: false }))
    return
  }
  await update($, choiceA, c => (c.isOverride ? c : { ...c, model: s.model, effort: s.effort }))
}

async function dispatchAgent($: $, prompt: string, choice: Choice): Promise<void> {
  const effort = fitEffort(choice.model, choice.effort)
  const task: Task = {
    id: uid(),
    kind: 'agent',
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
}

// Envia de verdade: na conversa (se livre) ou como agente paralelo, conforme o modo.
async function launch($: $, text: string, choice: Choice): Promise<'main' | 'agent'> {
  const mode = await read($, modeA)
  const busy = await read($, mainBusyA)
  const route = resolveRoute(mode, busy)
  const effort = fitEffort(choice.model, choice.effort)
  if (route === 'agent') {
    await dispatchAgent($, text, { ...choice, effort })
    return 'agent'
  }
  pendingMain = { model: choice.model, effort, at: Date.now() }
  try {
    await $.prompt.submit({ text, asUser: true })
  } catch (err) {
    pendingMain = null
    $.ui.toast(`Maestro: não consegui enviar à conversa (${clip(err instanceof Error ? err.message : String(err), 80)})`)
  }
  return 'main'
}

async function fireHeld($: $, id: string) {
  const h = await read($, heldA)
  if (!h || h.id !== id) return
  await update($, heldA, () => null)
  const choice = await read($, choiceA)
  await resetDraft($)
  await launch($, h.text, choice)
}

async function cancelHeld($: $) {
  const h = await read($, heldA)
  if (!h) return
  await update($, heldA, () => null)
  await resetDraft($)
  try {
    // No terminal devolve o texto ao campo; no app desktop o campo é do app e isto é recusado.
    await $.prompt.fill({ text: h.text, mode: 'replace' })
  } catch {
    // sem campo para receber o texto
  }
}

async function pauseHeld($: $) {
  await update($, heldA, h => (h ? { ...h, paused: true, secondsLeft: null } : h))
}

async function refineHeld($: $, id: string, text: string, base: Suggestion | null) {
  try {
    if (base) {
      const r = await $.model.complete({
        model: 'haiku',
        prompt: AI_PROMPT(text),
        effort: 'low',
        maxTokens: 300,
        timeoutMs: 9000,
      })
      const s = r.isAnswered ? parseAi(r.text, base) : null
      const cur = await read($, heldA)
      if (s && cur && cur.id === id) {
        await update($, suggestionA, () => s)
        await update($, choiceA, c => (c.isOverride ? c : { ...c, model: s.model, effort: s.effort }))
      }
    }
  } catch {
    // sem o Haiku, vale a sugestão local
  }
  await update($, heldA, h =>
    h && h.id === id ? { ...h, thinking: false, secondsLeft: h.paused ? null : COUNTDOWN } : h,
  )
}

async function holdTask($: $, text: string) {
  const base = recommend(text)
  const id = uid()
  await update($, heldA, () => ({ id, text, thinking: true, paused: false, secondsLeft: null }))
  await update($, draftA, () => text)
  await update($, suggestionA, () => base)
  if (base) await update($, choiceA, c => ({ ...c, model: base.model, effort: base.effort, isOverride: false }))
  void refineHeld($, id, text, base)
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

async function stopTask($: $, task: Task) {
  if (task.kind === 'agent' && task.agentId) {
    try {
      await $.tool.call({ tool: 'TaskStop', task_id: task.agentId })
    } catch {
      // o agente pode já ter terminado
    }
  }
  await patchTask($, task.id, t => ({ ...t, status: 'stopped', endedAt: Date.now() }))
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

async function setConfirm($: $, on: boolean) {
  await update($, confirmA, () => on)
  await $.store.set('confirm', on)
}

async function hasBand($: $): Promise<boolean> {
  try {
    const s = await $.session.surfaces()
    return s.length === 0 || s.includes('terminal') || s.includes('desktop')
  } catch {
    return true
  }
}

async function registerMainTask($: $, turnId: string, fam: ModelId | undefined, effort: unknown) {
  const text = turnText.get(turnId)
  if (text === undefined || text.trimStart().startsWith('<')) return
  const id = `main-${turnId}`
  if ((await read($, tasksA)).some(t => t.id === id)) return
  const ef: Effort = effort === 'low' || effort === 'medium' || effort === 'high' || effort === 'xhigh' || effort === 'max' ? effort : 'medium'
  const task: Task = {
    id,
    kind: 'main',
    turnId,
    prompt: text,
    title: titleOf(text),
    model: fam ?? 'other',
    effort: ef,
    isolated: false,
    status: 'running',
    startedAt: Date.now(),
    tools: 0,
    actions: [],
  }
  currentMain = id
  await update($, tasksA, list => [task, ...list].slice(0, 60))
  await refreshStatus($)
}

async function statusText($: $): Promise<string> {
  let surfaces = 'desconhecida'
  try {
    surfaces = (await $.session.surfaces()).join(', ') || 'nenhuma'
  } catch {
    // sem a lista de superfícies
  }
  const tasks = await read($, tasksA)
  const b = lastBand
  return [
    `Maestro ${VERSION}`,
    `superfície: ${surfaces}`,
    b
      ? `barra: ${bandRenders} desenhos, último em ${b.surface} com ${b.maxRows} linhas e ${b.cols} colunas`
      : 'barra: nenhum desenho ainda (se isto persistir, o app não pediu a barra ao mod)',
    `campo de mensagem observável: ${observedDraft ? 'sim' : 'ainda não (no app desktop o campo é do app; a sugestão vem ao enviar)'}`,
    `modo: ${await read($, modeA)} · confirmar antes de enviar: ${(await read($, confirmA)) ? 'sim' : 'não'} · conversa ocupada: ${(await read($, mainBusyA)) ? 'sim' : 'não'}`,
    `tarefas: ${tasks.length} (${tasks.filter(isLive).length} em andamento)`,
  ].join('\n')
}

// ── Hooks ────────────────────────────────────────────────────────────────

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: 'maestro',
      description: 'Recolhe ou abre a barra do Maestro; "/maestro status" mostra o diagnóstico',
      argumentHint: '[status]',
    })
    await $.command.register({
      name: 'maestro-run',
      description: 'Despacha a tarefa como agente paralelo, com o modelo e esforço sugeridos',
      argumentHint: '<tarefa>',
    })

    const savedMode = await $.store.get('mode')
    if (savedMode === 'auto' || savedMode === 'here' || savedMode === 'agent') await update($, modeA, () => savedMode)
    const savedConfirm = await $.store.get('confirm')
    if (typeof savedConfirm === 'boolean') await update($, confirmA, () => savedConfirm)

    const jobs: Promise<unknown>[] = []
    for (const m of MODELS) {
      for (const effort of m.efforts) {
        for (const isolated of [false, true]) {
          jobs.push(
            $.agent
              .register({
                name: agentType(m.id, effort, isolated),
                description: `Maestro: ${m.name} com esforço ${effort}${isolated ? ' em worktree isolada' : ''}`,
                prompt: AGENT_PROMPT,
                model: m.id,
                effort,
                background: true,
                ...(isolated ? { isolation: 'worktree' as const } : {}),
              })
              .catch(() => undefined),
          )
        }
      }
    }
    await Promise.all(jobs)

    // A barra pode ter sido montada antes de o mod carregar: pede o redesenho algumas vezes.
    for (const ms of [300, 1200, 3000, 8000]) $.clock.after(ms, () => $.ui.invalidate('ui.render'))

    // Relógio da barra: tempo dos agentes e contagem do envio.
    $.clock.every(1000, () => {
      void (async () => {
        const tasks = await read($, tasksA)
        if (tasks.some(isLive)) await update($, nowA, () => Date.now())
        const h = await read($, heldA)
        if (h && !h.thinking && !h.paused && h.secondsLeft !== null) {
          if (h.secondsLeft <= 1) await fireHeld($, h.id)
          else await update($, heldA, x => (x && x.id === h.id ? { ...x, secondsLeft: h.secondsLeft! - 1 } : x))
        }
      })().catch(() => undefined)
    })

    // Onde o campo de mensagem é visível ao mod (terminal), acompanha o que é digitado.
    let lastSeen = ''
    $.clock.every(500, () => {
      void (async () => {
        if (await read($, collapsedA)) return
        const box = await $.prompt.read()
        if (box.text === lastSeen) return
        lastSeen = box.text
        if (box.text !== (await read($, draftA)) && !(await read($, heldA))) await setDraft($, box.text)
      })().catch(() => undefined)
    })

    // Rede de segurança: agentes que terminaram ou foram parados por fora da barra.
    $.clock.every(4000, () => {
      void (async () => {
        const tasks = await read($, tasksA)
        const live = tasks.filter(t => t.kind === 'agent' && t.status === 'running' && t.agentId)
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
      })().catch(() => undefined)
    })

    await update($, nowA, () => Date.now())
    return next(e)
  })

  // Quando o app (ou outro cliente) se conecta, a barra é pedida de novo.
  on('session.attach', ($, e, next) => {
    for (const ms of [200, 1500]) $.clock.after(ms, () => $.ui.invalidate('ui.render'))
    return next(e)
  })

  // Os tipos maestro:* são da barra; o modelo principal não os vê.
  on('agent.offer', ($, e, next) => (e.agent.startsWith('maestro:') ? { isOffered: false } : next(e))).catch(
    ($, e, next) => next(e),
  )

  on('command.run', { command: 'maestro' }, async ($, e) => {
    if (e.args.trim() === 'status') return { text: await statusText($) }
    const collapsed = await read($, collapsedA)
    await update($, collapsedA, () => !collapsed)
    await update($, viewA, () => '')
    $.ui.invalidate('ui.render')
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
    await dispatchAgent($, prompt, choice)
    await update($, collapsedA, () => false)
    return { text: `Agente em paralelo: ${model(choice.model).name} · ${choice.effort}.` }
  })

  // Onde o campo é visível (terminal), cada edição atualiza a sugestão.
  on('prompt.edit', async ($, e, next) => {
    const r = await next(e)
    void setDraft($, r.text).catch(() => undefined)
    return r
  }).catch(($, e, next) => next(e))

  on('prompt.submit', async ($, e, next) => {
    const text = e.text.trim()
    if (!isPerson(e.origin?.kind) || !text || text.startsWith('/')) return next(e)
    // Respostas curtas e mensagens com anexo seguem a conversa, no modelo da sessão.
    if (!isTaskText(text) || (e.attachments?.length ?? 0) > 0) return next(e)

    const held = await read($, heldA)
    if (held) await fireHeld($, held.id)

    const stored = await read($, choiceA)
    const seen = await read($, suggestionA)
    const sawLive = seen !== null && (await read($, draftA)).trim() === text
    const gate =
      (await read($, confirmA)) && !(await read($, collapsedA)) && !stored.isOverride && !sawLive && (await hasBand($))

    if (gate) {
      await holdTask($, text)
      return { drop: 'Maestro: escolhendo o modelo para esta tarefa. Confirme na barra acima do campo de mensagem.' }
    }

    const fresh = recommend(text)
    const choice: Choice = stored.isOverride || !fresh ? stored : { ...stored, model: fresh.model, effort: fresh.effort }
    const route = resolveRoute(await read($, modeA), await read($, mainBusyA))
    await resetDraft($)
    if (route === 'agent') {
      void dispatchAgent($, text, choice)
      return {
        drop: `Maestro: agente ${model(choice.model).name} · ${fitEffort(choice.model, choice.effort)} trabalhando em paralelo.`,
      }
    }
    pendingMain = { model: choice.model, effort: fitEffort(choice.model, choice.effort), at: Date.now() }
    return next(e)
  }).catch(($, e, next) => next(e))

  on('turn.start', async ($, e, next) => {
    await update($, mainBusyA, () => true)
    turnText.set(e.turnId, e.text)
    const p = pendingMain
    pendingMain = null
    if (p && Date.now() - p.at < 60000 && !e.text.trimStart().startsWith('<')) {
      turnChoice.set(e.turnId, { model: p.model, effort: p.effort })
      await update($, lastRunA, () => ({ model: p.model, effort: p.effort, isLive: true }) as LastRun)
      $.ui.toast(`◆ Respondendo com ${model(p.model).name} · ${p.effort}`, { timeoutMs: 3000 })
    }
    return next(e)
  })

  on('turn.step', async function* ($, e, next) {
    if (e.agentId) return yield* next(e)
    const c = turnChoice.get(e.turnId)
    const ev = c ? { ...e, model: model(c.model).fullId, effort: c.effort } : e
    if (e.index === 0) {
      try {
        await registerMainTask($, e.turnId, c ? c.model : family(e.model), c ? c.effort : e.effort)
      } catch {
        // só observa
      }
    }
    return yield* next(ev)
  })

  on('tool.call', async ($, e, next) => {
    const aid = e.agentId
    const act: Action = { id: e.tool_use_id, text: describeTool(e as unknown as Record<string, unknown>), state: 'run' }
    let tracked = false
    try {
      const tasks = await read($, tasksA)
      const task = aid ? tasks.find(t => t.agentId === aid) : tasks.find(t => t.id === currentMain)
      if (task) {
        tracked = true
        await patchTask($, task.id, t => ({
          ...t,
          status: t.status === 'stopped' ? t.status : 'running',
          endedAt: t.status === 'stopped' ? t.endedAt : undefined,
          tools: t.tools + 1,
          actions: [...t.actions, act].slice(-80),
        }))
      } else if (aid && tasks.some(t => t.status === 'starting')) {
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
        if (aid) {
          const buffered = early.get(aid)
          if (buffered) early.set(aid, buffered.map(a => (a.id === act.id ? { ...a, state } : a)))
        }
        await update($, tasksA, list =>
          list.map(t => (t.actions.some(a => a.id === act.id) ? { ...t, actions: t.actions.map(a => (a.id === act.id ? { ...a, state } : a)) } : t)),
        )
      } catch {
        // só observa
      }
    }
    return res
  }).catch(($, e, next) => next(e))

  on('turn.complete', async ($, e, next) => {
    const aid = e.agentId
    const tokensIn =
      (e.usage?.input_tokens ?? 0) + (e.usage?.cache_read_input_tokens ?? 0) + (e.usage?.cache_creation_input_tokens ?? 0)
    try {
      if (!aid) {
        const c = turnChoice.get(e.turnId)
        turnChoice.delete(e.turnId)
        turnText.delete(e.turnId)
        await update($, mainBusyA, () => false)
        const id = `main-${e.turnId}`
        const status: Task['status'] = e.reason === 'answer' ? 'done' : e.reason === 'aborted' ? 'stopped' : 'error'
        await patchTask($, id, t => ({
          ...t,
          status,
          answer: e.answer || t.answer,
          endedAt: Date.now(),
          tokensIn,
          tokensOut: e.usage?.output_tokens ?? 0,
          error: e.reason === 'error' ? 'Erro de API' : e.reason === 'refusal' ? 'O modelo recusou a tarefa' : undefined,
        }))
        if (currentMain === id) currentMain = null
        if (c) await update($, lastRunA, () => ({ model: c.model, effort: c.effort, isLive: false }) as LastRun)
        await refreshStatus($)
        return next(e)
      }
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
          tokensIn: (t.tokensIn ?? 0) + tokensIn,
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
    bandRenders += 1
    lastBand = { surface: e.surface, maxRows: e.props.maxRows, cols: e.props.bodyColumns, at: Date.now() }
    if (e.props.hasSurvey) return next(e)

    const cols = e.props.bodyColumns || e.viewport?.columns || 100
    const rowsMax = e.props.maxRows || 14
    const { Box, Text, Button } = $.ui.resolve(e)
    const Svg = e.surface === 'desktop' ? $.ui.resolve(e).Svg : undefined
    const Input = e.surface === 'terminal' || e.surface === 'desktop' ? $.ui.resolve(e).Input : undefined

    const tasks = await read($, tasksA)
    const now = Math.max(await read($, nowA), Date.now())
    const view = await read($, viewA)
    const collapsed = await read($, collapsedA)
    const mode = await read($, modeA)
    const confirm = await read($, confirmA)
    const cards = await read($, cardsA)
    const mainBusy = await read($, mainBusyA)
    const draft = await read($, draftA)
    const suggestion: Suggestion | null = await read($, suggestionA)
    const choice: Choice = await read($, choiceA)
    const aiBusy = await read($, aiBusyA)
    const held = await read($, heldA)

    const sel = model(choice.model)
    const effort = fitEffort(choice.model, choice.effort)
    const running = tasks.filter(isLive).length
    const doneCount = tasks.filter(t => t.status === 'done').length
    const route = resolveRoute(mode, mainBusy)
    const dest = route === 'agent' ? 'agente paralelo' : 'nesta conversa'
    const destNote = mode === 'auto' && mainBusy ? ' (conversa ocupada)' : ''
    const elapsed = (t: Task) => fmtDur((t.endedAt ?? now) - t.startedAt)

    const badge = (id: string, key: string): RenderElement => {
      const m = model(id)
      return Svg ? (
        <Svg key={key} source={modelPill(m.name, m.color)} alt={m.name} />
      ) : (
        <Text backgroundColor={m.color} color="#ffffff" bold>
          {` ${m.name} `}
        </Text>
      )
    }

    const dot = (t: Task): RenderElement => (
      <Text
        color={
          t.status === 'done' ? 'success' : t.status === 'error' ? 'error' : t.status === 'stopped' ? 'warning' : model(t.model).color
        }
      >
        {t.status === 'done' ? '✓' : t.status === 'error' ? '✕' : t.status === 'stopped' ? '■' : '●'}
      </Text>
    )

    // ── Recolhido: uma linha ────────────────────────────────────────────
    if (collapsed) {
      return (
        <Box flexDirection="row" gap={1} alignItems="center">
          <Text color="claude" bold>◆ Maestro</Text>
          {badge(choice.model, 'pill-c')}
          <Text dimColor wrap="truncate-end">
            {effort} · {mode === 'auto' ? 'auto' : mode === 'here' ? 'aqui' : 'paralelo'}
            {running ? ` · ${running} em andamento` : ''}
            {held ? ' · aguardando envio' : ''}
          </Text>
          <Box flexGrow={1} />
          <Button key="expand" label="Abrir" onPress={() => update($, collapsedA, () => false)} />
        </Box>
      )
    }

    // ── Detalhe de uma tarefa ───────────────────────────────────────────
    const focused = view ? tasks.find(t => t.id === view) : undefined
    if (focused) {
      const t = focused
      const m = model(t.model)
      const live = isLive(t)
      const keep = Math.max(2, rowsMax - 10)
      return (
        <Box flexDirection="column" paddingX={1}>
          <Box flexDirection="row" gap={1} alignItems="center">
            <Button key="back" label="← Voltar" onPress={() => update($, viewA, () => '')} />
            {badge(t.model, 'pill-d')}
            <Text dimColor wrap="truncate-end">
              {t.kind === 'main' ? 'conversa principal · ' : ''}
              {t.effort}
              {t.isolated ? ' · worktree' : ''} · {elapsed(t)} · {t.tools} ferramentas
              {t.tokensOut !== undefined ? ` · ${fmtTok(t.tokensIn)} in / ${fmtTok(t.tokensOut)} out` : ''}
            </Text>
            <Box flexGrow={1} />
            {live && t.kind === 'agent' && <Button key="stop" label="Parar" onPress={() => stopTask($, t)} />}
          </Box>
          <Box flexDirection="column" borderStyle="round" borderColor={m.color} paddingX={1}>
            <Text bold wrap="truncate-end">{clip(t.prompt, 300)}</Text>
            {t.actions.length === 0 && <Text dimColor>{live ? 'Analisando a tarefa…' : 'Nenhuma ferramenta usada.'}</Text>}
            {t.actions.slice(-keep).map(a => (
              <Text wrap="truncate-end" color={a.state === 'err' ? 'error' : a.state === 'run' ? m.color : undefined} dimColor={a.state === 'ok'}>
                {a.state === 'run' ? '▸ ' : a.state === 'ok' ? '✓ ' : '✕ '}
                {a.text}
              </Text>
            ))}
          </Box>
          {t.error && <Text color="error" wrap="truncate-end">{t.error}</Text>}
          {t.answer && !live && (
            <Text dimColor wrap="truncate-end">
              Resultado: {clip(t.answer, 400)}
            </Text>
          )}
          {t.kind === 'agent' && t.agentId && Input && (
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
    const pickModel = (id: ModelId) => {
      void pauseHeld($)
      return update($, choiceA, c => ({
        ...c,
        model: id,
        effort: suggestion && suggestion.model === id ? suggestion.effort : fitEffort(id, c.effort),
        isOverride: true,
      }))
    }
    const pickEffort = (ef: Effort) => {
      void pauseHeld($)
      return update($, choiceA, c => ({ ...c, effort: ef, isOverride: true }))
    }
    const resetChoice = () =>
      update($, choiceA, c =>
        suggestion ? { ...c, model: suggestion.model, effort: suggestion.effort, isOverride: false } : { ...c, isOverride: false },
      )

    const narrow = cols < 100
    const mini = rowsMax < 8

    let headline: RenderElement
    if (held?.thinking) {
      headline = (
        <Text wrap="truncate-end">
          <Text color="claude" bold>Consultando o Haiku </Text>
          <Text dimColor>para escolher o modelo de «{clip(held.text, 60)}»…</Text>
        </Text>
      )
    } else if (suggestion) {
      headline = (
        <Box flexDirection="row" gap={1} alignItems="center">
          <Text dimColor>{suggestion.source === 'haiku' ? 'O Haiku sugere' : 'Sugestão'}</Text>
          {badge(suggestion.model, 'pill-s')}
          <Text bold>{suggestion.effort}</Text>
          <Text dimColor wrap="truncate-end">
            {suggestion.reasons.join(' · ')} → {dest}
            {destNote}
          </Text>
        </Box>
      )
    } else if (mainBusy && mode === 'auto') {
      headline = <Text dimColor wrap="truncate-end">Conversa ocupada: a próxima tarefa abre em agente paralelo, sem interromper a atual.</Text>
    } else {
      headline = (
        <Text dimColor wrap="truncate-end">
          Envie a tarefa no campo abaixo: eu sugiro modelo e esforço e você confirma antes de rodar → {dest}.
        </Text>
      )
    }

    const modeButton = (id: Mode, label: string): RenderElement => (
      <Button
        key={`mode-${id}`}
        label={label}
        variant={mode === id ? 'primary' : undefined}
        dimColor={mode !== id}
        onPress={() => setMode($, id)}
      />
    )

    const cardsRows = cards && Svg ? 6 : 0
    const used = (mini ? 3 : 5) + (held ? 4 : 0) + cardsRows
    const room = Math.max(0, rowsMax - used - 1)
    const ordered = [...tasks].sort((a, b) => Number(isLive(b)) - Number(isLive(a)))
    const shown = tasks.length === 0 ? 0 : Math.max(1, Math.min(5, room, tasks.length))
    const visibleTasks = ordered.slice(0, shown)

    return (
      <Box flexDirection="column" paddingX={1}>
        {/* 1. cabeçalho */}
        <Box flexDirection="row" gap={1} alignItems="center">
          <Text color="claude" bold>◆ Maestro</Text>
          <Box flexGrow={1} />
          {!narrow && <Text dimColor>Destino</Text>}
          {modeButton('auto', 'Auto')}
          {modeButton('here', 'Aqui')}
          {modeButton('agent', 'Paralelo')}
          {!narrow && (
            <Button
              key="confirm"
              label={confirm ? 'Confirmar ✓' : 'Confirmar'}
              dimColor={!confirm}
              onPress={() => setConfirm($, !confirm)}
            />
          )}
          <Button key="collapse" label="Recolher" role="dismiss" dimColor onPress={() => update($, collapsedA, () => true)} />
        </Box>

        {/* 2. sugestão ou estado */}
        {headline}

        {/* cartões opcionais */}
        {cardsRows > 0 && Svg && (
          <Svg
            key="cards"
            source={modelCards({ selected: choice.model, suggestion, width: Math.round(cols * 7.4) })}
            alt={`Modelos: ${MODELS.map(m => m.name).join(', ')}. Selecionado: ${sel.name}.`}
          />
        )}

        {/* 3. modelos */}
        <Box flexDirection="row" gap={1} alignItems="center">
          <Text dimColor>Modelo</Text>
          {MODELS.map(m => {
            const fit = suggestion?.fits[m.id]
            const isSug = suggestion?.model === m.id
            const showFit = fit !== undefined && cols >= 112
            return (
              <Box flexDirection="row" alignItems="center">
                <Text color={m.color}>● </Text>
                <Button
                  key={`m-${m.id}`}
                  label={`${m.name}${showFit ? ` ${fit}%` : ''}${isSug ? ' ★' : ''}`}
                  variant={choice.model === m.id ? 'primary' : undefined}
                  dimColor={choice.model !== m.id}
                  onPress={() => pickModel(m.id)}
                />
              </Box>
            )
          })}
        </Box>

        {!mini && (
          <>
            {/* 4. esforço */}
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
              {!narrow && <Text dimColor wrap="truncate-end">{EFFORT_HINT[effort]}</Text>}
            </Box>

            {/* 5. ferramentas */}
            <Box flexDirection="row" gap={1} alignItems="center">
              {route === 'agent' && (
                <Button
                  key="iso"
                  label={choice.isolated ? 'Worktree isolada ✓' : 'Worktree isolada'}
                  variant={choice.isolated ? 'primary' : undefined}
                  dimColor={!choice.isolated}
                  onPress={() => update($, choiceA, c => ({ ...c, isolated: !c.isolated }))}
                />
              )}
              {Svg && (
                <Button
                  key="cards-toggle"
                  label={cards ? 'Ocultar comparação' : 'Comparar modelos'}
                  dimColor
                  onPress={() => update($, cardsA, v => !v)}
                />
              )}
              {choice.isOverride && suggestion && <Button key="reset" label="Voltar à sugestão" dimColor onPress={resetChoice} />}
              {draft.trim() && !held && (
                <Button
                  key="ai"
                  label={aiBusy ? 'Consultando…' : 'Segunda opinião (Haiku)'}
                  dimColor
                  onPress={() => (aiBusy ? undefined : askHaiku($))}
                />
              )}
              <Text dimColor wrap="truncate-end">
                {sel.note && choice.model === 'fable' ? `(${sel.note})` : ''}
              </Text>
            </Box>
          </>
        )}

        {/* envio em espera */}
        {held && (
          <Box flexDirection="column" borderStyle="round" borderColor={sel.color} paddingX={1}>
            <Text bold wrap="truncate-end">{clip(held.text, Math.max(30, cols - 8))}</Text>
            <Box flexDirection="row" gap={1} alignItems="center">
              {badge(choice.model, 'pill-h')}
              <Text bold>{effort}</Text>
              <Text dimColor wrap="truncate-end">
                → {dest}
                {destNote} ·{' '}
                {held.thinking
                  ? 'consultando o Haiku…'
                  : held.secondsLeft !== null
                    ? `envia em ${held.secondsLeft}s`
                    : 'aguardando você'}
              </Text>
              <Box flexGrow={1} />
              <Button
                key="send-now"
                label={held.thinking || held.secondsLeft !== null ? 'Enviar agora' : 'Enviar'}
                variant="primary"
                onPress={() => fireHeld($, held.id)}
              />
              <Button key="cancel" label="Cancelar" dimColor onPress={() => cancelHeld($)} />
            </Box>
          </Box>
        )}

        {/* tarefas, todas juntas: conversa principal e agentes paralelos */}
        {visibleTasks.length > 0 && (
          <Box flexDirection="column">
            <Text dimColor wrap="truncate-end">
              Tarefas · {running} em andamento · {doneCount} concluídas
            </Text>
            {visibleTasks.map(t => {
              const last = t.actions[t.actions.length - 1]
              const detail = isLive(t)
                ? last
                  ? last.text
                  : 'analisando…'
                : t.error
                  ? t.error
                  : t.answer
                    ? clip(t.answer, 160)
                    : t.status === 'stopped'
                      ? 'parado'
                      : ''
              return (
                <Box key={`t-${t.id}`} flexDirection="row" gap={1} alignItems="center">
                  {dot(t)}
                  {badge(t.model, `pill-${t.id}`)}
                  <Box width={7}>
                    <Text dimColor>{t.effort}</Text>
                  </Box>
                  <Box width={7}>
                    <Text dimColor>{elapsed(t)}</Text>
                  </Box>
                  <Box flexGrow={1} flexShrink={1}>
                    <Text wrap="truncate-end">
                      <Text bold>{t.kind === 'main' ? 'Conversa: ' : ''}{t.title}</Text>
                      <Text dimColor color={t.error ? 'error' : undefined}>
                        {detail ? `  ↳ ${detail}` : ''}
                      </Text>
                    </Text>
                  </Box>
                  <Button key={`v-${t.id}`} label="Detalhes" dimColor onPress={() => update($, viewA, () => t.id)} />
                  {isLive(t) ? (
                    t.kind === 'agent' ? (
                      <Button key={`s-${t.id}`} label="Parar" dimColor onPress={() => stopTask($, t)} />
                    ) : null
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
            {tasks.length > shown && <Text dimColor>+ {tasks.length - shown} anteriores</Text>}
          </Box>
        )}
      </Box>
    )
  })
}
