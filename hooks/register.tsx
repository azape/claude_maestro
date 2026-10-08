import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register, RenderElement } from 'claude-code'

import type { Action, Choice, Effort, LastRun, Mode, ModelId, Suggestion, Task } from '../types'
import { effortMeter, modelPill } from './art'
import { MODELS, agentType, family, fitEffort, model } from './models'
import { AI_PROMPT, capAuto, parseAi, recommend } from './recommend'
import { CALIBRATION } from './calibration'
import { clip, describeTool, fmtDur, fmtTok, isLive, isPerson, isTaskText, resolveRoute, titleOf, uid } from './util'

type $ = EngineInterface

const VERSION = '0.6.8'
const COUNTDOWN = 15

const draftA = atom({ plugin: 'maestro', key: 'draft' } as const, '')
const suggestionA = atom({ plugin: 'maestro', key: 'suggestion' } as const, null)
const choiceA = atom({ plugin: 'maestro', key: 'choice' } as const, {
  model: 'sonnet',
  effort: 'medium',
  ultra: false,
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
const mainBusyA = atom({ plugin: 'maestro', key: 'mainBusy' } as const, false)

const AGENT_PROMPT = `You are a software engineering agent dispatched from the Maestro panel to work in the user's repository on one task.
Work autonomously with the tools you have: read before you edit, keep changes minimal and consistent with the codebase conventions (follow CLAUDE.md / AGENTS.md when present), and verify your work by running the project's tests, linters or build when they exist.
Do not commit, push or open pull requests unless the task asks for it. Never run destructive commands (rm -rf, git reset --hard, dropping data) unless the task explicitly asks.
If the task is ambiguous, take the most reasonable reading and state the assumption in your report.
Finish with a short report in the same language the task was written in: what you changed (files), how you verified it, and what is left open or risky.`

// Estado que só vive enquanto o módulo está carregado.
type Pending = { text: string; model: ModelId; effort: Effort; ultra: boolean; at: number }
// Escolhas à espera do turno da conversa, na ordem de envio. Casadas pelo texto da
// mensagem: uma mensagem na fila pode começar minutos depois, e avisos de agentes
// podem abrir turnos no meio do caminho.
const pendingMain: Pending[] = []
const norm = (t: string) => t.replace(/\s+/g, ' ').trim().slice(0, 80)
function queueMain(p: Pending) {
  const cutoff = Date.now() - 30 * 60 * 1000
  while (pendingMain.length && pendingMain[0]!.at < cutoff) pendingMain.shift()
  pendingMain.push(p)
}
function takeMain(turnText: string): Pending | undefined {
  const t = norm(turnText)
  if (!t) return undefined
  const i = pendingMain.findIndex(p => t.includes(norm(p.text)) || norm(p.text).includes(t))
  return i >= 0 ? pendingMain.splice(i, 1)[0] : undefined
}
const turnChoice = new Map<string, { model: ModelId; effort: Effort; ultra: boolean }>()
// Ultracode na sessão, como o /effort respondeu por último; null enquanto não sabemos.
let sessionUltra: boolean | null = null
// Linhas do /effort que o próprio Maestro dispara ficam fora da conversa.
let hideOutputs = 0
const hiddenRows = new Set<string>()
const turnText = new Map<string, string>()
const early = new Map<string, Action[]>()
let currentMain: string | null = null
let observedDraft = false
let bandRenders = 0
const LIST_VIEW = '__list'
// Página atual da lista de tarefas (0 = mais recentes).
let listPage = 0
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
  const label = (id: string, ef: string, ultra?: boolean) => `${model(id).name}, esforço ${ultra ? 'Ultracode' : ef}`
  const parts: string[] = []
  if (main) parts.push(`Respondendo com ${label(main.model, main.effort, main.ultra)}`)
  else if (last) parts.push(`Última resposta com ${label(last.model, last.effort, last.ultra)}`)
  if (agents > 0) parts.push(`${agents} ${agents > 1 ? 'agentes' : 'agente'} em paralelo`)
  $.ui.status(parts.length ? parts.join('  ·  ') : undefined)
}

async function resetDraft($: $) {
  await update($, draftA, () => '')
  await update($, suggestionA, () => null)
  await update($, choiceA, c => ({ ...c, ultra: false, isOverride: false }))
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
  await update($, choiceA, c => (c.isOverride ? c : { ...c, model: s.model, effort: s.effort, ultra: false }))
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

// O Ultracode é uma chave da sessão que só o /effort altera. O Maestro a ajusta antes
// de cada tarefa na conversa, só quando o estado precisa mudar, e esconde essas linhas.
const needsUltraChange = (want: boolean) => (want ? sessionUltra !== true : sessionUltra === true)

async function ensureUltra($: $, want: boolean): Promise<boolean> {
  if (!needsUltraChange(want)) return true
  hideOutputs += 1
  try {
    const r = await $.command.run({ command: 'effort', args: want ? 'ultracode' : 'ultracode off' })
    const text = r.text ?? ''
    if (want && /needs|not available|unavailable|valid options|indispon/i.test(text)) {
      sessionUltra = false
      $.ui.toast(
        /workflow/i.test(text)
          ? 'Ultracode indisponível: ative "dynamic workflows" em /config. A tarefa segue em xhigh.'
          : 'O Ultracode não ligou nesta sessão. A tarefa segue em xhigh.',
        { timeoutMs: 6000 },
      )
      return false
    }
    sessionUltra = want
    return true
  } catch {
    hideOutputs = Math.max(0, hideOutputs - 1)
    if (want) $.ui.toast('Não consegui ligar o Ultracode daqui. A tarefa segue em xhigh.', { timeoutMs: 6000 })
    return false
  }
}

// Envia de verdade: na conversa (se livre) ou como agente paralelo, conforme o modo.
async function launch($: $, text: string, choice: Choice): Promise<'main' | 'agent'> {
  const mode = await read($, modeA)
  const busy = await read($, mainBusyA)
  const route = resolveRoute(mode, busy)
  const effort: Effort = choice.ultra ? 'xhigh' : fitEffort(choice.model, choice.effort)
  if (route === 'agent') {
    // Agentes em paralelo não usam fluxos de trabalho: Ultracode vira xhigh.
    await dispatchAgent($, text, { ...choice, effort, ultra: false })
    return 'agent'
  }
  const ultraOn = await ensureUltra($, choice.ultra)
  const pending: Pending = { text, model: choice.model, effort, ultra: choice.ultra && ultraOn, at: Date.now() }
  queueMain(pending)
  try {
    await $.prompt.submit({ text, asUser: true })
  } catch (err) {
    const i = pendingMain.indexOf(pending)
    if (i >= 0) pendingMain.splice(i, 1)
    $.ui.toast(`Não consegui enviar à conversa (${clip(err instanceof Error ? err.message : String(err), 80)})`)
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
        await update($, choiceA, c => (c.isOverride ? c : { ...c, model: s.model, effort: s.effort, ultra: false }))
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
  if (base) await update($, choiceA, c => ({ ...c, model: base.model, effort: base.effort, ultra: false, isOverride: false }))
  void refineHeld($, id, text, base)
}

async function pickModel($: $, id: ModelId) {
  await pauseHeld($)
  const suggestion = await read($, suggestionA)
  await update($, choiceA, c => ({
    ...c,
    model: id,
    // Trocar de modelo não sobe o esforço sozinho: Opus e Fable entram em medium.
    effort: suggestion && suggestion.model === id ? suggestion.effort : capAuto(id, model(id).defaultEffort),
    isOverride: true,
  }))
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
    $.ui.toast(`Não consegui enviar a mensagem ao agente (${clip(r.deny ?? r.text ?? 'erro', 80)})`)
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
      $.ui.toast('O Haiku não respondeu em formato válido; mantive a sugestão local')
    }
  } finally {
    await update($, aiBusyA, () => false)
  }
}

async function setMode($: $, mode: Mode) {
  await update($, modeA, () => mode)
  await $.store.set('mode', mode)
}

async function setConfirm($: $, enabled: boolean) {
  await update($, confirmA, () => enabled)
  await $.store.set('confirm', enabled)
}

// Só segura o envio onde existe barra para confirmar. Em modo sem tela (claude -p,
// scripts, orquestradores) não há superfície: segurar travaria o envio para sempre.
// No app desktop o cliente pode estar conectando: espera até 1,5 s por ele.
async function hasBand($: $): Promise<boolean> {
  if (bandRenders > 0) return true
  try {
    for (let i = 0; i < 15; i++) {
      const s = await $.session.surfaces()
      if (s.includes('terminal') || s.includes('desktop')) return true
      await $.clock.sleep(100)
    }
    return false
  } catch {
    return false
  }
}

async function registerMainTask($: $, turnId: string, fam: ModelId | undefined, effort: unknown, ultra: boolean) {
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
    ultra,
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

// Roda um conjunto fixo de tarefas, do trivial ao muito difícil, pela heurística e
// pelo Haiku, e mostra onde cada um acerta a faixa esperada.
async function calibrate($: $): Promise<string> {
  const rows = await Promise.all(
    CALIBRATION.map(async ([expected, task]) => {
      const base = recommend(task)
      let ai = 'sem resposta'
      try {
        const r = await $.model.complete({ model: 'haiku', prompt: AI_PROMPT(task), effort: 'low', maxTokens: 300, timeoutMs: 20000 })
        const s = r.isAnswered && base ? parseAi(r.text, base) : null
        ai = s ? `${s.model} · ${s.effort}` : r.isAnswered ? 'resposta inválida' : `falhou (${r.reason})`
      } catch {
        // mantém "sem resposta"
      }
      return { expected, task, heur: base ? `${base.model} · ${base.effort}` : 'nenhuma', ai }
    }),
  )
  const ok = (got: string, exp: string) => (got.startsWith(exp) ? '✓' : '✗')
  const heurHits = rows.filter(r => r.heur.startsWith(r.expected)).length
  const aiHits = rows.filter(r => r.ai.startsWith(r.expected)).length
  return [
    `**Calibração das sugestões** (${rows.length} tarefas)`,
    '',
    '| Esperado | Heurística | Haiku | Tarefa |',
    '| --- | --- | --- | --- |',
    ...rows.map(r => `| ${r.expected} | ${ok(r.heur, r.expected)} ${r.heur} | ${ok(r.ai, r.expected)} ${r.ai} | ${clip(r.task, 70)} |`),
    '',
    `Heurística acertou ${heurHits} de ${rows.length}; Haiku acertou ${aiHits} de ${rows.length}.`,
  ].join('\n')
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
      description: 'Recolhe ou abre a barra; "status" mostra o diagnóstico, "confirmar" liga ou desliga a contagem, "calibrar" testa as sugestões',
      argumentHint: '[status|confirmar|calibrar]',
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
    try {
      const settings = (await $.settings.read()) as Record<string, unknown>
      if (settings.ultracode === true) sessionUltra = true
    } catch {
      // sem leitura de configurações
    }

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
    const arg = e.args.trim()
    if (arg === 'status') return { text: await statusText($) }
    if (arg === 'calibrar') return { text: await calibrate($) }
    if (arg === 'confirmar') {
      const enabled = !(await read($, confirmA))
      await setConfirm($, enabled)
      return { text: enabled ? 'Maestro: vai confirmar antes de enviar.' : 'Maestro: envia direto, sem contagem.' }
    }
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
      ultra: false,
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
    const stored = await read($, choiceA)
    const hasAttachments = (e.attachments?.length ?? 0) > 0

    // Respostas curtas e mensagens com anexo seguem na conversa sem contenção. Com o
    // modelo escolhido à mão na barra, a escolha vale para elas também.
    if (!isTaskText(text) || hasAttachments) {
      if (!stored.isOverride) return next(e)
      await resetDraft($)
      if (needsUltraChange(stored.ultra) && !hasAttachments) {
        $.clock.after(30, () => void launch($, text, stored).catch(() => undefined))
        return { drop: 'Maestro: ajustando o Ultracode para esta mensagem.' }
      }
      queueMain({
        text,
        model: stored.model,
        effort: stored.ultra ? 'xhigh' : fitEffort(stored.model, stored.effort),
        ultra: stored.ultra && !needsUltraChange(stored.ultra),
        at: Date.now(),
      })
      return next(e)
    }

    const held = await read($, heldA)
    if (held) await fireHeld($, held.id)

    const seen = await read($, suggestionA)
    const sawLive = seen !== null && (await read($, draftA)).trim() === text
    const gate =
      (await read($, confirmA)) && !(await read($, collapsedA)) && !stored.isOverride && !sawLive && (await hasBand($))

    if (gate) {
      await holdTask($, text)
      return { drop: 'Maestro: escolhendo o modelo para esta tarefa. Confirme na barra acima do campo de mensagem.' }
    }

    const fresh = recommend(text)
    const choice: Choice =
      stored.isOverride || !fresh ? stored : { ...stored, model: fresh.model, effort: fresh.effort, ultra: false }
    const route = resolveRoute(await read($, modeA), await read($, mainBusyA))
    await resetDraft($)
    if (route === 'agent') {
      void dispatchAgent($, text, { ...choice, effort: choice.ultra ? 'xhigh' : choice.effort, ultra: false })
      return {
        drop: `Maestro: agente ${model(choice.model).name}, esforço ${choice.ultra ? 'xhigh' : fitEffort(choice.model, choice.effort)}, trabalhando em paralelo.`,
      }
    }
    if (needsUltraChange(choice.ultra)) {
      // O /effort não roda dentro do envio: reenvia logo em seguida, já com o Ultracode certo.
      $.clock.after(30, () => void launch($, text, choice).catch(() => undefined))
      return { drop: 'Maestro: ajustando o Ultracode para esta tarefa.' }
    }
    queueMain({
      text,
      model: choice.model,
      effort: choice.ultra ? 'xhigh' : fitEffort(choice.model, choice.effort),
      ultra: choice.ultra,
      at: Date.now(),
    })
    return next(e)
  }).catch(($, e, next) => next(e))

  on('turn.start', async ($, e, next) => {
    await update($, mainBusyA, () => true)
    turnText.set(e.turnId, e.text)
    const isNotice = e.text.trimStart().startsWith('<')
    const p = isNotice ? undefined : takeMain(e.text)
    if (p) {
      turnChoice.set(e.turnId, { model: p.model, effort: p.effort, ultra: p.ultra })
      await update($, lastRunA, () => ({ model: p.model, effort: p.effort, ultra: p.ultra, isLive: true }) as LastRun)
      $.ui.toast(`Respondendo com ${model(p.model).name}, esforço ${p.ultra ? 'Ultracode' : p.effort}`, { timeoutMs: 3000 })
    }
    return next(e)
  })

  on('turn.step', async function* ($, e, next) {
    if (e.agentId) return yield* next(e)
    const c = turnChoice.get(e.turnId)
    const ev = c ? { ...e, model: model(c.model).fullId, effort: c.effort } : e
    if (e.index === 0) {
      try {
        await registerMainTask($, e.turnId, c ? c.model : family(e.model), c ? c.effort : e.effort, c?.ultra ?? false)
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
        if (c) await update($, lastRunA, () => ({ model: c.model, effort: c.effort, ultra: c.ultra, isLive: false }) as LastRun)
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
        const what = status === 'done' ? 'Agente concluiu' : status === 'stopped' ? 'Agente parado' : 'Agente com erro'
        $.ui.toast(`${what} (${model(task.model).name}): ${clip(task.title, 60)}`)
        await refreshStatus($)
      }
    } catch {
      // só observa
    }
    return next(e)
  })

  // Clique em qualquer ponto de um cartão de modelo (desktop).
  on('ui.message', async ($, e, next) => {
    if (e.element !== 'cards') return next(e)
    const data = e.data as { pick?: unknown } | null
    const id = MODELS.find(m => m.id === data?.pick)?.id
    if (id) await pickModel($, id)
    return {}
  }).catch(($, e, next) => next(e))

  on('ui.render', { component: 'UserMessage' }, async ($, e, next) => {
    const origin = e.props.origin as { kind?: string; name?: string }
    if (origin.kind === 'plugin' && origin.name === 'maestro' && e.props.text.trim().startsWith('/effort')) {
      const { Box } = $.ui.resolve(e)
      return <Box />
    }
    return next(e)
  })

  on('ui.render', { component: 'CommandOutput' }, async ($, e, next) => {
    if (e.props.command !== 'effort') return next(e)
    if (!hiddenRows.has(e.requestId)) {
      if (hideOutputs <= 0 || e.props.isErrored) return next(e)
      hideOutputs -= 1
      hiddenRows.add(e.requestId)
    }
    const { Box } = $.ui.resolve(e)
    return <Box />
  })

  // ── A barra acima do campo de mensagem ────────────────────────────────
  // No desktop o texto não trunca sozinho: todo texto é cortado aqui, pela largura.
  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    bandRenders += 1
    lastBand = { surface: e.surface, maxRows: e.props.maxRows, cols: e.props.bodyColumns, at: Date.now() }
    if (e.props.hasSurvey) return next(e)

    const isDesktop = e.surface === 'desktop'
    const cols = e.props.bodyColumns || e.viewport?.columns || 100
    const rowsMax = e.props.maxRows || 14
    const k = isDesktop ? 1.1 : 1
    const fit = (text: string, cells: number) => clip(text, Math.max(4, Math.floor(cells * k)))

    const { Box, Text, Button } = $.ui.resolve(e)
    const Svg = e.surface === 'desktop' ? $.ui.resolve(e).Svg : undefined
    const Input = e.surface === 'terminal' || e.surface === 'desktop' ? $.ui.resolve(e).Input : undefined
    const Client = e.surface === 'desktop' ? $.ui.resolve(e).Client : undefined

    const tasks = await read($, tasksA)
    const now = Math.max(await read($, nowA), Date.now())
    const view = await read($, viewA)
    const collapsed = await read($, collapsedA)
    const mode = await read($, modeA)
    const confirm = await read($, confirmA)
    const mainBusy = await read($, mainBusyA)
    const draft = await read($, draftA)
    const suggestion: Suggestion | null = await read($, suggestionA)
    const choice: Choice = await read($, choiceA)
    const aiBusy = await read($, aiBusyA)
    const held = await read($, heldA)

    const sel = model(choice.model)
    const effort = fitEffort(choice.model, choice.effort)
    const ultra = choice.ultra
    const running = tasks.filter(isLive).length
    const doneCount = tasks.filter(t => t.status === 'done').length
    const route = resolveRoute(mode, mainBusy)
    const destNote = mode === 'auto' && mainBusy && cols >= 105 ? ' (conversa ocupada)' : ''
    const elapsed = (t: Task) => fmtDur((t.endedAt ?? now) - t.startedAt)
    const EF: Record<Effort, string> = { low: 'low', medium: 'med', high: 'high', xhigh: 'xhigh', max: 'max' }

    // Selo do modelo com o esforço: "Haiku · med".
    const pill = (id: string, ef: Effort, key: string, isUltra = false): RenderElement => {
      const m = model(id)
      const label = `${m.name.split(' ')[0]} · ${isUltra ? 'ultra' : EF[ef]}`
      return Svg ? (
        <Svg key={key} source={modelPill(label, m.color)} alt={`${m.name}, esforço ${ef}`} />
      ) : (
        <Text backgroundColor={m.color} color="#ffffff" bold>
          {` ${label} `}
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

    // Mais recente primeiro, com as que estão rodando no topo.
    const ordered = [...tasks].sort((a, b) => Number(isLive(b)) - Number(isLive(a)) || b.startedAt - a.startedAt)
    const taskRest = cols - 2 - 2 - 9 - 7 - 8 - 8
    const titleCells = Math.min(44, Math.floor(taskRest * 0.5))
    const detailCells = Math.max(8, taskRest - titleCells - 2)
    const counts = `${running} em andamento · ${doneCount} ${doneCount === 1 ? 'concluída' : 'concluídas'}`

    // Uma linha de tarefa: estado, modelo, tempo, título (abre os detalhes), passo atual.
    // "fromList" faz o Voltar do detalhe retornar à lista em vez da barra.
    const taskRow = (t: Task, fromList: boolean): RenderElement => {
      const last = t.actions[t.actions.length - 1]
      const detail = isLive(t)
        ? last
          ? last.text
          : 'analisando…'
        : t.error
          ? t.error
          : t.answer
            ? t.answer
            : t.status === 'stopped'
              ? 'parado'
              : ''
      return (
        <Box key={`t-${t.id}`} flexDirection="row" gap={1} alignItems="center">
          {dot(t)}
          {pill(t.model, t.effort, `pill-${t.id}`, t.ultra)}
          <Text dimColor>{elapsed(t).padStart(6)}</Text>
          <Button
            key={`v-${t.id}`}
            label={fit(`${t.kind === 'main' ? 'Conversa · ' : ''}${t.title}`, titleCells)}
            plain
            onPress={() => update($, viewA, () => (fromList ? `${LIST_VIEW}/${t.id}` : t.id))}
          />
          <Text dimColor color={t.error ? 'error' : undefined}>
            {detail ? fit(`› ${detail}`, detailCells) : ''}
          </Text>
          <Box flexGrow={1} />
          {isLive(t) ? (
            t.kind === 'agent' ? (
              <Button key={`s-${t.id}`} label="Parar" dimColor onPress={() => stopTask($, t)} />
            ) : null
          ) : (
            <Button
              key={`r-${t.id}`}
              label="✕"
              plain
              dimColor
              onPress={() => update($, tasksA, list => list.filter(x => x.id !== t.id))}
            />
          )}
        </Box>
      )
    }

    // ── Recolhido: uma linha ────────────────────────────────────────────
    if (collapsed) {
      const info = `${mode === 'auto' ? 'automático' : mode === 'here' ? 'esta conversa' : 'agente paralelo'}${running ? ` · ${running} em andamento` : ''}${held ? ' · aguardando envio' : ''}`
      return (
        <Box flexDirection="row" gap={1} alignItems="center">
          <Text color="claude" bold>◆ Maestro</Text>
          {pill(choice.model, effort, 'pill-c', ultra)}
          <Text dimColor>{fit(info, cols - 40)}</Text>
          <Box flexGrow={1} />
          <Button key="expand" label="Abrir" onPress={() => update($, collapsedA, () => false)} />
        </Box>
      )
    }

    // ── Detalhe de uma tarefa ───────────────────────────────────────────
    const inList = view === LIST_VIEW || view.startsWith(`${LIST_VIEW}/`)
    const focusId = view.startsWith(`${LIST_VIEW}/`) ? view.slice(LIST_VIEW.length + 1) : inList ? '' : view
    const focused = focusId ? tasks.find(t => t.id === focusId) : undefined
    if (focused) {
      const t = focused
      const m = model(t.model)
      const live = isLive(t)
      const keep = Math.max(2, rowsMax - 8)
      const meta = `${t.kind === 'main' ? 'conversa principal · ' : ''}${elapsed(t)} · ${t.tools} ferramentas${
        t.tokensOut !== undefined ? ` · ${fmtTok(t.tokensIn)} in / ${fmtTok(t.tokensOut)} out` : ''
      }${t.isolated ? ' · worktree' : ''}`
      return (
        <Box flexDirection="column" paddingX={1}>
          <Box flexDirection="row" gap={1} alignItems="center">
            <Button key="back" label="← Voltar" onPress={() => update($, viewA, () => (inList ? LIST_VIEW : ''))} />
            {pill(t.model, t.effort, 'pill-d', t.ultra)}
            <Text dimColor>{fit(meta, cols - 40)}</Text>
            <Box flexGrow={1} />
            {live && t.kind === 'agent' && <Button key="stop" label="Parar" onPress={() => stopTask($, t)} />}
          </Box>
          <Box flexDirection="column" borderStyle="round" borderColor={m.color} paddingX={1}>
            <Text bold>{fit(t.prompt, cols - 6)}</Text>
            {t.actions.length === 0 && <Text dimColor>{live ? 'Analisando a tarefa…' : 'Nenhuma ferramenta usada.'}</Text>}
            {t.actions.slice(-keep).map(a => (
              <Text color={a.state === 'err' ? 'error' : a.state === 'run' ? m.color : undefined} dimColor={a.state === 'ok'}>
                {fit(`${a.state === 'run' ? '▸' : a.state === 'ok' ? '✓' : '✕'} ${a.text}`, cols - 6)}
              </Text>
            ))}
          </Box>
          {t.error && <Text color="error">{fit(t.error, cols - 2)}</Text>}
          {t.answer && !live && <Text dimColor>{fit(`Resultado: ${t.answer}`, cols - 2)}</Text>}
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

    // ── Lista de todas as tarefas ───────────────────────────────────────
    if (inList && tasks.length > 0) {
      const listGap = rowsMax >= 6 ? 1 : 0
      const perPage = Math.max(1, rowsMax - 1 - listGap)
      const pages = Math.max(1, Math.ceil(ordered.length / perPage))
      listPage = Math.min(listPage, pages - 1)
      const pageTasks = ordered.slice(listPage * perPage, (listPage + 1) * perPage)
      const turn = (d: number) => {
        listPage = Math.max(0, Math.min(pages - 1, listPage + d))
        $.ui.invalidate('ui.render')
      }
      const finished = tasks.filter(t => !isLive(t)).length
      return (
        <Box flexDirection="column" paddingX={1}>
          <Box flexDirection="row" gap={2} alignItems="center">
            <Button key="back" label="← Voltar" onPress={() => update($, viewA, () => '')} />
            <Text bold>{`Tarefas (${tasks.length})`}</Text>
            <Text dimColor>{fit(counts, cols - 60)}</Text>
            <Box flexGrow={1} />
            {pages > 1 && <Text dimColor>{`página ${listPage + 1} de ${pages}`}</Text>}
            {pages > 1 && listPage > 0 && <Button key="pg-prev" label="‹ Recentes" dimColor onPress={() => turn(-1)} />}
            {pages > 1 && listPage < pages - 1 && <Button key="pg-next" label="Anteriores ›" dimColor onPress={() => turn(1)} />}
            {finished > 0 && (
              <Button
                key="clear-done"
                label="Limpar concluídas"
                plain
                dimColor
                onPress={() => update($, tasksA, list => list.filter(isLive))}
              />
            )}
          </Box>
          <Box flexDirection="column" marginTop={listGap}>
            {pageTasks.map(t => taskRow(t, true))}
          </Box>
        </Box>
      )
    }

    // ── Barra completa ──────────────────────────────────────────────────
    const pickEffort = (ef: Effort) => {
      void pauseHeld($)
      return update($, choiceA, c => ({ ...c, effort: ef, ultra: false, isOverride: true }))
    }
    const pickUltra = () => {
      void pauseHeld($)
      return update($, choiceA, c => ({ ...c, effort: 'xhigh' as Effort, ultra: true, isOverride: true }))
    }
    const resetChoice = () =>
      update($, choiceA, c =>
        suggestion ? { ...c, model: suggestion.model, effort: suggestion.effort, isOverride: false } : { ...c, isOverride: false },
      )

    const full = rowsMax >= 11 && cols >= 72
    const wide = cols >= 112

    // Onde a tarefa roda: rótulo claro e uma frase dizendo o que acontece.
    const MODE_LABEL: Record<Mode, string> = { auto: 'Automático', here: 'Esta conversa', agent: 'Agente paralelo' }
    const MODE_HINT_BUSY = 'Ocupada: a próxima vai em paralelo.'
    const MODE_HINT: Record<Mode, string> = {
      auto: 'Livre: aqui. Ocupada: em paralelo.',
      here: 'Sempre aqui; só este turno muda.',
      agent: 'Em segundo plano; conversa livre.',
    }

    const modeHint =
      route === 'agent'
        ? choice.isolated
          ? 'Edita numa cópia, não na sua pasta.'
          : mode === 'auto'
            ? MODE_HINT_BUSY
            : MODE_HINT.agent
        : MODE_HINT[mode]

    // Texto de estado no cabeçalho.
    let status: string
    if (held?.thinking) status = 'Consultando o Haiku para escolher o modelo…'
    else if (suggestion) {
      status = `${suggestion.source === 'haiku' ? 'Haiku sugere' : 'Sugestão'}: ${suggestion.reasons.join(' · ')}`
    } else if (mainBusy && mode === 'auto') status = 'Conversa ocupada: a próxima tarefa vai para um agente paralelo'
    else status = 'Envie a tarefa no campo abaixo: eu sugiro modelo e esforço antes de rodar'
    const statusCells = cols - 2 - 12 - 14 - (wide ? 16 : 0) - 4

    const modeButton = (id: Mode): RenderElement => (
      <Button
        key={`mode-${id}`}
        label={MODE_LABEL[id]}
        variant={mode === id ? 'primary' : undefined}
        dimColor={mode !== id}
        onPress={() => setMode($, id)}
      />
    )

    // Cartões dos modelos: nativos e clicáveis (o nome é o botão). Duas linhas de conteúdo.
    const cardGap = 2
    const cardCells = Math.floor((cols - 2 - cardGap * 3) / 4)
    const inner = Math.max(8, cardCells - 4)
    const card = (m: (typeof MODELS)[number]): RenderElement => {
      const isSel = choice.model === m.id
      const isSug = suggestion?.model === m.id
      const fitv = suggestion?.fits[m.id]
      const barN = Math.max(3, inner - 11)
      const filled = fitv === undefined ? 0 : Math.round((fitv / 100) * barN)
      return (
        <Box
          key={`card-${m.id}`}
          flexDirection="column"
          width={cardCells}
          borderStyle="round"
          borderColor={isSel ? m.color : undefined}
          borderDimColor={!isSel}
          backgroundColor={isSel && isDesktop ? `${m.color}1f` : undefined}
          paddingX={1}
        >
          <Box flexDirection="row" alignItems="center" gap={1}>
            <Button
              key={`m-${m.id}`}
              label={m.name}
              variant={isSel ? 'primary' : undefined}
              dimColor={!isSel}
              onPress={() => pickModel($, m.id)}
            />
            <Box flexGrow={1} />
            <Text dimColor>{'$'.repeat(m.cost)}</Text>
          </Box>
          {fitv !== undefined ? (
            <Box flexDirection="row" gap={1}>
              <Box flexDirection="row">
                <Text color={m.color}>{'━'.repeat(filled)}</Text>
                <Text dimColor>{'━'.repeat(barN - filled)}</Text>
              </Box>
              <Text color={isSug ? m.color : undefined} dimColor={!isSug} bold={isSug}>
                {`${fitv}%${isSug ? ' ★' : ''}`}
              </Text>
            </Box>
          ) : (
            <Text color={isSel ? m.color : undefined} dimColor={!isSel}>
              {fit(m.tagline, inner)}
            </Text>
          )}
        </Box>
      )
    }

    // Espaço vertical entre os blocos. No desktop os cartões e o envio em espera são
    // blocos com fundo, sem borda (borda custa duas linhas), o que deixa altura para
    // as margens. Elas entram por prioridade: entre cartões e esforço, entre esforço e
    // "Rodar em", acima do bloco seguinte e, por fim, entre o cabeçalho e os cartões.
    const tiles = full && Boolean(Client)
    // O envio em espera tem contorno (duas linhas); no desktop o conteúdo cabe numa linha.
    const heldOneRow = isDesktop
    const heldRows = held ? (heldOneRow ? 3 : 4) : 0
    const base = 1 + (full ? (tiles ? 2 : 4) : 1) + 1 + 1 + heldRows
    // A barra mostra só a tarefa mais recente e, abaixo, o acesso à lista completa.
    // Durante a espera, só a linha da tarefa: a espera dura segundos.
    // Durante a espera, a linha da tarefa só aparece se sobrar altura depois das margens.
    const withAll = tasks.length > 0 && !held
    const showLatest = tasks.length > 0 && (!held || rowsMax - base >= 5)
    const taskWant = showLatest ? (withAll ? 2 : 1) : 0
    const spare = Math.max(0, Math.min(5, rowsMax - base - taskWant))
    const gapEffort = spare >= 1 ? 1 : 0
    const gapRodar = spare >= 2 ? 1 : 0
    const gapBelow = spare >= 3 ? 1 : 0
    const gapCards = spare >= 4 ? 1 : 0
    const gapTasks = held && spare >= 5 ? 1 : 0
    const latest = showLatest ? ordered[0] : undefined

    const left = held && held.secondsLeft !== null ? held.secondsLeft : held?.thinking ? 0 : COUNTDOWN
    const heldState = !held
      ? ''
      : held.thinking
        ? 'consultando o Haiku…'
        : held.secondsLeft !== null
          ? `envia em ${held.secondsLeft}s`
          : 'aguardando você'
    const heldDest = `→ ${route === 'agent' ? 'agente paralelo' : 'esta conversa'}${destNote}${ultra && route === 'agent' ? ' (Ultracode vira xhigh)' : ''}`
    // Na linha única, o destino só aparece no modo Automático (nos outros, o botão já diz).
    const heldInfo = mode === 'auto' || (ultra && route === 'agent') ? `${heldState} ${heldDest}` : heldState
    const HELD_BAR = 8
    const barFilled = Math.round((left / COUNTDOWN) * HELD_BAR)
    // Letras do título: o que sobra da linha, com texto proporcional (cerca de 1,25 por célula); os botões ocupam 23 ou 27.
    const heldTitleChars = Math.max(12, Math.floor((cols - 2 - 4 - 4 - HELD_BAR - 8 - heldInfo.length / 1.25 - (held && (held.thinking || held.secondsLeft !== null) ? 27 : 23)) * 1.25))

    return (
      <Box flexDirection="column" paddingX={1}>
        {/* cabeçalho: marca e estado */}
        <Box flexDirection="row" gap={2} alignItems="center">
          <Text color="claude" bold>◆ Maestro</Text>
          <Text dimColor>{fit(status, statusCells)}</Text>
          <Box flexGrow={1} />
          {wide && (
            <Button key="confirm" label={confirm ? 'Confirmar envio ✓' : 'Confirmar envio'} dimColor={!confirm} onPress={() => setConfirm($, !confirm)} />
          )}
          <Button key="collapse" label="Recolher" role="dismiss" dimColor onPress={() => update($, collapsedA, () => true)} />
        </Box>

        {/* modelos */}
        {tiles && Client ? (
          <Box marginTop={gapCards}>
            <Client
              key="cards"
              module="./cards.tsx"
              width={cols - 2}
              props={{
                cardCells,
                gap: cardGap,
                cards: MODELS.map(m => ({
                  id: m.id,
                  name: m.name,
                  color: m.color,
                  cost: m.cost,
                  tagline: m.tagline,
                  fit: suggestion ? (suggestion.fits[m.id] ?? 0) : null,
                  isSel: choice.model === m.id,
                  isSug: suggestion?.model === m.id,
                })),
              }}
            />
          </Box>
        ) : full ? (
          <Box flexDirection="row" gap={cardGap} marginTop={gapCards}>
            {MODELS.map(card)}
          </Box>
        ) : (
          <Box flexDirection="row" gap={2} alignItems="center" marginTop={gapCards}>
            <Text dimColor>Modelo</Text>
            <Box flexDirection="row" gap={1} alignItems="center">
              {MODELS.map(m => (
                <Box key={`mm-${m.id}`} flexDirection="row" alignItems="center">
                  <Text color={m.color}>● </Text>
                  <Button
                    key={`m-${m.id}`}
                    label={`${m.name}${suggestion?.model === m.id ? ' ★' : ''}`}
                    variant={choice.model === m.id ? 'primary' : undefined}
                    dimColor={choice.model !== m.id}
                    onPress={() => pickModel($, m.id)}
                  />
                </Box>
              ))}
            </Box>
          </Box>
        )}

        {/* esforço e Ultracode */}
        <Box flexDirection="row" gap={2} alignItems="center" marginTop={gapEffort}>
          <Box width={9}>
            <Text dimColor>Esforço</Text>
          </Box>
          {Svg && <Svg key="meter" source={effortMeter(ultra ? 'max' : effort, sel.color)} alt={`Esforço ${ultra ? 'Ultracode' : effort}`} />}
          <Box flexDirection="row" gap={1} alignItems="center">
            {sel.efforts.map(ef => (
              <Button
                key={`e-${ef}`}
                label={ef}
                variant={!ultra && effort === ef ? 'primary' : undefined}
                dimColor={ultra || effort !== ef}
                onPress={() => pickEffort(ef)}
              />
            ))}
            <Button
              key="e-ultracode"
              label="Ultracode"
              variant={ultra ? 'primary' : undefined}
              dimColor={!ultra}
              onPress={pickUltra}
            />
          </Box>
          <Box flexGrow={1} />
          {choice.isOverride && suggestion && <Button key="reset" label="↺ Sugestão" dimColor onPress={resetChoice} />}
          {draft.trim() && !held && (
            <Button key="ai" label={aiBusy ? 'Consultando…' : 'Haiku opina'} dimColor onPress={() => (aiBusy ? undefined : askHaiku($))} />
          )}
        </Box>

        {/* onde rodar, com a explicação do modo escolhido */}
        <Box flexDirection="row" gap={2} alignItems="center" marginTop={gapRodar}>
          <Box width={9}>
            <Text dimColor>Rodar em</Text>
          </Box>
          <Box flexDirection="row" gap={1} alignItems="center">
            {modeButton('auto')}
            {modeButton('here')}
            {modeButton('agent')}
          </Box>
          <Text dimColor>
            {isDesktop
              ? // texto proporcional: cabem cerca de 1,25 letra por célula
                clip(modeHint, Math.max(8, Math.floor((cols - 2 - 11 - 39 - (route === 'agent' ? 15 : 0) - 2) * 1.25)))
              : fit(modeHint, cols - 2 - 9 - 48 - (route === 'agent' ? 18 : 0) - 6)}
          </Text>
          <Box flexGrow={1} />
          {route === 'agent' && (
            <Button
              key="iso"
              label={choice.isolated ? 'Cópia isolada ✓' : 'Cópia isolada'}
              variant={choice.isolated ? 'primary' : undefined}
              dimColor={!choice.isolated}
              onPress={() => update($, choiceA, c => ({ ...c, isolated: !c.isolated }))}
            />
          )}
        </Box>

        {/* envio em espera: contorno arredondado na cor do modelo e fundo leve no desktop */}
        {held && (
          <Box
            flexDirection="column"
            marginTop={gapBelow}
            paddingX={1}
            borderStyle="round"
            borderColor={sel.color}
            backgroundColor={isDesktop ? `${sel.color}1a` : undefined}
          >
            {heldOneRow ? (
              // Desktop: uma linha só (o modelo e o esforço já estão marcados acima).
              <Box flexDirection="row" gap={2} alignItems="center">
                <Box flexDirection="row" gap={1}>
                  <Text color={sel.color} bold>{held.thinking ? '◌' : '▶'}</Text>
                  <Text bold>{clip(held.text, heldTitleChars)}</Text>
                </Box>
                <Box flexDirection="row">
                  <Text color={sel.color}>{'━'.repeat(barFilled)}</Text>
                  <Text dimColor>{'━'.repeat(HELD_BAR - barFilled)}</Text>
                </Box>
                <Text dimColor>{heldInfo}</Text>
                <Box flexGrow={1} />
                <Box flexDirection="row" gap={1}>
                  <Button
                    key="send-now"
                    label={held.thinking || held.secondsLeft !== null ? 'Enviar agora' : 'Enviar'}
                    variant="primary"
                    onPress={() => fireHeld($, held.id)}
                  />
                  <Button key="cancel" label="Cancelar" dimColor onPress={() => cancelHeld($)} />
                </Box>
              </Box>
            ) : (
              <Box flexDirection="column">
                <Box flexDirection="row" gap={1}>
                  <Text color={sel.color} bold>{held.thinking ? '◌' : '▶'}</Text>
                  <Text bold>{fit(held.text, cols - 10)}</Text>
                </Box>
                <Box flexDirection="row" gap={2} alignItems="center">
                  {pill(choice.model, effort, 'pill-h', ultra && route !== 'agent')}
                  <Text dimColor>{heldDest}</Text>
                  <Box flexDirection="row">
                    <Text color={sel.color}>{'━'.repeat(left)}</Text>
                    <Text dimColor>{'━'.repeat(COUNTDOWN - left)}</Text>
                  </Box>
                  <Text dimColor>{heldState}</Text>
                  <Box flexGrow={1} />
                  <Box flexDirection="row" gap={1}>
                    <Button
                      key="send-now"
                      label={held.thinking || held.secondsLeft !== null ? 'Enviar agora' : 'Enviar'}
                      variant="primary"
                      onPress={() => fireHeld($, held.id)}
                    />
                    <Button key="cancel" label="Cancelar" dimColor onPress={() => cancelHeld($)} />
                  </Box>
                </Box>
              </Box>
            )}
          </Box>
        )}

        {/* tarefas: só a mais recente; a lista completa abre como os detalhes */}
        {latest && (
          <Box flexDirection="column" marginTop={held ? gapTasks : gapBelow}>
            {taskRow(latest, false)}
            {withAll && (
            <Box flexDirection="row" gap={2} alignItems="center">
              <Button
                key="all-tasks"
                label={tasks.length > 1 ? `Ver todas as tarefas (${tasks.length}) ›` : 'Ver tarefas ›'}
                plain
                onPress={() => {
                  listPage = 0
                  return update($, viewA, () => LIST_VIEW)
                }}
              />
              <Text dimColor>{fit(counts, cols - 40)}</Text>
            </Box>
            )}
          </Box>
        )}
      </Box>
    )
  })
}
