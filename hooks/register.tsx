import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register, RenderElement } from 'claude-code'

import type { Action, Choice, DuetoState, VoiceState, Effort, Flow, HistoryEntry, LastRun, Mode, ModelId, Pending, Phase, PhaseChoice, Suggestion, Task, TurnChoice } from '../types'
import { effortMeter, modelPill, modelPillDuo } from './art'
import { HELPER_TYPE, MODELS, agentType, canHelp, costOf, family, fitEffort, fmtUsd, model } from './models'
import { AI_PROMPT, capAuto, duetFor, parseAi, recommend } from './recommend'
import { CALIBRATION } from './calibration'
import { EXEC_HEAD, EXEC_MARK, EXEC_NOTE, PLAN_DONE, PLAN_MARK, execAgentPrompt, withPlan } from './duet'
import { mergeYours, pulseFor, questionIn, questionView, readActivity, wrapLines } from './activity'
import { clip, describeTool, edgeTags, fmtDur, fmtTok, hasNoticeBlocks, humanPart, isLive, isPerson, isTaskText, resolveRoute, titleOf, uid, voiceSignal } from './util'

type Engine = EngineInterface

const VERSION = '0.12.0'
const COUNTDOWN = 15

// Nome do plugin: chave do estado, prefixo dos tipos de agente e origem das mensagens.
const PLUGIN = 'azape-maestro'
const AGENT = `${PLUGIN}:`
const draftA = atom({ plugin: 'azape-maestro', key: 'draft' } as const, '')
const suggestionA = atom({ plugin: 'azape-maestro', key: 'suggestion' } as const, null)
const choiceA = atom({ plugin: 'azape-maestro', key: 'choice' } as const, {
  model: 'sonnet',
  effort: 'medium',
  ultra: false,
  isOverride: false,
  isolated: false,
  helper: false,
})
const tasksA = atom({ plugin: 'azape-maestro', key: 'tasks' } as const, [])
const viewA = atom({ plugin: 'azape-maestro', key: 'view' } as const, '')
const nowA = atom({ plugin: 'azape-maestro', key: 'now' } as const, 0)
const aiBusyA = atom({ plugin: 'azape-maestro', key: 'aiBusy' } as const, false)
const modeA = atom({ plugin: 'azape-maestro', key: 'mode' } as const, 'auto')
const collapsedA = atom({ plugin: 'azape-maestro', key: 'collapsed' } as const, false)
const lastRunA = atom({ plugin: 'azape-maestro', key: 'lastRun' } as const, null)
const heldA = atom({ plugin: 'azape-maestro', key: 'held' } as const, null)
const confirmA = atom({ plugin: 'azape-maestro', key: 'confirm' } as const, true)
const mainBusyA = atom({ plugin: 'azape-maestro', key: 'mainBusy' } as const, false)
// O que precisa sobreviver a uma recarga do mod (o motor recarrega o módulo quando o
// processo de hooks reinicia, e as variáveis do módulo voltam ao zero): as escolhas à
// espera do turno, as escolhas dos turnos em andamento, o último sinal de vida da
// conversa e se esta sessão já mostrou alguma tela.
const pendingA = atom({ plugin: 'azape-maestro', key: 'pending' } as const, [])
const turnsA = atom({ plugin: 'azape-maestro', key: 'turns' } as const, {})
const beatA = atom({ plugin: 'azape-maestro', key: 'beat' } as const, 0)
const hasUiA = atom({ plugin: 'azape-maestro', key: 'hasUi' } as const, false)
// Modo Dueto: a tarefa roda em duas fases, um modelo planeja e outro executa o plano.
const duetoA = atom({ plugin: 'azape-maestro', key: 'dueto' } as const, {
  active: false,
  plan: { model: 'opus', effort: 'medium' },
  edit: 'plan',
  single: false,
  planOverride: false,
})
// A tarefa em duas fases em andamento na conversa principal (ou null).
const flowA = atom({ plugin: 'azape-maestro', key: 'flow' } as const, null)
// Modo voz: enquanto valer, toda mensagem passa direto, sem contenção, troca de modelo
// ou agente. Detectado sozinho (a janela se renova a cada mensagem falada) ou ligado à mão.
const voiceA = atom({ plugin: 'azape-maestro', key: 'voice' } as const, { until: 0, forced: false, why: '' })
const VOICE_WINDOW_MS = 10 * 60 * 1000
// A cor do modo Dueto: marca, seta entre as fases e contorno do envio em espera.
const DUO = '#f0679e'
const FLOW_STALE_MS = 6 * 60 * 60 * 1000

// ── Diário de diagnóstico ───────────────────────────────────────────────
// Cada carga do módulo ganha uma marca; no diário, uma marca nova no meio de uma sessão
// mostra que o mod foi recarregado. O diário fica no armazenamento do próprio plugin no
// Claude Code (nada de arquivos soltos), com as últimas 800 linhas: sessão, envios
// (origem e o que o Maestro decidiu), turnos (modelo pedido e modelo usado) e erros.
const LOAD = Math.random().toString(36).slice(2, 6)
const DIARY_MAX = 800
let sessionTag = '?'
let diagBuf: string[] = []
let diagChain: Promise<void> = Promise.resolve()
function diag($: Engine, line: string) {
  const stamp = new Date().toISOString().slice(5, 19).replace('T', ' ')
  diagBuf.push(`${stamp} ${sessionTag}/${LOAD} ${line.replace(/\s+/g, ' ').slice(0, 320)}`)
  diagChain = diagChain
    .then(async () => {
      if (diagBuf.length === 0) return
      const rows = diagBuf
      diagBuf = []
      const old = await $.store.get('diario')
      const all = (Array.isArray(old) ? (old as string[]) : []).concat(rows)
      await $.store.set('diario', all.slice(-DIARY_MAX))
    })
    .catch(() => undefined)
}
const errText = (err: unknown) => clip(err instanceof Error ? err.message : typeof err === 'string' ? err : JSON.stringify(err ?? 'sem detalhe'), 160)

const AGENT_PROMPT = `You are a software engineering agent dispatched from the Maestro panel to work in the user's repository on one task.
Work autonomously with the tools you have: read before you edit, keep changes minimal and consistent with the codebase conventions (follow CLAUDE.md / AGENTS.md when present), and verify your work by running the project's tests, linters or build when they exist.
Do not commit, push or open pull requests unless the task asks for it. Never run destructive commands (rm -rf, git reset --hard, dropping data) unless the task explicitly asks.
If the task is ambiguous, take the most reasonable reading and state the assumption in your report.
If you truly cannot continue without a decision only the user can make (an irreversible choice, missing credentials, two valid directions with very different costs), do not guess and do not use AskUserQuestion: the user is not watching your run. Finish your turn with a last paragraph that starts with "Pergunta para você:" followed by the question(s), with the options you see, and stop. The panel shows it to the user and you will be resumed with the answer.
Finish with a short report in the same language the task was written in: what you changed (files), how you verified it, and what is left open or risky.`

// O ajudante do Apoio Haiku: lê, busca, consulta e resume para o modelo principal.
const HELPER_PROMPT = `You are the Haiku support agent of the Maestro panel. A stronger lead model delegates reading-heavy work to you so it can keep its own context and budget for reasoning: searching the codebase, reading files and logs, querying tools (Jira, Slack, databases, documentation) and summarizing what you find.
Never edit files and never run commands that change state (no installs, writes, git commits, deploys, migrations). Reading commands are fine.
Be fast and frugal: go straight to the relevant places, stop once you have what was asked.
Return a compact, factual report: what you found, with file paths and line numbers, ticket ids or record ids, quoting only the essential lines. State plainly what you could not find or could not verify. Write in the language of the request.`

// Nota que acompanha a tarefa quando o Apoio Haiku está ligado. Na conversa, a linha
// da mensagem aparece sem ela (o modelo a lê; você não precisa vê-la).
const NOTE_MARK = '[Maestro: apoio Haiku ligado]'
const HELPER_NOTE = `${NOTE_MARK} Delegue ao agente ${AGENT}${HELPER_TYPE} (Haiku 5.5, rápido e barato) o trabalho de leitura em volume: varrer o código, ler muitos arquivos ou logs, consultar Jira, Slack, banco ou documentação, e resumir o que encontrar. Pode chamar vários em paralelo, cada um com um recorte claro. Fique com o raciocínio, as decisões e as edições, e confira você mesmo os achados críticos antes de agir. Se a ferramenta de agentes não estiver disponível, siga sozinho.`
const withNote = (text: string, helper: boolean) => (helper ? `${text}\n\n${HELPER_NOTE}` : text)

const stripNote = (text: string) => {
  const cuts = [NOTE_MARK, PLAN_MARK, EXEC_MARK].map(m => text.indexOf(m)).filter(i => i >= 0)
  return cuts.length ? text.slice(0, Math.min(...cuts)).trimEnd() : text
}

// Mensagens que o Maestro acabou de enviar (ou está segurando): um reenvio igual, que o
// app faz quando acha que a mensagem se perdeu, é descartado em vez de analisado de novo.
const recentLaunches: { key: string; at: number }[] = []
const DUP_WINDOW = 2 * 60 * 1000
function rememberLaunch(text: string) {
  const cutoff = Date.now() - DUP_WINDOW
  while (recentLaunches.length && recentLaunches[0]!.at < cutoff) recentLaunches.shift()
  recentLaunches.push({ key: norm(text), at: Date.now() })
}
const isRecentLaunch = (text: string) => {
  const k = norm(text)
  const cutoff = Date.now() - DUP_WINDOW
  return recentLaunches.some(l => l.key === k && l.at >= cutoff)
}

// Escolhas à espera do turno da conversa, na ordem de envio. Casadas pelo texto da
// mensagem: uma mensagem na fila pode começar minutos depois, e avisos de agentes
// podem abrir turnos no meio do caminho. Ficam no estado da sessão, não em variável
// do módulo, para não se perderem se o mod recarregar entre o envio e o turno.
const norm = (t: string) => t.replace(/\s+/g, ' ').trim().slice(0, 80)
const samePending = (a: Pending, b: Pending) => a.at === b.at && a.text === b.text
async function queueMain($: Engine, p: Pending) {
  const cutoff = Date.now() - 30 * 60 * 1000
  await update($, pendingA, list => [...list.filter(x => x.at >= cutoff), p])
}
async function dropPending($: Engine, p: Pending) {
  await update($, pendingA, list => list.filter(x => !samePending(x, p)))
}
async function takeMain($: Engine, turnText: string): Promise<Pending | undefined> {
  const t = norm(turnText)
  if (!t) return undefined
  const p = (await read($, pendingA)).find(x => t.includes(norm(x.text)) || norm(x.text).includes(t))
  if (p) await dropPending($, p)
  return p
}
// A escolha de cada turno em andamento: na memória e, como reserva, no estado.
const turnChoice = new Map<string, TurnChoice>()
async function setTurn($: Engine, turnId: string, c: TurnChoice) {
  turnChoice.set(turnId, c)
  const cutoff = Date.now() - 6 * 60 * 60 * 1000
  await update($, turnsA, all => ({ ...Object.fromEntries(Object.entries(all).filter(([, v]) => v.at >= cutoff)), [turnId]: c }))
}
async function getTurn($: Engine, turnId: string): Promise<TurnChoice | undefined> {
  const c = turnChoice.get(turnId) ?? (await read($, turnsA))[turnId]
  if (c) turnChoice.set(turnId, c)
  return c
}
async function endTurn($: Engine, turnId: string) {
  turnChoice.delete(turnId)
  if (turnId in (await read($, turnsA))) await update($, turnsA, all => Object.fromEntries(Object.entries(all).filter(([k]) => k !== turnId)))
}
// A conversa conta como ocupada enquanto um turno dá sinal de vida. Sem sinal por muito
// tempo (o fim do turno não chegou ao mod, por exemplo numa recarga), deixa de contar.
const BEAT_STALE_MS = 20 * 60 * 1000
async function mainIsBusy($: Engine): Promise<boolean> {
  if (!(await read($, mainBusyA))) return false
  if (Date.now() - (await read($, beatA)) < BEAT_STALE_MS) return true
  await update($, mainBusyA, () => false)
  diag($, 'conversa ocupada sem sinal de vida há mais de 20 min: liberada')
  return false
}
// Ajudantes do Apoio Haiku em andamento: id do agente -> tarefa que o chamou.
const helperOf = new Map<string, string>()
// Ultracode na sessão, como o /effort respondeu por último; null enquanto não sabemos.
let sessionUltra: boolean | null = null
// Linhas do /effort que o próprio Maestro dispara ficam fora da conversa.
let hideOutputs = 0
const hiddenRows = new Set<string>()
const turnText = new Map<string, string>()
const early = new Map<string, Action[]>()
let currentMain: string | null = null
let observedDraft = false
// Ditado no terminal: o campo foi preenchido pelo motor (ditado, colagem do app) sem
// nenhuma tecla da pessoa desde que esvaziou. Só vale onde o mod vê as teclas.
let typedSinceClear = false
let lastChangeKind = ''
let bandRenders = 0
// A mensagem segurada que a barra já desenhou (id) e desde quando ela está segurada.
// A contagem só começa depois que você consegue ver a barra com a mensagem: numa
// sessão nova, a barra aparece segundos depois do envio, enquanto o mod carrega.
let heldShown: string | null = null
// Sem barra nenhuma por este tempo, a tarefa segue com a sugestão, para não ficar presa.
const HELD_BLIND_MS = 45 * 1000
// Alguma tela já se mostrou nesta sessão (REPL, app desktop conectado, barra desenhada).
// Em modo sem tela (claude -p, SDK sem app) continua false e o Maestro nunca segura.
let uiKnown = false
// Uma tela se mostrou: vale para o resto da sessão (estado) e ensina o Maestro que
// sessões abertas deste jeito (mesmo ponto de entrada) têm tela, para que a primeira
// mensagem de uma sessão nova já seja segurada, antes de o app terminar de conectar.
let uiMarked = false
// Sessões anteriores já mostraram a barra: no app desktop a sessão abre sem tela e a
// conecta depois. Vale só para mensagens digitadas no campo (origem composer), nunca
// para scripts e claude -p.
let uiRemembered = false
async function markUi($: Engine, how: string) {
  uiKnown = true
  if (uiMarked) return
  uiMarked = true
  try {
    if (!(await read($, hasUiA))) await update($, hasUiA, () => true)
    const seen = ((await $.store.get('uiSeen')) ?? {}) as Record<string, boolean>
    if (!seen.tela) await $.store.set('uiSeen', { ...seen, tela: true })
    diag($, `tela: ${how}`)
  } catch (err) {
    diag($, `tela: ${how}, sem gravar (${errText(err)})`)
  }
}
const LIST_VIEW = '__list'
// Página atual da lista de tarefas (0 = mais recentes).
let listPage = 0
// Detalhe da tarefa: aba aberta (atividade ou saída do agente) e quantas linhas da
// saída estão roladas para cima a partir do fim. Voltam ao padrão ao abrir outra tarefa.
let detailTab: 'activity' | 'output' = 'activity'
let outBack = 0
let detailOf = ''
// Linha da pergunta do agente no topo da janela, e de qual pergunta.
let qTop = 0
let qOf = ''
let lastBand: { surface: string; maxRows: number; cols: number; at: number } | null = null

// Últimos envios e o que o Maestro fez com cada um, para o /maestro status.
const submitLog: { at: number; kind: string; text: string; what: string }[] = []
function logSubmit($: Engine, kind: string | undefined, text: string, what: string, extra = '') {
  diag($, `envio [${kind ?? 'sem origem'}${extra}] ${what} "${clip(text, 40)}"`)
  submitLog.push({ at: Date.now(), kind: `${kind ?? 'sem origem'}${extra}`, text: text.slice(0, 50), what })
  while (submitLog.length > 30) submitLog.shift()
}

// ── Ações ────────────────────────────────────────────────────────────────

async function patchTask($: Engine, id: string, fn: (t: Task) => Task) {
  await update($, tasksA, list => list.map(t => (t.id === id ? fn(t) : t)))
}

async function refreshStatus($: Engine) {
  const tasks = await read($, tasksA)
  const agents = tasks.filter(t => t.kind === 'agent' && isLive(t)).length
  const main = tasks.find(t => t.id === currentMain)
  const last = await read($, lastRunA)
  const label = (id: string, ef: string, ultra?: boolean) => `${model(id).name}, esforço ${ef}${ultra ? ' com Ultracode' : ''}`
  const parts: string[] = []
  if (main) parts.push(`${main.phase === 'plan' ? 'Planejando' : main.phase === 'exec' ? 'Executando o plano' : 'Respondendo'} com ${label(main.model, main.effort, main.ultra)}`)
  else if (last) parts.push(`Última resposta com ${label(last.model, last.effort, last.ultra)}`)
  if (agents > 0) parts.push(`${agents} ${agents > 1 ? 'agentes' : 'agente'} em paralelo`)
  const waiting = tasks.filter(t => t.status === 'waiting').length
  if (waiting > 0) parts.push(`${waiting} ${waiting > 1 ? 'agentes aguardando' : 'agente aguardando'} você`)
  $.ui.status(parts.length ? parts.join('  ·  ') : undefined)
}

async function resetDraft($: Engine) {
  await update($, draftA, () => '')
  await update($, suggestionA, () => null)
  // Worktree vale por tarefa: ele muda para onde a tarefa vai, então não fica ligado para a próxima.
  await update($, choiceA, c => ({ ...c, ultra: false, helper: false, isolated: false, isOverride: false }))
  await update($, duetoA, (d): DuetoState => (d.planOverride || d.edit !== 'plan' ? { ...d, planOverride: false, edit: 'plan' } : d))
}

// Aplica uma sugestão à escolha. No Dueto, a escolha normal é a fase de execução e a
// fase de plano fica no estado do Dueto. Sem `force`, o que você escolheu à mão fica.
async function applySuggestion($: Engine, s: Suggestion, o: { force?: boolean; keepUltra?: boolean } = {}) {
  const d = await read($, duetoA)
  const duet = d.active ? (s.duet ?? duetFor(s.model, s.effort)) : null
  const pick: PhaseChoice = duet ? duet.exec : { model: s.model, effort: s.effort }
  const helper = s.helper && canHelp(pick.model)
  await update($, choiceA, c =>
    c.isOverride && !o.force ? c : { ...c, model: pick.model, effort: pick.effort, ultra: o.keepUltra ? c.ultra : false, helper, isOverride: false },
  )
  if (duet)
    await update($, duetoA, x =>
      x.planOverride && !o.force
        ? x
        : { ...x, plan: duet.plan, single: duet.single, planOverride: false, edit: duet.single ? 'exec' : o.force ? 'plan' : x.edit },
    )
}

async function voiceOn($: Engine): Promise<boolean> {
  const v: VoiceState = await read($, voiceA)
  return v.forced || v.until > Date.now()
}

async function setVoice($: Engine, v: VoiceState) {
  await update($, voiceA, () => v)
  $.ui.invalidate('ui.render')
}

async function toggleDueto($: Engine) {
  await pauseHeld($)
  const active = !(await read($, duetoA)).active
  await update($, duetoA, (d): DuetoState => ({ ...d, active, edit: 'plan', planOverride: false }))
  await $.store.set('dueto', active).catch(() => undefined)
  diag($, `modo Dueto ${active ? 'ligado' : 'desligado'}`)
  const s = await read($, suggestionA)
  if (s) await applySuggestion($, s)
}

async function setDraft($: Engine, text: string) {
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
  await applySuggestion($, s)
}

async function dispatchAgent(
  $: Engine,
  prompt: string,
  choice: Choice,
  o: { phase?: Phase; execNext?: Task['execNext']; spawnPrompt?: string } = {},
): Promise<void> {
  rememberLaunch(prompt)
  const effort = fitEffort(choice.model, choice.effort)
  const helper = choice.helper && canHelp(choice.model)
  const task: Task = {
    id: uid(),
    kind: 'agent',
    prompt,
    title: titleOf(prompt),
    model: choice.model,
    effort,
    helper,
    isolated: choice.isolated,
    status: 'starting',
    startedAt: Date.now(),
    tools: 0,
    actions: [],
    ...(o.phase ? { phase: o.phase } : {}),
    ...(o.execNext ? { execNext: o.execNext } : {}),
  }
  await update($, tasksA, list => [task, ...list].slice(0, 60))
  await refreshStatus($)

  try {
    const r = await $.agent.spawn({
      prompt: o.spawnPrompt ?? withNote(prompt, helper),
      description: clip(`${o.phase === 'plan' ? 'Plano: ' : o.phase === 'exec' ? 'Execução: ' : ''}${task.title}`, 40),
      subagentType: `${AGENT}${agentType(choice.model, effort, choice.isolated)}`,
    })
    if (r.deny !== undefined) {
      await patchTask($, task.id, t => ({ ...t, status: 'error', error: r.deny, endedAt: Date.now() }))
    } else {
      const agentId = r.agentId
      diag($, `agente iniciado${o.phase ? ` (dueto, ${o.phase === 'plan' ? 'plano' : 'execução'})` : ''}: ${choice.model}/${effort} id ${agentId ?? 'desconhecido'}`)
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

async function ensureUltra($: Engine, want: boolean): Promise<boolean> {
  if (!needsUltraChange(want)) return true
  hideOutputs += 1
  try {
    const r = await $.command.run({ command: 'effort', args: want ? 'ultracode' : 'ultracode off' })
    const text = r.text ?? ''
    if (want && /needs|not available|isn't available|unavailable|valid options|indispon/i.test(text)) {
      sessionUltra = false
      const onModel = text.match(/isn't available on ([^.]+)\./i)?.[1]
      $.ui.toast(
        /workflow/i.test(text)
          ? 'Ultracode indisponível: ative "dynamic workflows" em /config. A tarefa segue sem Ultracode, no esforço escolhido.'
          : onModel
            ? `O Ultracode não está disponível para ${onModel} (modelo da sessão). A tarefa segue sem Ultracode, no esforço escolhido.`
            : 'O Ultracode não ligou nesta sessão. A tarefa segue sem Ultracode, no esforço escolhido.',
        { timeoutMs: 8000 },
      )
      return false
    }
    sessionUltra = want
    return true
  } catch {
    hideOutputs = Math.max(0, hideOutputs - 1)
    if (want) $.ui.toast('Não consegui ligar o Ultracode daqui. A tarefa segue sem Ultracode, no esforço escolhido.', { timeoutMs: 8000 })
    return false
  }
}

function ultraSkippedToast($: Engine, choice: Choice, effort: Effort) {
  $.ui.toast(
    `Ultracode só roda na conversa principal. O agente paralelo segue com ${model(choice.model).name}, esforço ${effort}, sem Ultracode.`,
    { timeoutMs: 8000 },
  )
}

// Envia de verdade: na conversa (se livre) ou como agente paralelo, conforme o modo.
// `text` é a parte escrita pela pessoa (decide e casa com o turno); `raw`, quando
// vem, é a mensagem inteira, com os blocos que o app anexou, e é o que volta à conversa.
// Dueto num agente paralelo: o agente de plano investiga e, quando termina, o Maestro
// despacha o agente de execução com o plano inteiro (ver continueDuet).
async function dispatchPlanner($: Engine, text: string, choice: Choice, plan: PhaseChoice) {
  const effort = fitEffort(choice.model, choice.effort)
  const planEffort = fitEffort(plan.model, plan.effort)
  const planHelper = choice.helper && canHelp(plan.model)
  await dispatchAgent(
    $,
    text,
    { model: plan.model, effort: planEffort, ultra: false, isOverride: false, isolated: false, helper: planHelper },
    {
      phase: 'plan',
      execNext: { model: choice.model, effort, helper: choice.helper && canHelp(choice.model), isolated: choice.isolated },
      spawnPrompt: withPlan(withNote(text, planHelper)),
    },
  )
}

const duetStarted = new Set<string>()
async function continueDuet($: Engine, id: string) {
  if (duetStarted.has(id)) return
  const t = (await read($, tasksA)).find(x => x.id === id)
  if (!t || t.phase !== 'plan' || !t.execNext || t.status !== 'done') return
  duetStarted.add(id)
  const nx = t.execNext
  await patchTask($, id, x => ({ ...x, execNext: undefined }))
  const plan = (t.answer || t.output || '').trim()
  if (plan.length < 40) {
    $.ui.toast('Dueto: o agente de plano terminou sem um plano; a execução não foi iniciada.', { timeoutMs: 10000 })
    diag($, 'dueto (agente): plano vazio, execução não iniciada')
    return
  }
  diag($, `dueto (agente): plano pronto (${plan.length} letras), execução com ${nx.model}/${nx.effort}`)
  $.ui.toast(`Plano pronto (${model(t.model).name}). Execução iniciada com ${model(nx.model).name}, esforço ${nx.effort}.`, { timeoutMs: 8000 })
  await dispatchAgent(
    $,
    t.prompt,
    { model: nx.model, effort: nx.effort, ultra: false, isOverride: false, isolated: nx.isolated, helper: nx.helper },
    { phase: 'exec', spawnPrompt: execAgentPrompt(withNote(t.prompt, nx.helper), plan) },
  )
}

// Dueto na conversa, fase 2: o modelo de execução entra na mesma conversa, com o plano
// e todo o contexto da investigação logo acima. `extra` é um recado seu para a execução.
async function launchExec($: Engine, flowId: string, choice: Choice, extra = '') {
  const flow = await read($, flowA)
  if (!flow || flow.id !== flowId) return
  await update($, flowA, () => null)
  const effort = fitEffort(choice.model, choice.effort)
  const ultraOn = await ensureUltra($, choice.ultra)
  const helper = choice.helper && canHelp(choice.model)
  const text = `${EXEC_HEAD}${clip(flow.text, 400)}`
  const pending: Pending = { text, model: choice.model, effort, ultra: choice.ultra && ultraOn, helper, at: Date.now(), phase: 'exec', flowId }
  await queueMain($, pending)
  rememberLaunch(text)
  diag($, `dueto: executa na conversa com ${choice.model}/${effort}${pending.ultra ? ' ultracode' : ''}${helper ? ' +apoio' : ''} "${clip(flow.text, 40)}"`)
  try {
    const note = extra.trim() ? `${EXEC_NOTE} Recado do usuário para a execução: ${extra.trim()}` : EXEC_NOTE
    await $.prompt.submit({ text: `${withNote(text, helper)}\n\n${note}`, asUser: true })
  } catch (err) {
    await dropPending($, pending)
    diag($, `ERRO ao enviar a execução: ${errText(err)}`)
    $.ui.toast(`Não consegui iniciar a execução do plano (${clip(err instanceof Error ? err.message : String(err), 80)})`)
  }
}

// O turno de plano terminou: pergunta para você, plano pronto (segura a execução para
// você confirmar) ou interrompido (nada roda).
async function planFinished($: Engine, flowId: string, reason: string, answer: string) {
  const flow = await read($, flowA)
  if (!flow || flow.id !== flowId) return
  if (reason !== 'answer') {
    await update($, flowA, () => null)
    diag($, `dueto: plano interrompido (${reason}), execução cancelada`)
    $.ui.toast('Dueto: o plano foi interrompido; a execução não vai rodar.', { timeoutMs: 8000 })
    return
  }
  const question = answer.includes(PLAN_DONE) ? undefined : questionIn(answer)
  if (question) {
    await update($, flowA, (f): Flow | null => (f && f.id === flowId ? { ...f, stage: 'asking' } : f))
    diag($, 'dueto: o plano parou numa pergunta')
    $.ui.toast('Dueto: o plano parou numa pergunta. Responda na conversa; a resposta volta para o modelo de plano.', { timeoutMs: 12000 })
    return
  }
  await update($, flowA, (f): Flow | null => (f && f.id === flowId ? { ...f, stage: 'ready' } : f))
  const exec: Choice = { model: flow.exec.model, effort: flow.exec.effort, ultra: flow.exec.ultra, helper: flow.exec.helper, isOverride: false, isolated: false }
  await update($, choiceA, () => exec)
  await update($, duetoA, (d): DuetoState => ({ ...d, plan: flow.plan, single: false, edit: 'exec' }))
  const gate = (await read($, confirmA)) && !(await read($, collapsedA)) && !(await read($, heldA)) && (await hasBand($, true))
  diag($, `dueto: plano pronto, execução ${gate ? 'segurada para confirmar' : 'direto'} com ${exec.model}/${exec.effort}`)
  if (gate) {
    const since = await $.clock.now()
    await update($, heldA, () => ({ id: uid(), text: flow.text, thinking: false, paused: false, secondsLeft: null, since, kind: 'exec' as const, flowId }))
    await update($, suggestionA, () => null)
    return
  }
  await launchExec($, flowId, exec)
}

async function launch($: Engine, text: string, choice: Choice, raw = text, plan: PhaseChoice | null = null): Promise<'main' | 'agent'> {
  const mode = await read($, modeA)
  const busy = await mainIsBusy($)
  const route = resolveRoute(mode, busy, choice.isolated)
  // O Ultracode não mexe no esforço: liga os fluxos de trabalho e o esforço fica o escolhido.
  const effort: Effort = fitEffort(choice.model, choice.effort)
  if (plan) {
    // Dueto: primeiro o plano; a execução vem depois, com o plano e o contexto.
    if (route === 'agent') {
      if (choice.ultra) ultraSkippedToast($, choice, effort)
      await dispatchPlanner($, text, choice, plan)
      return 'agent'
    }
    await ensureUltra($, false)
    const planEffort = fitEffort(plan.model, plan.effort)
    const planHelper = choice.helper && canHelp(plan.model)
    const flow: Flow = {
      id: uid(),
      text,
      plan: { model: plan.model, effort: planEffort },
      exec: { model: choice.model, effort, ultra: choice.ultra, helper: choice.helper && canHelp(choice.model) },
      stage: 'planning',
      at: Date.now(),
    }
    await update($, flowA, () => flow)
    const pendingPlan: Pending = { text, model: plan.model, effort: planEffort, ultra: false, helper: planHelper, at: Date.now(), phase: 'plan', flowId: flow.id }
    await queueMain($, pendingPlan)
    rememberLaunch(text)
    diag($, `dueto: planeja na conversa com ${plan.model}/${planEffort}, executa depois com ${choice.model}/${effort} "${clip(text, 40)}"`)
    try {
      await $.prompt.submit({ text: withPlan(withNote(raw, planHelper)), asUser: true })
    } catch (err) {
      await dropPending($, pendingPlan)
      await update($, flowA, () => null)
      diag($, `ERRO ao enviar o plano à conversa: ${errText(err)}`)
      $.ui.toast(`Não consegui enviar à conversa (${clip(err instanceof Error ? err.message : String(err), 80)})`)
    }
    return 'main'
  }
  if (route === 'agent') {
    // Ultracode é da conversa principal; um agente paralelo roda só com o esforço escolhido.
    if (choice.ultra) ultraSkippedToast($, choice, effort)
    await dispatchAgent($, text, { ...choice, effort, ultra: false })
    return 'agent'
  }
  const ultraOn = await ensureUltra($, choice.ultra)
  const helper = choice.helper && canHelp(choice.model)
  const pending: Pending = { text, model: choice.model, effort, ultra: choice.ultra && ultraOn, helper, at: Date.now() }
  await queueMain($, pending)
  rememberLaunch(text)
  diag($, `envia à conversa: ${choice.model}/${effort}${pending.ultra ? ' ultracode' : ''}${helper ? ' +apoio' : ''} "${clip(text, 40)}"`)
  try {
    // O motor não passa este reenvio pelo hook do próprio Maestro: ele entra direto.
    await $.prompt.submit({ text: withNote(raw, helper), asUser: true })
  } catch (err) {
    await dropPending($, pending)
    diag($, `ERRO ao enviar à conversa: ${errText(err)}`)
    $.ui.toast(`Não consegui enviar à conversa (${clip(err instanceof Error ? err.message : String(err), 80)})`)
  }
  return 'main'
}

async function fireHeld($: Engine, id: string) {
  const hd = await read($, heldA)
  if (!hd || hd.id !== id) return
  await update($, heldA, () => null)
  const choice = await read($, choiceA)
  const d = await read($, duetoA)
  await resetDraft($)
  if (hd.kind === 'exec') {
    if (hd.flowId) await launchExec($, hd.flowId, choice)
    return
  }
  await launch($, hd.text, choice, hd.raw ?? hd.text, d.active && !d.single ? d.plan : null)
}

async function cancelHeld($: Engine) {
  const hd = await read($, heldA)
  if (!hd) return
  await update($, heldA, () => null)
  await resetDraft($)
  if (hd.kind === 'exec') {
    // O plano fica na conversa; só a execução automática é cancelada.
    await update($, flowA, () => null)
    diag($, 'dueto: execução cancelada por você')
    $.ui.toast('Execução cancelada. O plano continua na conversa: para executar, peça ali mesmo.', { timeoutMs: 8000 })
    return
  }
  try {
    // No terminal devolve o texto ao campo; no app desktop o campo é do app e isto é recusado.
    await $.prompt.fill({ text: hd.text, mode: 'replace' })
  } catch {
    // sem campo para receber o texto
  }
}

async function pauseHeld($: Engine) {
  await update($, heldA, hd => (hd ? { ...hd, paused: true, secondsLeft: null } : hd))
}

async function refineHeld($: Engine, id: string, text: string, base: Suggestion | null) {
  try {
    if (base) {
      const r = await $.model.complete({
        model: 'haiku',
        prompt: AI_PROMPT(text),
        effort: 'low',
        maxTokens: 300,
        timeoutMs: 15000,
      })
      const s = r.isAnswered ? parseAi(r.text, base) : null
      const cur = await read($, heldA)
      if (s && cur && cur.id === id) {
        await update($, suggestionA, () => s)
        await applySuggestion($, s)
      } else if (cur && cur.id === id) {
        // Sem a Haiku vale a heurística, que é mais grosseira: avisa para você conferir.
        $.ui.toast('A Haiku não respondeu a tempo; vale a sugestão local. Confira o modelo antes de enviar.', { timeoutMs: 6000 })
      }
    }
  } catch {
    $.ui.toast('A Haiku não respondeu; vale a sugestão local. Confira o modelo antes de enviar.', { timeoutMs: 6000 })
  }
  // A contagem começa quando a barra mostra a mensagem (ver o relógio da barra).
  await update($, heldA, hd =>
    hd && hd.id === id ? { ...hd, thinking: false, secondsLeft: hd.paused ? null : heldShown === id ? COUNTDOWN : null } : hd,
  )
}

async function holdTask($: Engine, text: string, raw = text) {
  const base = recommend(text)
  const id = uid()
  const since = await $.clock.now()
  await update($, heldA, () => ({ id, text, thinking: true, paused: false, secondsLeft: null, raw, since }))
  await update($, draftA, () => text)
  await update($, suggestionA, () => base)
  if (base) await applySuggestion($, base, { force: true })
  void refineHeld($, id, text, base)
}

// A barra está ajustando a fase de plano (Dueto ligado, tarefa em duas fases, fase 1 marcada)?
async function editingPlan($: Engine): Promise<boolean> {
  const d = await read($, duetoA)
  return d.active && !d.single && d.edit === 'plan' && (await read($, heldA))?.kind !== 'exec'
}

async function pickModel($: Engine, id: ModelId) {
  await pauseHeld($)
  const suggestion = await read($, suggestionA)
  if (await editingPlan($)) {
    const sp = suggestion?.duet?.plan
    await update($, duetoA, (d): DuetoState => ({ ...d, plan: { model: id, effort: sp && sp.model === id ? sp.effort : capAuto(id, model(id).defaultEffort) }, planOverride: true }))
    await update($, choiceA, c => ({ ...c, isOverride: true }))
    return
  }
  // No Dueto a escolha normal é a fase de execução: a sugestão dela é a que conta.
  const sx = (await read($, duetoA)).active ? suggestion?.duet?.exec : suggestion
  await update($, choiceA, c => ({
    ...c,
    model: id,
    // Trocar de modelo não sobe o esforço sozinho: Opus e Fable entram em medium.
    effort: sx && sx.model === id ? sx.effort : capAuto(id, model(id).defaultEffort),
    // O apoio só existe acima da Haiku; ao trocar, segue a sugestão para aquele modelo.
    helper: canHelp(id) && (suggestion && suggestion.model === id ? suggestion.helper : c.helper),
    isOverride: true,
  }))
}

async function toggleHelper($: Engine) {
  await pauseHeld($)
  await update($, choiceA, c => ({ ...c, helper: canHelp(c.model) && !c.helper, isOverride: true }))
}

async function sendToTask($: Engine, task: Task, message: string) {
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
    question: undefined,
    lastActivityAt: Date.now(),
    // A posição (quantas ferramentas já tinham rodado) mantém a mensagem no lugar certo
    // quando a atividade é relida da conversa do agente.
    actions: [
      ...t.actions,
      { id: `you-${t.actions.filter(a => !a.id.startsWith('you-')).length}-${uid()}`, text: `Você: ${clip(message, 120)}`, state: 'ok' as const },
    ].slice(-80),
  }))
  await refreshStatus($)
}

// ── Atividade dos agentes paralelos ─────────────────────────────────────
// Os eventos de ferramenta de um agente que o próprio Maestro lançou não passam pelos
// hooks do Maestro. Então a atividade é lida da conversa do agente, a cada poucos
// segundos: ferramentas (com estado), o último texto que ele escreveu e se terminou.

// Quando o motor diz que o agente terminou, mas o turn.complete ainda não chegou.
const doneSeen = new Map<string, number>()

async function syncAgent($: Engine, t: Task): Promise<void> {
  if (!t.agentId) return
  const r = await $.session.messages({ agentId: t.agentId })
  if (!Array.isArray(r)) return
  const { tools, lastText } = readActivity(r)
  await patchTask($, t.id, x => {
    const merged = mergeYours(tools, x.actions)
    const sig = (acts: Action[]) => acts.map(a => `${a.id}:${a.state}`).join('|')
    const changed = sig(merged) !== sig(x.actions) || (lastText && lastText !== x.output)
    if (!changed) return x
    return {
      ...x,
      actions: merged.slice(-80),
      tools: tools.length,
      output: lastText ? lastText.slice(-6000) : x.output,
      lastActivityAt: Date.now(),
    }
  })
}

async function stopTask($: Engine, task: Task) {
  if (task.kind === 'agent' && task.agentId) {
    try {
      await $.tool.call({ tool: 'TaskStop', task_id: task.agentId })
    } catch {
      // o agente pode já ter terminado
    }
  }
  await patchTask($, task.id, t => ({ ...t, status: 'stopped', endedAt: Date.now() }))
  void finishTask($, task.id).catch(() => undefined)
  await refreshStatus($)
}

async function askHaiku($: Engine) {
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
      await applySuggestion($, s, { force: true, keepUltra: true })
    } else {
      $.ui.toast('O Haiku não respondeu em formato válido; mantive a sugestão local')
    }
  } finally {
    await update($, aiBusyA, () => false)
  }
}

async function setMode($: Engine, mode: Mode) {
  await update($, modeA, () => mode)
  await $.store.set('mode', mode)
}

async function setConfirm($: Engine, enabled: boolean) {
  await update($, confirmA, () => enabled)
  diag($, `confirmar envio ${enabled ? 'ligado' : 'DESLIGADO'}`)
  if (!enabled) $.ui.toast('Contenção desligada só nesta sessão: as mensagens vão direto, sem a contagem. Na próxima sessão volta ligada.', { timeoutMs: 8000 })
}

// Só segura o envio onde existe barra para confirmar. Em modo sem tela (claude -p,
// scripts, orquestradores) não há superfície: segurar travaria o envio para sempre.
// No app desktop o cliente pode estar conectando: espera até 3 s por ele.
async function hasBand($: Engine, typed: boolean): Promise<boolean> {
  if (bandRenders > 0 || uiKnown) return true
  if (typed && uiRemembered) return true
  try {
    if (await read($, hasUiA)) {
      uiKnown = true
      return true
    }
    for (let i = 0; i < 30; i++) {
      const s = await $.session.surfaces()
      if (s.some(x => x !== 'mobile')) {
        void markUi($, `superfície ${s.join(',')} ao enviar`)
        return true
      }
      await $.clock.sleep(100)
    }
    return false
  } catch {
    return false
  }
}

async function registerMainTask(
  $: Engine,
  turnId: string,
  fam: ModelId | undefined,
  effort: unknown,
  ultra: boolean,
  helper: boolean,
  phase?: Phase,
) {
  const raw = turnText.get(turnId)
  if (raw === undefined) return
  const shown = stripNote(humanPart(raw))
  const text = phase === 'exec' && shown.startsWith(EXEC_HEAD) ? shown.slice(EXEC_HEAD.length) : shown
  if (!text) return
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
    helper: helper || raw.includes(NOTE_MARK),
    isolated: false,
    status: 'running',
    startedAt: Date.now(),
    tools: 0,
    actions: [],
    ...(phase ? { phase } : {}),
  }
  currentMain = id
  await update($, tasksA, list => [task, ...list].slice(0, 60))
  await refreshStatus($)
}

// ── Custo, histórico e resumos ──────────────────────────────────────────

// Custo da tarefa como rodou e quanto seria se o modelo principal tivesse lido tudo.
function costs(t: Task): { cost: number; solo: number; helperShare: number } {
  const tin = t.tokensIn ?? 0
  const tout = t.tokensOut ?? 0
  const tc = t.cacheRead ?? 0
  const hin = t.helperIn ?? 0
  const hout = t.helperOut ?? 0
  const hc = t.helperCache ?? 0
  const main = t.model === 'other' ? 'sonnet' : t.model
  const cost = costOf(main, tin, tout, tc) + costOf('haiku', hin, hout, hc)
  const solo = costOf(main, tin + hin, tout + hout, tc + hc)
  const all = tin + tout + tc + hin + hout + hc
  return { cost, solo, helperShare: all > 0 ? (hin + hout + hc) / all : 0 }
}

const HISTORY_MAX = 300

async function recordHistory($: Engine, t: Task) {
  if (t.status === 'running' || t.status === 'starting') return
  const c = costs(t)
  const entry: HistoryEntry = {
    at: t.endedAt ?? Date.now(),
    kind: t.kind,
    model: t.model,
    effort: t.effort,
    helper: Boolean(t.helper),
    status: t.status,
    ms: (t.endedAt ?? Date.now()) - t.startedAt,
    tokensIn: t.tokensIn ?? 0,
    tokensOut: t.tokensOut ?? 0,
    cacheRead: t.cacheRead ?? 0,
    helperCalls: t.helperCalls ?? 0,
    helperIn: t.helperIn ?? 0,
    helperOut: t.helperOut ?? 0,
    helperCache: t.helperCache ?? 0,
    cost: c.cost,
    costSolo: c.solo,
    ...(t.phase ? { phase: t.phase } : {}),
  }
  try {
    const prev = (await $.store.get('history')) as HistoryEntry[] | undefined
    await $.store.set('history', [...(Array.isArray(prev) ? prev : []), entry].slice(-HISTORY_MAX))
  } catch {
    // histórico é só para o relatório
  }
}

// Resumo de uma linha do resultado, pela Haiku: aparece na lista e no aviso.
async function summarize($: Engine, id: string): Promise<string | undefined> {
  const t = (await read($, tasksA)).find(x => x.id === id)
  if (!t || !t.answer || t.answer.length < 60) return undefined
  try {
    const r = await $.model.complete({
      model: 'haiku',
      prompt: `Resuma em uma frase de no máximo 90 caracteres, em português, o resultado desta tarefa de programação. Diga o que foi feito ou encontrado, sem rodeios. Responda só com a frase.\n\nTarefa: ${clip(t.prompt, 400)}\n\nResultado:\n${t.answer.slice(0, 6000)}`,
      effort: 'low',
      maxTokens: 80,
      timeoutMs: 15000,
    })
    if (!r.isAnswered) return undefined
    const line = r.text.replace(/\s+/g, ' ').replace(/^["“]|["”]$/g, '').trim()
    if (!line) return undefined
    const summary = clip(line, 110)
    await patchTask($, id, x => ({ ...x, summary }))
    return summary
  } catch {
    return undefined
  }
}

// Fecha a conta de uma tarefa encerrada: histórico e resumo.
async function finishTask($: Engine, id: string): Promise<string | undefined> {
  const t = (await read($, tasksA)).find(x => x.id === id)
  if (!t) return undefined
  await recordHistory($, t)
  return t.status === 'done' ? summarize($, id) : undefined
}

// Roda as tarefas de referência pela heurística e pela Haiku e mostra onde cada um
// acerta o modelo esperado e a decisão do Apoio Haiku.
async function calibrate($: Engine): Promise<string> {
  const rows = await Promise.all(
    CALIBRATION.map(async ([expected, task, wantHelper]) => {
      const base = recommend(task)
      let ai: Suggestion | null = null
      let aiNote = 'sem resposta'
      try {
        const r = await $.model.complete({ model: 'haiku', prompt: AI_PROMPT(task), effort: 'low', maxTokens: 300, timeoutMs: 20000 })
        ai = r.isAnswered && base ? parseAi(r.text, base) : null
        aiNote = ai ? '' : r.isAnswered ? 'resposta inválida' : `falhou (${r.reason})`
      } catch {
        // mantém "sem resposta"
      }
      return { expected, task, wantHelper, base, ai, aiNote }
    }),
  )
  const label = (s: Suggestion | null) => (s ? `${s.model} · ${s.effort}${s.helper ? ' + apoio' : ''}` : '')
  const mark = (s: Suggestion | null, exp: ModelId, want: boolean) =>
    !s ? '✗' : s.model !== exp ? '✗' : s.helper !== want ? '◐' : '✓'
  const hits = (pick: (r: (typeof rows)[number]) => Suggestion | null) => ({
    model: rows.filter(r => pick(r)?.model === r.expected).length,
    helper: rows.filter(r => pick(r) && pick(r)!.helper === r.wantHelper).length,
  })
  const hd = hits(r => r.base)
  const a = hits(r => r.ai)
  return [
    `**Calibração das sugestões** (${rows.length} tarefas)`,
    '',
    '✓ modelo e apoio certos · ◐ modelo certo, apoio errado · ✗ modelo errado',
    '',
    '| Esperado | Heurística | Haiku | Tarefa |',
    '| --- | --- | --- | --- |',
    ...rows.map(
      r =>
        `| ${r.expected}${r.wantHelper ? ' + apoio' : ''} | ${mark(r.base, r.expected, r.wantHelper)} ${label(r.base) || 'nenhuma'} | ${r.ai ? `${mark(r.ai, r.expected, r.wantHelper)} ${label(r.ai)}` : r.aiNote} | ${clip(r.task, 70)} |`,
    ),
    '',
    `Modelo: heurística acertou ${hd.model} de ${rows.length}; Haiku acertou ${a.model} de ${rows.length}.`,
    `Apoio Haiku: heurística acertou ${hd.helper} de ${rows.length}; Haiku acertou ${a.helper} de ${rows.length}.`,
  ].join('\n')
}

// Relatório das tarefas encerradas: custo, tempo e acerto por modelo, com e sem apoio.
async function report($: Engine): Promise<string> {
  const raw = (await $.store.get('history')) as HistoryEntry[] | undefined
  const list = Array.isArray(raw) ? raw : []
  if (list.length === 0) return 'Maestro: nenhuma tarefa encerrada ainda. O relatório começa a contar a partir das próximas.'
  const groups = new Map<string, HistoryEntry[]>()
  for (const e of list) {
    const key = `${e.model === 'other' ? 'sessão' : e.model}${e.helper ? ' + apoio' : ''}`
    groups.set(key, [...(groups.get(key) ?? []), e])
  }
  const order = ['haiku', 'sonnet', 'sonnet + apoio', 'opus', 'opus + apoio', 'fable', 'fable + apoio', 'sessão']
  const keys = [...groups.keys()].sort((x, y) => (order.indexOf(x) + 99) % 99 - (order.indexOf(y) + 99) % 99)
  const avg = (xs: number[]) => (xs.length ? xs.reduce((p, c) => p + c, 0) / xs.length : 0)
  const total = list.reduce((p, e) => p + e.cost, 0)
  const solo = list.reduce((p, e) => p + e.costSolo, 0)
  const lines = keys.map(k => {
    const g = groups.get(k)!
    const ok = g.filter(e => e.status === 'done').length
    const share = avg(
      g.map(e => {
        const all = e.tokensIn + e.tokensOut + e.cacheRead + e.helperIn + e.helperOut + e.helperCache
        return all ? (e.helperIn + e.helperOut + e.helperCache) / all : 0
      }),
    )
    return `| ${k} | ${g.length} | ${Math.round((100 * ok) / g.length)}% | ${fmtDur(avg(g.map(e => e.ms)))} | ${fmtUsd(avg(g.map(e => e.cost)))} | ${k.includes('apoio') ? `${Math.round(share * 100)}% na Haiku, economia de ${fmtUsd(avg(g.map(e => e.costSolo - e.cost)))}` : ''} |`
  })
  // Dueto: quanto custou, em média, cada fase.
  const plans = list.filter(e => e.phase === 'plan')
  const execs = list.filter(e => e.phase === 'exec')
  const duetLine =
    plans.length + execs.length > 0
      ? [
          `Dueto: ${plans.length} ${plans.length === 1 ? 'plano' : 'planos'} (custo médio ${fmtUsd(avg(plans.map(e => e.cost)))}, tempo médio ${fmtDur(avg(plans.map(e => e.ms)))}) e ${execs.length} ${execs.length === 1 ? 'execução' : 'execuções'} (custo médio ${fmtUsd(avg(execs.map(e => e.cost)))}, tempo médio ${fmtDur(avg(execs.map(e => e.ms)))}).`,
        ]
      : []
  return [
    `**Relatório do Maestro** (${list.length} tarefas encerradas, as mais recentes ${HISTORY_MAX} ficam guardadas)`,
    '',
    '| Modelo | Tarefas | Concluídas | Tempo médio | Custo médio | Apoio Haiku |',
    '| --- | --- | --- | --- | --- | --- |',
    ...lines,
    '',
    `Custo estimado no total: ${fmtUsd(total)}. Sem o apoio, as mesmas tarefas teriam custado cerca de ${fmtUsd(solo)}.`,
    ...duetLine,
    'Estimativa pelos preços da API por milhão de tokens (models.ts); assinaturas cobram de outro jeito, então use como comparação entre modelos.',
  ].join('\n')
}

async function statusText($: Engine): Promise<string> {
  let surfaces = 'desconhecida'
  try {
    surfaces = (await $.session.surfaces()).join(', ') || 'nenhuma'
  } catch {
    // sem a lista de superfícies
  }
  const tasks = await read($, tasksA)
  const b = lastBand
  let engine = 'desconhecida'
  try {
    engine = (await $.session.version()).version
  } catch {
    // versão indisponível
  }
  return [
    `Maestro ${VERSION} · Claude Code ${engine}`,
    `superfície: ${surfaces}`,
    b
      ? `barra: ${bandRenders} desenhos, último em ${b.surface} com ${b.maxRows} linhas e ${b.cols} colunas`
      : 'barra: nenhum desenho ainda (se isto persistir, o app não pediu a barra ao mod)',
    `campo de mensagem observável: ${observedDraft ? 'sim' : 'ainda não (no app desktop o campo é do app; a sugestão vem ao enviar)'}`,
    `tela conhecida (o Maestro pode segurar envios): ${uiKnown || bandRenders > 0 ? 'sim' : uiRemembered ? 'lembrada de sessões anteriores' : 'não'}`,
    `sessão ${sessionTag} · carga do mod ${LOAD} · diário: /maestro diario`,
    `modo: ${await read($, modeA)} · confirmar antes de enviar: ${(await read($, confirmA)) ? 'sim' : 'não'} · conversa ocupada: ${(await mainIsBusy($)) ? 'sim' : 'não'} · escolhas à espera de turno: ${(await read($, pendingA)).length}`,
    `tarefas: ${tasks.length} (${tasks.filter(isLive).length} em andamento) · ajudantes Haiku em andamento: ${helperOf.size}`,
    '',
    'últimos envios (origem, o que o Maestro fez):',
    ...(submitLog.length
      ? submitLog.map(l => `- ${new Date(l.at).toLocaleTimeString('pt-BR')} · ${l.kind} · ${l.what} · "${l.text}${l.text.length >= 50 ? '…' : ''}"`)
      : ['- nenhum envio desde que o mod carregou']),
  ].join('\n')
}

// ── Hooks ────────────────────────────────────────────────────────────────

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    if (e.isInteractive || e.surface) uiKnown = true
    try {
      sessionTag = (await $.session.id()).slice(0, 6)
    } catch {
      // sem id de sessão
    }
    let engineV = '?'
    engineV = await $.session.version()
      .then(v => v.version)
      .catch(() => '?')
    try {
      // Esta sessão já mostrou tela antes da recarga, ou sessões abertas assim têm tela.
      if (await read($, hasUiA)) uiKnown = true
      const seen = ((await $.store.get('uiSeen')) ?? {}) as Record<string, boolean>
      uiRemembered = Object.values(seen).some(Boolean)
    } catch {
      // segue com o que a sessão informou
    }
    // Uma contenção que ficou do módulo anterior: a análise da Haiku se perdeu com ele.
    const stale = await read($, heldA)
    if (stale?.thinking) await update($, heldA, hd => (hd ? { ...hd, thinking: false } : hd))
    diag(
      $,
      `session.start maestro ${VERSION} cc ${engineV} superfície ${e.surface ?? 'nenhuma'} tela ${uiKnown ? 'sim' : 'não'}` +
        ` segurada ${stale ? 'sim' : 'não'} pendentes ${(await read($, pendingA)).length} ocupada ${(await read($, mainBusyA)) ? 'sim' : 'não'}`,
    )
    await $.command.register({
      name: 'maestro',
      description: 'Minimiza ou abre a barra; "status" mostra o diagnóstico, "diario" o registro dos últimos envios e turnos, "confirmar" liga ou desliga a contagem, "calibrar" testa as sugestões, "relatorio" mostra custo e acerto, "voz" liga ou desliga o modo voz',
      argumentHint: '[status|diario|confirmar|calibrar|relatorio]',
    })
    await $.command.register({
      name: 'maestro-run',
      description: 'Despacha a tarefa como agente paralelo, com o modelo e esforço sugeridos',
      argumentHint: '<tarefa>',
    })

    const savedMode = await $.store.get('mode')
    if (savedMode === 'auto' || savedMode === 'here' || savedMode === 'agent') await update($, modeA, () => savedMode)
    // A contenção sempre começa ligada. Antes o "desligado" ficava gravado para sempre: um
    // clique sem querer em "Confirmar envio" fazia toda sessão nova passar sem contenção.
    if ((await $.store.get('dueto')) === true) await update($, duetoA, (d): DuetoState => ({ ...d, active: true }))
    // Uma tarefa em duas fases esquecida de uma sessão muito antiga não segue adiante.
    const oldFlow: Flow | null = await read($, flowA)
    if (oldFlow && Date.now() - oldFlow.at > FLOW_STALE_MS) {
      await update($, flowA, () => null)
      await update($, heldA, hd => (hd?.kind === 'exec' ? null : hd))
    }
    await update($, confirmA, () => true)
    if ((await $.store.get('confirm')) === false) {
      await $.store.set('confirm', true)
      diag($, 'contenção estava desligada de uma sessão anterior: religada')
    }
    try {
      // Só a chave do Ultracode: o resto das configurações (env, chaves) não é lido.
      if ((await $.settings.read({ key: 'ultracode' })) === true) sessionUltra = true
    } catch {
      // sem leitura de configurações
    }

    // Cada agente é registrado com o objeto escrito na própria chamada e o modo de
    // permissão fixo no padrão: as perguntas de permissão dele ficam sempre com você.
    for (const m of MODELS) {
      for (const effort of m.efforts) {
        try {
          await $.agent.register({
            name: agentType(m.id, effort, false),
            description: `Maestro: ${m.name} com esforço ${effort}`,
            prompt: AGENT_PROMPT,
            model: m.id,
            effort: effort,
            background: true,
            permissionMode: 'default',
            // Em segundo plano ninguém vê o diálogo: a pergunta vai no texto final.
            disallowedTools: ['AskUserQuestion'],
          })
          await $.agent.register({
            name: agentType(m.id, effort, true),
            description: `Maestro: ${m.name} com esforço ${effort} em worktree isolada`,
            prompt: AGENT_PROMPT,
            model: m.id,
            effort: effort,
            background: true,
            permissionMode: 'default',
            disallowedTools: ['AskUserQuestion'],
            isolation: 'worktree',
          })
        } catch {
          // o registro de um tipo falhou: os outros seguem
        }
      }
    }
    try {
      await $.agent.register({
        name: HELPER_TYPE,
        description:
          'Haiku 5.5 support agent (fast and cheap). Use it only when the user message carries the "[Maestro: apoio Haiku ligado]" note: delegate reading-heavy work to it (searching the codebase, reading many files or logs, querying Jira, Slack, databases or docs, summarizing). It never edits files.',
        prompt: HELPER_PROMPT,
        model: 'haiku',
        effort: 'low',
        permissionMode: 'default',
        disallowedTools: ['Edit', 'Write', 'NotebookEdit', 'Agent'],
      })
    } catch {
      // sem o ajudante, o Apoio Haiku fica indisponível
    }

    // A barra pode ter sido montada antes de o mod carregar: pede o redesenho algumas vezes.
    for (const ms of [300, 1200, 3000, 8000]) $.clock.after(ms, () => $.ui.invalidate('ui.render'))

    // Relógio da barra: tempo dos agentes e contagem do envio.
    $.clock.every(1000, () => {
      void (async () => {
        const tasks = await read($, tasksA)
        if (tasks.some(isLive)) await update($, nowA, () => Date.now())
        const hd = await read($, heldA)
        if (hd && !hd.thinking && !hd.paused) {
          if (hd.secondsLeft === null) {
            // Ainda sem contagem: começa quando a barra desenhou a mensagem; sem barra por
            // muito tempo (tela que nunca conectou), envia com a sugestão para não travar.
            if (heldShown === hd.id) await update($, heldA, x => (x && x.id === hd.id ? { ...x, secondsLeft: COUNTDOWN } : x))
            else if ((await $.clock.now()) - (hd.since ?? 0) > HELD_BLIND_MS) {
              diag($, 'segurada sem barra por 45 s: enviada com a sugestão')
              await fireHeld($, hd.id)
              $.ui.toast('A barra do Maestro não apareceu; a tarefa seguiu com o modelo sugerido.', { timeoutMs: 8000 })
            }
          } else if (hd.secondsLeft <= 1) await fireHeld($, hd.id)
          else await update($, heldA, x => (x && x.id === hd.id ? { ...x, secondsLeft: hd.secondsLeft! - 1 } : x))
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

    // Agentes paralelos: relê a atividade de cada um e confere se terminou, foi parado
    // ou falhou por fora da barra (o turn.complete pode não chegar ao Maestro).
    $.clock.every(3000, () => {
      void (async () => {
        const tasks = await read($, tasksA)
        const live = tasks.filter(t => t.kind === 'agent' && t.status === 'running' && t.agentId)
        if (live.length === 0) return
        for (const t of live) await syncAgent($, t).catch(() => undefined)
        const list = await $.agent.list().catch(() => [])
        for (const t of live) {
          const info = list.find(a => a.id === t.agentId)
          if (!info) continue
          if (info.status === 'failed' || info.status === 'killed') {
            await patchTask($, t.id, x => ({
              ...x,
              status: info.status === 'failed' ? 'error' : 'stopped',
              endedAt: x.endedAt ?? Date.now(),
            }))
            void finishTask($, t.id).catch(() => undefined)
          } else if (info.status === 'completed' || info.status === 'idle') {
            // Dá alguns segundos para o turn.complete (que traz os tokens) chegar antes.
            const seen = doneSeen.get(t.id) ?? Date.now()
            doneSeen.set(t.id, seen)
            if (Date.now() - seen >= 6000) {
              doneSeen.delete(t.id)
              const cur = (await read($, tasksA)).find(x => x.id === t.id)
              if (cur && cur.status === 'running') {
                const question = questionIn(cur.output)
                await patchTask($, t.id, x => ({
                  ...x,
                  status: question ? 'waiting' : 'done',
                  question,
                  answer: x.answer || x.output,
                  endedAt: x.endedAt ?? Date.now(),
                }))
                if (question) {
                  $.ui.toast(`Agente precisa de você (${model(t.model).name}): ${clip(question.replace(/\s+/g, ' '), 110)}`, { timeoutMs: 15000 })
                } else {
                  void continueDuet($, t.id).catch(() => undefined)
                  const summary = await finishTask($, t.id).catch(() => undefined)
                  if (cur.phase !== 'plan') $.ui.toast(`Agente concluiu (${model(t.model).name}): ${clip(summary ?? t.title, 90)}`)
                }
              }
            }
          } else {
            doneSeen.delete(t.id)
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
    if (e.surface !== 'mobile') void markUi($, `cliente conectou (${e.surface})`)
    else diag($, 'cliente conectou (mobile)')
    for (const ms of [200, 1500]) $.clock.after(ms, () => $.ui.invalidate('ui.render'))
    return next(e)
  })

  // Os tipos azape-maestro:* são da barra e o modelo principal não os vê, exceto o ajudante
  // do Apoio Haiku, que ele chama quando a tarefa traz a nota do Maestro.
  on('agent.offer', ($, e, next) =>
    e.agent.startsWith(AGENT) && e.agent !== `${AGENT}${HELPER_TYPE}` ? { isOffered: false } : next(e),
  ).catch(
    ($, e, next) => next(e),
  )

  on('command.run', { command: 'maestro' }, async ($, e) => {
    const arg = e.args.trim()
    if (arg === 'status') return { text: await statusText($) }
    if (arg === 'diario' || arg === 'diário') {
      await diagChain
      const log = await $.store.get('diario')
      const rows = (Array.isArray(log) ? (log as string[]) : []).slice(-40)
      return { text: rows.length ? `Diário do Maestro, últimas ${rows.length} linhas:\n\n${rows.map(r => `- ${r}`).join('\n')}` : 'Diário do Maestro: nada registrado ainda.' }
    }
    if (arg === 'voz') {
      const v: VoiceState = await read($, voiceA)
      const enable = !(v.forced || v.until > Date.now())
      await setVoice($, enable ? { until: 0, forced: true, why: 'ligado à mão' } : { until: 0, forced: false, why: '' })
      diag($, `modo voz ${enable ? 'ligado' : 'desligado'} à mão`)
      return {
        text: enable
          ? 'Maestro em modo voz: as mensagens seguem direto, sem confirmação, troca de modelo ou agente. /maestro voz desliga.'
          : 'Maestro fora do modo voz: volta a sugerir e confirmar.',
      }
    }
    if (arg === 'calibrar') return { text: await calibrate($) }
    if (arg === 'relatorio' || arg === 'relatório') return { text: await report($) }
    if (arg === 'confirmar') {
      const enabled = !(await read($, confirmA))
      await setConfirm($, enabled)
      return { text: enabled ? 'Maestro: vai confirmar antes de enviar.' : 'Maestro: envia direto, sem contagem.' }
    }
    const collapsed = await read($, collapsedA)
    await update($, collapsedA, () => !collapsed)
    await update($, viewA, () => '')
    $.ui.invalidate('ui.render')
    return { text: collapsed ? 'Maestro aberto acima do campo de mensagem.' : 'Maestro minimizado. /maestro abre de novo.' }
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
      helper: s?.helper ?? false,
    }
    const duet = (await read($, duetoA)).active ? (s?.duet ?? duetFor(choice.model, choice.effort)) : null
    await update($, collapsedA, () => false)
    if (duet && !duet.single) {
      const exec: Choice = { ...choice, model: duet.exec.model, effort: duet.exec.effort, helper: choice.helper && canHelp(duet.exec.model) }
      await dispatchPlanner($, prompt, exec, duet.plan)
      return { text: `Dueto em paralelo: ${model(duet.plan.model).name} · ${duet.plan.effort} planeja, ${model(exec.model).name} · ${exec.effort} executa.` }
    }
    await dispatchAgent($, prompt, choice)
    return { text: `Agente em paralelo: ${model(choice.model).name} · ${choice.effort}${choice.helper ? ' com apoio Haiku' : ''}.` }
  })

  // Onde o campo é visível (terminal), cada edição atualiza a sugestão.
  on('prompt.edit', async ($, e, next) => {
    typedSinceClear = true
    const r = await next(e)
    void setDraft($, r.text).catch(() => undefined)
    return r
  }).catch(($, e, next) => next(e))

  // Só observa quem mexeu no campo (para reconhecer ditado); passa o evento intacto.
  on('prompt.change', ($, e, next) => {
    lastChangeKind = e.origin.kind
    if (e.origin.kind === 'clear' || !e.text) typedSinceClear = false
    return next(e)
  })

  on('prompt.submit', async ($, e, next) => {
    const kind = e.origin?.kind
    const extra = `${e.turnId ? ' · durante um turno' : ''}${e.wait ? ' · na fila' : ''}${e.isMeta ? ' · interno' : ''}${hasNoticeBlocks(e.text) ? ` · blocos ${edgeTags(e.text).join(',')}` : ''}${e.attachments?.length ? ` · anexos ${e.attachments.map(a => a.mediaType ?? a.type).join(',')}` : ''}${e.context?.length ? ` · contexto ${e.context.length}` : ''}`
    // Só a parte escrita pela pessoa decide: os blocos do sistema anexados ficam de fora.
    const text = humanPart(e.text)
    if (!isPerson(kind, e.isMeta) || !text || text.startsWith('/') || e.command) {
      logSubmit($, kind, text || e.text.trim(), e.command || text.startsWith('/') ? 'comando' : !isPerson(kind, e.isMeta) ? `outra origem (${kind})` : 'só aviso do sistema', extra)
      return next(e)
    }
    // Modo voz: a mensagem segue intacta, no modelo da sessão, sem barra nem agente.
    const dictated = observedDraft && !typedSinceClear && lastChangeKind === 'engine'
    const heard = voiceSignal({ text: e.text, attachments: e.attachments, context: e.context, dictated })
    const vNow: VoiceState = await read($, voiceA)
    if (heard && !vNow.forced) {
      if (vNow.until <= Date.now()) $.ui.toast('Modo voz: o Maestro deixa as mensagens seguirem direto, sem confirmação nem agente.', { timeoutMs: 6000 })
      await setVoice($, { until: Date.now() + VOICE_WINDOW_MS, forced: false, why: heard })
    }
    if (heard || vNow.forced || vNow.until > Date.now()) {
      const sinais = `anexos ${(e.attachments ?? []).map(a => a.type).join(',') || 'nenhum'} · blocos ${edgeTags(e.text).join(',') || 'nenhum'} · campo ${lastChangeKind || '?'}${typedSinceClear ? ' digitado' : ''}`
      logSubmit($, kind, text, `modo voz (${heard ?? (vNow.forced ? 'ligado à mão' : 'janela de voz')}): direto, sem contenção [${sinais}]`, extra)
      await resetDraft($)
      return next(e)
    }
    // Dueto: o plano parou numa pergunta e esta é a sua resposta. Ela volta para o modelo
    // de plano, que continua de onde parou.
    const flow: Flow | null = await read($, flowA)
    if (flow && flow.stage === 'asking' && Date.now() - flow.at < FLOW_STALE_MS) {
      await update($, flowA, (f): Flow | null => (f ? { ...f, stage: 'planning' } : f))
      const helper = flow.exec.helper && canHelp(flow.plan.model)
      await queueMain($, { text, model: flow.plan.model, effort: flow.plan.effort, ultra: false, helper, at: Date.now(), phase: 'plan', flowId: flow.id })
      logSubmit($, kind, text, `dueto: resposta ao plano, segue com ${flow.plan.model}/${flow.plan.effort}`, extra)
      return next({ ...e, text: withPlan(e.text) })
    }
    // O app reenviou uma mensagem que o Maestro já está segurando ou acabou de enviar.
    const heldNow = await read($, heldA)
    // Dueto: com a execução à espera, uma mensagem curta sua é um recado para ela
    // ("pode seguir", "pule o passo 3"): a execução começa já, levando o recado.
    if (heldNow?.kind === 'exec' && heldNow.flowId && !isTaskText(text) && (e.attachments?.length ?? 0) === 0) {
      const flowId = heldNow.flowId
      const choiceNow = await read($, choiceA)
      await update($, heldA, () => null)
      await resetDraft($)
      logSubmit($, kind, text, 'dueto: recado para a execução do plano', extra)
      $.clock.after(30, () => void launchExec($, flowId, choiceNow, text).catch(() => undefined))
      return { drop: 'Maestro: seu recado seguiu junto com a execução do plano.' }
    }
    if (heldNow && norm(heldNow.text) === norm(text)) {
      logSubmit($, kind, text, 'repetida: já está na barra, descartada', extra)
      return { drop: 'Maestro: esta mensagem já está na barra, aguardando sua confirmação.' }
    }
    if (isTaskText(text) && isRecentLaunch(text)) {
      logSubmit($, kind, text, 'repetida: enviada há pouco, descartada', extra)
      return { drop: 'Maestro: esta mensagem acabou de ser enviada; o reenvio foi ignorado. Para mandar de novo, mude o texto.' }
    }
    const stored = await read($, choiceA)
    const hasAttachments = (e.attachments?.length ?? 0) > 0

    // Mensagem com anexo não pode ser segurada: o Maestro reenvia só o texto, e o anexo
    // se perderia. Segue na hora, já com o modelo e o esforço sugeridos (ou os escolhidos).
    if (hasAttachments && isTaskText(text) && !stored.isOverride) {
      const s = recommend(text)
      const pick: Choice = s ? { ...stored, model: s.model, effort: s.effort, ultra: false, helper: s.helper } : stored
      await resetDraft($)
      const helper = pick.helper && canHelp(pick.model)
      await queueMain($, { text, model: pick.model, effort: fitEffort(pick.model, pick.effort), ultra: false, helper, at: Date.now() })
      logSubmit($, kind, text, `anexo: direto com ${model(pick.model).name} ${fitEffort(pick.model, pick.effort)}`, extra)
      $.ui.toast(`Mensagem com anexo segue direto, com ${model(pick.model).name}, esforço ${fitEffort(pick.model, pick.effort)} (a sugestão).`, {
        timeoutMs: 5000,
      })
      return next(helper ? { ...e, text: withNote(e.text, true) } : e)
    }

    // Respostas curtas seguem na conversa sem contenção. Com o modelo escolhido à mão na
    // barra, a escolha vale para elas (e para mensagens com anexo) também.
    if (!isTaskText(text) || hasAttachments) {
      logSubmit($, kind, text, stored.isOverride ? 'curta ou com anexo, com a escolha manual' : 'curta', extra)
      if (!stored.isOverride) return next(e)
      await resetDraft($)
      if (needsUltraChange(stored.ultra) && !hasAttachments) {
        $.clock.after(30, () => void launch($, text, stored, e.text).catch(() => undefined))
        return { drop: 'Maestro: ajustando o Ultracode para esta mensagem.' }
      }
      const helper = stored.helper && canHelp(stored.model)
      await queueMain($, {
        text,
        model: stored.model,
        effort: fitEffort(stored.model, stored.effort),
        ultra: stored.ultra && !needsUltraChange(stored.ultra),
        helper,
        at: Date.now(),
      })
      return next(helper ? { ...e, text: withNote(e.text, true) } : e)
    }

    const held = await read($, heldA)
    if (held) await fireHeld($, held.id)

    // Antes, uma sugestão vista enquanto você digitava contava como confirmação e o envio
    // passava direto. Com o app desktop expondo o campo de mensagem, isso deixava tarefas
    // passarem sem contenção: agora só uma escolha manual na barra dispensa a contagem.
    const confirmOn = await read($, confirmA)
    const collapsed = await read($, collapsedA)
    const band = confirmOn && !collapsed && !stored.isOverride ? await hasBand($, kind === 'composer') : false
    const gate = confirmOn && !collapsed && !stored.isOverride && band
    logSubmit(
      $,
      kind,
      text,
      gate
        ? 'contida para confirmar'
        : stored.isOverride
          ? 'direto: escolha manual na barra'
          : !confirmOn
            ? 'direto: confirmação desligada'
            : collapsed
              ? 'direto: barra minimizada'
              : 'direto: nenhuma barra na tela',
      extra,
    )

    if (gate) {
      await holdTask($, text, e.text)
      return { drop: 'Maestro: escolhendo o modelo para esta tarefa. Confirme na barra acima do campo de mensagem.' }
    }

    const fresh = recommend(text)
    const choice: Choice =
      stored.isOverride || !fresh ? stored : { ...stored, model: fresh.model, effort: fresh.effort, ultra: false, helper: fresh.helper }
    const route = resolveRoute(await read($, modeA), await mainIsBusy($), choice.isolated)
    // Dueto sem contenção: o plano sai logo em seguida, pelo mesmo caminho da barra.
    const dNow: DuetoState = await read($, duetoA)
    if (dNow.active) {
      const duet = stored.isOverride || !fresh ? null : (fresh.duet ?? duetFor(fresh.model, fresh.effort))
      const plan: PhaseChoice | null = duet ? (duet.single ? null : duet.plan) : dNow.single ? null : dNow.plan
      if (plan) {
        const exec: Choice = duet ? { ...choice, model: duet.exec.model, effort: duet.exec.effort, helper: choice.helper && canHelp(duet.exec.model) } : choice
        await resetDraft($)
        $.clock.after(30, () => void launch($, text, exec, e.text, plan).catch(() => undefined))
        return {
          drop: `Maestro (Dueto): ${model(plan.model).name}, esforço ${plan.effort}, planeja; ${model(exec.model).name}, esforço ${fitEffort(exec.model, exec.effort)}, executa${route === 'agent' ? ', em paralelo' : ''}.`,
        }
      }
    }
    await resetDraft($)
    if (route === 'agent') {
      if (choice.ultra) ultraSkippedToast($, choice, fitEffort(choice.model, choice.effort))
      void dispatchAgent($, text, { ...choice, ultra: false })
      return {
        drop: `Maestro: agente ${model(choice.model).name}, esforço ${fitEffort(choice.model, choice.effort)}${choice.helper && canHelp(choice.model) ? ' com apoio Haiku' : ''}, trabalhando em paralelo.`,
      }
    }
    if (needsUltraChange(choice.ultra)) {
      // O /effort não roda dentro do envio: reenvia logo em seguida, já com o Ultracode certo.
      $.clock.after(30, () => void launch($, text, choice).catch(() => undefined))
      return { drop: 'Maestro: ajustando o Ultracode para esta tarefa.' }
    }
    const helper = choice.helper && canHelp(choice.model)
    await queueMain($, {
      text,
      model: choice.model,
      effort: fitEffort(choice.model, choice.effort),
      ultra: choice.ultra,
      helper,
      at: Date.now(),
    })
    return next(helper ? { ...e, text: withNote(e.text, true) } : e)
  }).catch(($, e, next) => {
    // O hook falhou ou estourou o tempo: a mensagem segue (um mod quebrado nunca
    // bloqueia um envio), e o diário guarda o motivo para a correção.
    diag($, `ERRO no envio (${next.called ? 'depois' : 'antes'} de passar adiante): ${errText(next.error)} "${clip(e.text, 40)}"`)
    return next(e)
  })

  on('turn.start', async ($, e, next) => {
    if (e.agentId) return next(e)
    await update($, mainBusyA, () => true)
    await update($, beatA, () => Date.now())
    turnText.set(e.turnId, e.text)
    // A escolha pendente casa com a parte escrita pela pessoa, sem os blocos do sistema.
    const human = humanPart(e.text)
    const p = human ? await takeMain($, human) : undefined
    diag(
      $,
      `turno ${e.turnId.slice(0, 6)} começa: ${p ? `escolha ${p.model}/${p.effort}${p.phase ? ` (dueto, ${p.phase === 'plan' ? 'plano' : 'execução'})` : ''}` : `sem escolha (segue o modelo da sessão; à espera: ${(await read($, pendingA)).length})`} "${clip(human || e.text, 40)}"`,
    )
    if (p) {
      await setTurn($, e.turnId, {
        model: p.model,
        effort: p.effort,
        ultra: p.ultra,
        helper: p.helper,
        at: Date.now(),
        ...(p.phase ? { phase: p.phase } : {}),
        ...(p.flowId ? { flowId: p.flowId } : {}),
      })
      await update($, lastRunA, () => ({ model: p.model, effort: p.effort, ultra: p.ultra, isLive: true }) as LastRun)
      $.ui.toast(`${p.phase === 'plan' ? 'Planejando' : p.phase === 'exec' ? 'Executando o plano' : 'Respondendo'} com ${model(p.model).name}, esforço ${p.effort}${p.ultra ? ' com Ultracode' : ''}${p.helper ? ', com apoio Haiku' : ''}`, {
        timeoutMs: 3000,
      })
    }
    return next(e)
  }).catch(($, e, next) => {
    diag($, `ERRO no começo do turno: ${errText(next.error)}`)
    return next(e)
  })

  on('turn.step', async function* ($, e, next) {
    if (e.agentId) return yield* next(e)
    const c = await getTurn($, e.turnId)
    // Pelo alias da família, que o Claude Code resolve para a versão mais nova do modelo.
    const ev = c ? { ...e, model: c.model, effort: c.effort } : e
    if (e.index === 0) {
      diag($, `turno ${e.turnId.slice(0, 6)} passo 0: sessão pediu ${e.model}/${e.effort ?? 'sem esforço'}, vai com ${ev.model}/${ev.effort ?? 'sem esforço'}`)
      void update($, beatA, () => Date.now()).catch(() => undefined)
    } else if (e.index % 5 === 0) void update($, beatA, () => Date.now()).catch(() => undefined)
    if (e.index === 0) {
      try {
        await registerMainTask($, e.turnId, c ? c.model : family(e.model), c ? c.effort : e.effort, c?.ultra ?? false, c?.helper ?? false, c?.phase)
      } catch {
        // só observa
      }
    }
    return yield* next(ev)
  })

  // O modelo principal chamou o ajudante do Apoio Haiku: liga o ajudante à tarefa.
  on('agent.spawn', async ($, e, next) => {
    if (e.subagentType !== `${AGENT}${HELPER_TYPE}`) return next(e)
    const tasks = await read($, tasksA)
    const parent = e.parentAgentId ? tasks.find(t => t.agentId === e.parentAgentId) : tasks.find(t => t.id === currentMain)
    const res = await next(e)
    if (parent && res.agentId) {
      helperOf.set(res.agentId, parent.id)
      const act: Action = { id: `h-${res.agentId}`, text: `Haiku: ${clip(e.description || 'apoio', 80)}`, state: 'run' }
      await patchTask($, parent.id, t => ({
        ...t,
        helper: true,
        helperCalls: (t.helperCalls ?? 0) + 1,
        helperLive: (t.helperLive ?? 0) + 1,
        actions: [...t.actions, act].slice(-80),
      }))
    }
    return res
  }).catch(($, e, next) => next(e))

  on('tool.call', async ($, e, next) => {
    const aid = e.agentId
    const helperParent = aid ? helperOf.get(aid) : undefined
    const described = describeTool(e as unknown as Record<string, unknown>)
    const act: Action = { id: e.tool_use_id, text: helperParent ? `Haiku · ${described}` : described, state: 'run' }
    let tracked = false
    try {
      const tasks = await read($, tasksA)
      const task = helperParent
        ? tasks.find(t => t.id === helperParent)
        : aid
          ? tasks.find(t => t.agentId === aid)
          : tasks.find(t => t.id === currentMain)
      if (task) {
        tracked = true
        await patchTask($, task.id, t => ({
          ...t,
          status: t.status === 'stopped' ? t.status : 'running',
          endedAt: t.status === 'stopped' ? t.endedAt : undefined,
          tools: t.tools + 1,
          actions: [...t.actions, act].slice(-80),
        }))
      } else if (aid && !helperParent && tasks.some(t => t.status === 'starting')) {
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
        if (aid && !helperParent) {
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
    // Entrada sem cache (gravação de cache conta como entrada) e leituras de cache à parte.
    const tokensIn = (e.usage?.input_tokens ?? 0) + (e.usage?.cache_creation_input_tokens ?? 0)
    const cacheRead = e.usage?.cache_read_input_tokens ?? 0
    const tokensOut = e.usage?.output_tokens ?? 0
    try {
      const helperParent = aid ? helperOf.get(aid) : undefined
      if (aid && helperParent) {
        helperOf.delete(aid)
        await patchTask($, helperParent, t => ({
          ...t,
          helperIn: (t.helperIn ?? 0) + tokensIn,
          helperOut: (t.helperOut ?? 0) + tokensOut,
          helperCache: (t.helperCache ?? 0) + cacheRead,
          helperLive: Math.max(0, (t.helperLive ?? 1) - 1),
          actions: t.actions.map(a => (a.id === `h-${aid}` ? { ...a, state: e.reason === 'answer' ? ('ok' as const) : ('err' as const) } : a)),
        }))
        return next(e)
      }
      if (!aid) {
        const c = await getTurn($, e.turnId)
        await endTurn($, e.turnId)
        turnText.delete(e.turnId)
        diag($, `turno ${e.turnId.slice(0, 6)} termina: ${e.reason}`)
        await update($, mainBusyA, () => false)
        const id = `main-${e.turnId}`
        const status: Task['status'] = e.reason === 'answer' ? 'done' : e.reason === 'aborted' ? 'stopped' : 'error'
        await patchTask($, id, t => ({
          ...t,
          status,
          answer: e.answer || t.answer,
          endedAt: Date.now(),
          tokensIn,
          tokensOut,
          cacheRead,
          helperLive: 0,
          error: e.reason === 'error' ? 'Erro de API' : e.reason === 'refusal' ? 'O modelo recusou a tarefa' : undefined,
        }))
        void finishTask($, id).catch(() => undefined)
        if (currentMain === id) currentMain = null
        if (c) await update($, lastRunA, () => ({ model: c.model, effort: c.effort, ultra: c.ultra, isLive: false }) as LastRun)
        await refreshStatus($)
        // Dueto: fim do turno de plano. A execução (ou a contenção dela) vem logo depois
        // de o turno fechar, fora deste hook.
        if (c?.phase === 'plan' && c.flowId) {
          const flowId = c.flowId
          const answer = e.answer ?? ''
          $.clock.after(60, () => void planFinished($, flowId, e.reason, answer).catch(err => diag($, `ERRO ao fechar o plano: ${errText(err)}`)))
        }
        return next(e)
      }
      const tasks = await read($, tasksA)
      const task = tasks.find(t => t.agentId === aid)
      if (task && task.status === 'done') {
        // A barra já deu a tarefa por concluída pela conversa do agente: só soma os tokens.
        await patchTask($, task.id, t => ({
          ...t,
          tokensIn: (t.tokensIn ?? 0) + tokensIn,
          tokensOut: (t.tokensOut ?? 0) + tokensOut,
          cacheRead: (t.cacheRead ?? 0) + cacheRead,
          answer: e.answer || t.answer,
        }))
        void continueDuet($, task.id).catch(() => undefined)
      } else if (task && task.status !== 'stopped') {
        doneSeen.delete(task.id)
        // Terminou com uma pergunta para você: fica aguardando, não concluída.
        const question = e.reason === 'answer' ? questionIn(e.answer) : undefined
        const status: Task['status'] = question ? 'waiting' : e.reason === 'answer' ? 'done' : e.reason === 'aborted' ? 'stopped' : 'error'
        await syncAgent($, task).catch(() => undefined)
        await patchTask($, task.id, t => ({
          ...t,
          status,
          question,
          answer: e.answer || t.answer,
          error: e.reason === 'refusal' ? 'O modelo recusou a tarefa' : e.reason === 'error' ? 'Erro de API' : undefined,
          endedAt: Date.now(),
          tokensIn: (t.tokensIn ?? 0) + tokensIn,
          tokensOut: (t.tokensOut ?? 0) + tokensOut,
          cacheRead: (t.cacheRead ?? 0) + cacheRead,
          helperLive: 0,
          actualModel: e.usage?.model ?? t.actualModel,
        }))
        await refreshStatus($)
        if (question) {
          $.ui.toast(`Agente precisa de você (${model(task.model).name}): ${clip(question.replace(/\s+/g, ' '), 110)}`, { timeoutMs: 15000 })
          return next(e)
        }
        if (status === 'done' && task.phase === 'plan') {
          void finishTask($, task.id).catch(() => undefined)
          await continueDuet($, task.id)
          return next(e)
        }
        const what = status === 'done' ? 'Agente concluiu' : status === 'stopped' ? 'Agente parado' : 'Agente com erro'
        // O aviso espera o resumo da Haiku por alguns segundos; sem ele, vai o título.
        void (async () => {
          const summary = await Promise.race([
            finishTask($, task.id),
            new Promise<undefined>(resolve => $.clock.after(6000, () => resolve(undefined))),
          ])
          $.ui.toast(`${what} (${model(task.model).name}): ${clip(summary ?? task.title, 90)}`)
        })().catch(() => undefined)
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
    if (origin.kind === 'plugin' && origin.name === PLUGIN && e.props.text.trim().startsWith('/effort')) {
      const { Box } = $.ui.resolve(e)
      return <Box />
    }
    // A nota do Apoio Haiku é para o modelo; a linha mostra só o que você escreveu.
    if (e.props.text.includes(NOTE_MARK)) return next({ ...e, props: { ...e.props, text: stripNote(e.props.text) } })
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
    if (!uiMarked && e.surface !== 'mobile') void markUi($, `barra desenhada (${e.surface}, ${e.props.bodyColumns} colunas, ${e.props.maxRows} linhas)`)
    lastBand = { surface: e.surface, maxRows: e.props.maxRows, cols: e.props.bodyColumns, at: Date.now() }
    if (e.props.hasSurvey) return next(e)

    const isDesktop = e.surface === 'desktop'
    const colsRaw = e.props.bodyColumns || e.viewport?.columns || 100
    const rowsRaw = e.props.maxRows || 14
    const k = isDesktop ? 1.1 : 1

    const { Box, Text, Button } = $.ui.resolve(e)
    const Svg = e.surface === 'desktop' ? $.ui.resolve(e).Svg : undefined
    const Input = e.surface === 'terminal' || e.surface === 'desktop' ? $.ui.resolve(e).Input : undefined

    const tasks = await read($, tasksA)
    const now = Math.max(await read($, nowA), Date.now())
    const view = await read($, viewA)
    const collapsed = await read($, collapsedA)
    const mode = await read($, modeA)
    const confirm = await read($, confirmA)
    const mainBusy = (await read($, mainBusyA)) && Date.now() - (await read($, beatA)) < BEAT_STALE_MS
    const draft = await read($, draftA)
    const suggestion: Suggestion | null = await read($, suggestionA)
    const choice: Choice = await read($, choiceA)
    const aiBusy = await read($, aiBusyA)
    const held = await read($, heldA)
    const dueto: DuetoState = await read($, duetoA)
    const voiceSt: VoiceState = await read($, voiceA)
    const voiceNow = voiceSt.forced || voiceSt.until > Date.now()
    const flow: Flow | null = await read($, flowA)

    // Dueto: com a fase de plano marcada, os cartões e o esforço ajustam o plano; a
    // escolha normal é sempre a fase de execução.
    const duo = dueto.active
    // Dueto ligado: o cartão inteiro ganha contorno na cor do modo e, no desktop, fundo
    // rosado. No terminal o contorno ocupa o lugar da margem lateral (não custa coluna);
    // no desktop ele soma à margem. Em altura custa duas linhas, descontadas aqui.
    const framed = duo && (!collapsed || isDesktop)
    // No desktop o contorno é um traço fino: não custa coluna e custa, no máximo, uma linha.
    const cols = colsRaw
    const rowsMax = rowsRaw - (framed && !collapsed ? (isDesktop ? 1 : 2) : 0)
    // Sobre o fundo rosado, botão apagado some: no Dueto do desktop nada fica esmaecido.
    const lit = framed && isDesktop
    const dim = (faded: boolean) => faded && !lit
    const fit = (text: string, cells: number) => clip(text, Math.max(4, Math.floor(cells * k)))
    const shell = framed
      ? { borderStyle: 'round' as const, borderColor: DUO, backgroundColor: isDesktop ? `${DUO}24` : undefined, paddingX: isDesktop ? 1 : 0 }
      : { paddingX: 1 }
    // Larguras: abaixo de 84 colunas os rótulos encurtam; abaixo de 64 sobram os ícones.
    const narrow = cols < 84
    const tiny = cols < 64
    const L = (long: string, short: string, min: string = short) => (tiny ? min : narrow ? short : long)
    const rowLabel = (text: string): RenderElement | null =>
      tiny ? null : (
        <Box width={9} flexShrink={0}>
          <Text dimColor={!lit} wrap="truncate-end">{text}</Text>
        </Box>
      )
    const twoPhase = duo && !dueto.single
    const execHeld = held?.kind === 'exec'
    const editPlan = twoPhase && dueto.edit === 'plan' && !execHeld
    const active: PhaseChoice = editPlan ? dueto.plan : choice
    const planEffort = fitEffort(dueto.plan.model, dueto.plan.effort)
    const execEffort = fitEffort(choice.model, choice.effort)
    const brand = duo ? (tiny ? '◆◆ Dueto' : '◆◆ Maestro Dueto') : '◆ Maestro'
    const brandColor = duo ? DUO : 'claude'

    const sel = model(active.model)
    const effort = fitEffort(active.model, active.effort)
    const ultra = choice.ultra
    const running = tasks.filter(isLive).length
    const doneCount = tasks.filter(t => t.status === 'done').length
    const route = resolveRoute(mode, mainBusy, choice.isolated)
    const destNote = mode === 'auto' && mainBusy && cols >= 105 ? ' (conversa ocupada)' : ''
    const elapsed = (t: Task) => fmtDur((t.endedAt ?? now) - t.startedAt)
    const EF: Record<Effort, string> = { low: 'low', medium: 'med', high: 'high', xhigh: 'xhigh', max: 'max' }

    // Selo do modelo com o esforço: "Haiku · med"; com o Apoio Haiku, "Opus · med | + Haiku".
    const HAIKU = model('haiku')
    const pill = (id: string, ef: Effort, key: string, isUltra = false, helper = false): RenderElement => {
      const m = model(id)
      const label = `${m.name.split(' ')[0]} · ${EF[ef]}${isUltra ? ' + ultra' : ''}`
      const withHelper = helper && canHelp(id)
      const alt = `${m.name}, esforço ${ef}${isUltra ? ' com Ultracode' : ''}${withHelper ? ', com apoio Haiku' : ''}`
      if (Svg)
        return (
          <Svg
            key={key}
            source={withHelper ? modelPillDuo(label, m.color, '+ Haiku', HAIKU.color) : modelPill(label, m.color)}
            alt={alt}
          />
        )
      return (
        <Box flexDirection="row">
          <Text backgroundColor={m.color} color="#ffffff" bold>
            {` ${label} `}
          </Text>
          {withHelper && (
            <Text backgroundColor={HAIKU.color} color="#ffffff" bold>
              {' +H '}
            </Text>
          )}
        </Box>
      )
    }

    const dot = (t: Task): RenderElement => (
      <Text
        color={
          t.status === 'done' ? 'success' : t.status === 'error' ? 'error' : t.status === 'stopped' || t.status === 'waiting' ? 'warning' : model(t.model).color
        }
      >
        {t.status === 'done' ? '✓' : t.status === 'error' ? '✕' : t.status === 'stopped' ? '■' : t.status === 'waiting' ? '?' : '●'}
      </Text>
    )

    // Mais recente primeiro, com as que estão rodando no topo.
    // Quem espera a sua resposta vem primeiro; depois as que estão rodando; depois as mais recentes.
    const rank = (t: Task) => (t.status === 'waiting' ? 2 : isLive(t) ? 1 : 0)
    const ordered = [...tasks].sort((a, b) => rank(b) - rank(a) || b.startedAt - a.startedAt)
    const taskRest = cols - 2 - 2 - 9 - 7 - 8 - 8
    const titleCells = Math.min(44, Math.floor(taskRest * 0.5))
    const detailCells = Math.max(8, taskRest - titleCells - 2)
    const waitingCount = tasks.filter(t => t.status === 'waiting').length
    const counts = `${waitingCount ? `${waitingCount} ${waitingCount === 1 ? 'aguarda' : 'aguardam'} você · ` : ''}${running} em andamento · ${doneCount} ${doneCount === 1 ? 'concluída' : 'concluídas'}`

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
          : t.summary
            ? t.summary
            : t.answer
              ? t.answer
              : t.status === 'stopped'
                ? 'parado'
                : ''
      // Agente parado há mais de 2 minutos sem ferramenta rodando: o aviso vai na própria linha.
      const p = pulseFor(t, now, model(t.model).color)
      const stalled = p?.color === 'warning'
      const shownDetail = stalled ? p!.text : detail
      const withHelper = Boolean(t.helper) && canHelp(t.model)
      // Na lista, as tarefas encerradas mostram o custo estimado à direita.
      const cost = fromList && !isLive(t) && (t.tokensOut ?? 0) > 0 ? fmtUsd(costs(t).cost) : ''
      const extra = (withHelper ? 6 : 0) + (cost ? 8 : 0)
      return (
        <Box key={`t-${t.id}`} flexDirection="row" gap={1} alignItems="center">
          {dot(t)}
          {pill(t.model, t.effort, `pill-${t.id}`, t.ultra, withHelper)}
          <Text dimColor>{elapsed(t).padStart(6)}</Text>
          <Button
            key={`v-${t.id}`}
            label={fit(`${t.phase === 'plan' ? 'Plano · ' : t.phase === 'exec' ? 'Execução · ' : t.kind === 'main' ? 'Conversa · ' : ''}${t.title}`, titleCells - Math.ceil(extra / 2))}
            plain
            onPress={() => update($, viewA, () => (fromList ? `${LIST_VIEW}/${t.id}` : t.id))}
          />
          <Text dimColor={!stalled} color={t.error ? 'error' : stalled ? 'warning' : undefined}>
            {shownDetail ? fit(`› ${shownDetail}`, detailCells - Math.floor(extra / 2)) : ''}
          </Text>
          <Box flexGrow={1} />
          {cost && <Text dimColor>{cost}</Text>}
          {t.status === 'waiting' ? (
            <Button
              key={`a-${t.id}`}
              label="Responder"
              variant="primary"
              onPress={() => update($, viewA, () => (fromList ? `${LIST_VIEW}/${t.id}` : t.id))}
            />
          ) : isLive(t) ? (
            t.kind === 'agent' ? (
              <Button key={`s-${t.id}`} label="Parar" dimColor={dim(true)} onPress={() => stopTask($, t)} />
            ) : null
          ) : (
            <Button
              key={`r-${t.id}`}
              label="✕"
              plain
              dimColor={dim(true)}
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
        <Box flexDirection="row" gap={1} alignItems="center" {...(framed ? shell : {})}>
          <Text color={brandColor} bold>{brand}</Text>
          {twoPhase && pill(dueto.plan.model, planEffort, 'pill-cp')}
          {twoPhase && <Text color={DUO} bold>→</Text>}
          {pill(choice.model, execEffort, 'pill-c', ultra, choice.helper)}
          <Text dimColor>{fit(info, cols - (twoPhase ? 68 : duo ? 48 : 40) - (tiny ? -6 : 2))}</Text>
          <Box flexGrow={1} />
          <Button key="expand" label={tiny ? '▴' : '▴ Abrir'} onPress={() => update($, collapsedA, () => false)} />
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
      const isAgent = t.kind === 'agent'
      if (detailOf !== t.id) {
        detailOf = t.id
        detailTab = 'activity'
        outBack = 0
        qTop = 0
      }
      const tab = isAgent ? detailTab : 'activity'
      const withHelper = Boolean(t.helper) && canHelp(t.model)
      const c = costs(t)
      const known = (t.tokensOut ?? 0) > 0 || (t.helperOut ?? 0) > 0
      // Linha do Apoio Haiku: quanto foi para a Haiku e quanto custaria sem apoio.
      const calls = t.helperCalls ?? 0
      const helperLine = withHelper
        ? calls === 0
          ? live
            ? 'Apoio Haiku ligado, ainda sem chamadas'
            : 'Apoio Haiku ligado, o modelo não delegou nada'
          : `Apoio Haiku: ${calls} ${calls === 1 ? 'chamada' : 'chamadas'}${t.helperLive ? ` (${t.helperLive} em andamento)` : ''}, ${Math.round(c.helperShare * 100)}% dos tokens na Haiku${c.solo > c.cost ? `, sem apoio seria ${fmtUsd(c.solo)}` : ''}`
        : ''
      // O custo vai no cabeçalho, junto do tempo e dos tokens: sobra uma linha para a atividade.
      const meta = `${t.kind === 'main' ? 'conversa principal · ' : ''}${elapsed(t)} · ${t.tools} ${t.tools === 1 ? 'ferramenta' : 'ferramentas'}${
        t.tokensOut !== undefined ? ` · ${fmtTok(t.tokensIn)} in / ${fmtTok(t.tokensOut)} out` : ''
      }${known ? ` · ${fmtUsd(c.cost)}` : ''}${t.isolated ? ' · worktree' : ''}`

      // Estado do agente: o que está rodando agora, ou há quanto tempo nada muda.
      const pulse = pulseFor(t, now, m.color)

      // Linhas fixas fora da caixa e o espaço que sobra para o conteúdo.
      const waiting = t.status === 'waiting'
      const hasInput = Boolean(isAgent && t.agentId && Input)
      const showResult = Boolean(t.answer && !live && !waiting)
      const extras = (t.error ? 1 : 0) + (showResult ? 1 : 0) + (helperLine ? 1 : 0) + (hasInput ? 1 : 0)
      // Espaços acima e abaixo da caixa, cada um só se ainda sobrarem linhas de conteúdo.
      const avail = rowsMax - 1 - 2 - extras
      const gapTop = avail >= 5 ? 1 : 0
      const gapInput = hasInput && avail - gapTop >= 5 ? 1 : 0
      const content = Math.max(2, avail - gapTop - gapInput)

      // Saída do agente: o último texto que ele escreveu, quebrado na largura da caixa.
      const W = Math.max(20, Math.floor((cols - 6) * k))
      const outLines = wrapLines(t.output || t.answer || '', W)
      const maxBack = Math.max(0, outLines.length - content)
      outBack = Math.min(outBack, maxBack)
      const outEnd = outLines.length - outBack
      const outWin = outLines.slice(Math.max(0, outEnd - content), outEnd)
      const scroll = (d: number) => {
        outBack = Math.max(0, Math.min(maxBack, outBack + d))
        $.ui.invalidate('ui.render')
      }
      const pickTab = (v: 'activity' | 'output') => {
        detailTab = v
        outBack = 0
        $.ui.invalidate('ui.render')
      }

      // A pergunta do agente usa a caixa toda, com as quebras de linha que ele escreveu,
      // e rola com ↑ ↓ quando não cabe. "Ver inteira" a escreve na conversa.
      const asking = waiting && tab === 'activity'
      if (qOf !== `${t.id}:${t.question ?? ''}`) {
        qOf = `${t.id}:${t.question ?? ''}`
        qTop = 0
      }
      const qRoom = Math.max(1, content - 1)
      const qv = questionView(asking && pulse ? pulse.text : '', W, qRoom, qTop)
      const qAll = asking ? qv.all : []
      const qMax = qv.max
      qTop = qv.top
      const qWin = asking ? qv.win : []
      const qScroll = (d: number) => {
        qTop = Math.max(0, Math.min(qMax, qTop + d))
        $.ui.invalidate('ui.render')
      }
      const showWhole = () => {
        $.ui.log(`Pergunta do agente (${m.name}) sobre "${clip(t.prompt, 80)}":\n\n${t.question ?? ''}\n\nResponda no campo "Responder ao agente" do Maestro.`)
        $.ui.toast('A pergunta inteira está na conversa, acima.', { timeoutMs: 5000 })
      }
      const pulseLines = pulse && !asking ? [fit(pulse.text, cols - 6)] : []
      // Com a pergunta curta sobra espaço: as últimas ferramentas aparecem acima dela.
      const keep = asking ? Math.max(0, content - 1 - qAll.length) : Math.max(1, content - 1 - pulseLines.length)
      return (
        <Box flexDirection="column" {...shell}>
          <Box flexDirection="row" gap={1} alignItems="center">
            <Button key="back" label="← Voltar" onPress={() => update($, viewA, () => (inList ? LIST_VIEW : ''))} />
            {pill(t.model, t.effort, 'pill-d', t.ultra, withHelper)}
            <Text dimColor>{fit(meta, cols - (isAgent ? 62 : 40) - (asking ? (qMax > 0 ? 30 : 16) : 0))}</Text>
            <Box flexGrow={1} />
            {asking && qMax > 0 && (
              <Box flexDirection="row" gap={1} alignItems="center">
                <Text dimColor>{`${qTop + 1}-${qTop + qWin.length} de ${qAll.length}`}</Text>
                <Button key="q-up" label="↑" dimColor={dim(qTop === 0)} onPress={() => qScroll(-Math.max(1, qRoom - 1))} />
                <Button key="q-down" label="↓" dimColor={dim(qTop >= qMax)} onPress={() => qScroll(Math.max(1, qRoom - 1))} />
              </Box>
            )}
            {asking && <Button key="q-all" label="Ver inteira" onPress={showWhole} />}
            {tab === 'output' && maxBack > 0 && (
              <Box flexDirection="row" gap={1}>
                <Button key="out-up" label="↑" dimColor={dim(outBack >= maxBack)} onPress={() => scroll(Math.max(1, content - 1))} />
                <Button key="out-down" label="↓" dimColor={dim(outBack === 0)} onPress={() => scroll(-Math.max(1, content - 1))} />
              </Box>
            )}
            {isAgent && (
              <Box flexDirection="row" gap={1}>
                <Button
                  key="tab-act"
                  label="Atividade"
                  variant={tab === 'activity' ? 'primary' : undefined}
                  dimColor={dim(tab !== 'activity')}
                  onPress={() => pickTab('activity')}
                />
                <Button
                  key="tab-out"
                  label="Saída"
                  variant={tab === 'output' ? 'primary' : undefined}
                  dimColor={dim(tab !== 'output')}
                  onPress={() => pickTab('output')}
                />
              </Box>
            )}
            {live && isAgent && <Button key="stop" label="Parar" onPress={() => stopTask($, t)} />}
          </Box>
          <Box flexDirection="column" borderStyle="round" borderColor={m.color} paddingX={1} marginTop={gapTop}>
            {tab === 'activity' ? (
              <Box flexDirection="column">
                <Text bold>{fit(t.prompt, cols - 6)}</Text>
                {t.actions.length === 0 && !pulse && <Text dimColor>{live ? 'Analisando a tarefa…' : 'Nenhuma ferramenta usada.'}</Text>}
                {/* a ferramenta em andamento aparece só na linha de estado, com o tempo */}
                {t.actions.filter(a => !(pulse && isAgent && a.state === 'run' && a === [...t.actions].reverse().find(x => x.state === 'run' && !x.id.startsWith('you-')))).slice(keep > 0 ? -keep : t.actions.length).map(a => (
                  <Text color={a.state === 'err' ? 'error' : a.state === 'run' ? m.color : undefined} dimColor={a.state === 'ok'}>
                    {fit(`${a.state === 'run' ? '▸' : a.state === 'ok' ? '✓' : '✕'} ${a.text}`, cols - 6)}
                  </Text>
                ))}
                {pulse &&
                  pulseLines.map((line, i) => (
                    <Text key={`p-${i}`} color={pulse.color} dimColor={!pulse.color}>
                      {line}
                    </Text>
                  ))}
                {qWin.map((line, i) => (
                  <Text key={`q-${qTop + i}`} color="warning" bold={qTop + i === 0}>
                    {line || ' '}
                  </Text>
                ))}
              </Box>
            ) : outWin.length === 0 ? (
              <Text dimColor>{live ? 'O agente ainda não escreveu nada; a saída aparece aqui assim que ele escrever.' : 'Sem texto de saída.'}</Text>
            ) : (
              <Box flexDirection="column">
                {outWin.map((line, i) => (
                  <Text key={`o-${i}`}>{line || ' '}</Text>
                ))}
              </Box>
            )}
          </Box>
          {t.error && <Text color="error">{fit(t.error, cols - 2)}</Text>}
          {showResult && <Text dimColor>{fit(t.summary ? `Resumo: ${t.summary}` : `Resultado: ${t.answer}`, cols - 2)}</Text>}
          {helperLine && (
            <Text dimColor color={calls > 0 ? HAIKU.color : undefined}>
              {fit(helperLine, cols - 2)}
            </Text>
          )}
          {hasInput && Input && (
            // O campo ocupa a linha toda, deixando só o "enviar" no fim.
            <Box flexDirection="row" alignItems="center" gap={1} marginTop={gapInput}>
              <Text dimColor={!waiting} color={waiting ? 'warning' : undefined}>
                {waiting ? 'Responder ao agente' : 'Falar com o agente'}
              </Text>
              <Box flexGrow={1}>
                <Input
                  key={`msg-${t.id}`}
                  {...(waiting ? { autoFocus: true as const } : {})}
                  placeholder={
                    waiting
                      ? 'escreva a resposta; o agente continua de onde parou'
                      : live
                        ? 'corrija o rumo ou peça o status, sem parar o agente'
                        : 'peça um ajuste ou uma continuação'
                  }
                  submitLabel="enviar"
                  onSubmit={v => sendToTask($, t, v)}
                />
              </Box>
            </Box>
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
        <Box flexDirection="column" {...shell}>
          <Box flexDirection="row" gap={2} alignItems="center">
            <Button key="back" label="← Voltar" onPress={() => update($, viewA, () => '')} />
            <Text bold>{`Tarefas (${tasks.length})`}</Text>
            <Text dimColor>{fit(counts, cols - 60)}</Text>
            <Box flexGrow={1} />
            {pages > 1 && <Text dimColor>{`página ${listPage + 1} de ${pages}`}</Text>}
            {pages > 1 && listPage > 0 && <Button key="pg-prev" label="‹ Recentes" dimColor={dim(true)} onPress={() => turn(-1)} />}
            {pages > 1 && listPage < pages - 1 && <Button key="pg-next" label="Anteriores ›" dimColor={dim(true)} onPress={() => turn(1)} />}
            {finished > 0 && (
              <Button
                key="clear-done"
                label="Limpar concluídas"
                plain
                dimColor={dim(true)}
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
      if (editPlan) {
        void update($, duetoA, (d): DuetoState => ({ ...d, plan: { ...d.plan, effort: ef }, planOverride: true }))
        return update($, choiceA, c => ({ ...c, isOverride: true }))
      }
      // Trocar o nível não desliga o Ultracode: ele vale em qualquer esforço.
      return update($, choiceA, c => ({ ...c, effort: ef, isOverride: true }))
    }
    const pickUltra = () => {
      void pauseHeld($)
      // Liga ou desliga os fluxos de trabalho; o esforço escolhido continua o mesmo.
      return update($, choiceA, c => ({ ...c, ultra: !c.ultra, isOverride: true }))
    }
    const resetChoice = () => (suggestion ? applySuggestion($, suggestion, { force: true }) : update($, choiceA, c => ({ ...c, isOverride: false })))
    // A sugestão para a fase que a barra está ajustando.
    const sugModel: ModelId | undefined = !suggestion ? undefined : editPlan ? suggestion.duet?.plan.model : duo ? (suggestion.duet?.exec.model ?? suggestion.model) : suggestion.model

    // Clássico: os cartões entram quando cabe tudo, já contando um envio em espera (11 linhas).
    // Dueto: o contorno e a linha de fases comem altura, então os cartões entram sempre que
    // cabem agora; se um envio em espera não couber junto, eles dão lugar à linha de modelos
    // só enquanto a espera dura.
    const needFull = duo ? 2 + (isDesktop ? 2 : 4) + 2 + (held ? (isDesktop ? 3 : 4) : 0) : 11
    const full = rowsMax >= needFull && cols >= 64
    const wide = cols >= 112

    // Onde a tarefa roda: rótulo claro e uma frase dizendo o que acontece.
    const MODE_LABEL: Record<Mode, string> = narrow
      ? { auto: 'Auto', here: 'Aqui', agent: 'Paralelo' }
      : { auto: 'Automático', here: 'Esta conversa', agent: 'Agente paralelo' }
    const MODE_HINT_BUSY = 'Ocupada: a próxima vai em paralelo.'
    const MODE_HINT: Record<Mode, string> = {
      auto: 'Livre: aqui. Ocupada: em paralelo.',
      here: 'Sempre aqui; só este turno muda.',
      agent: 'Em segundo plano; conversa livre.',
    }

    const modeHint =
      route === 'agent'
        ? choice.isolated
          ? 'Em paralelo, numa cópia isolada.'
          : mode === 'auto'
            ? MODE_HINT_BUSY
            : MODE_HINT.agent
        : MODE_HINT[mode]

    // Texto de estado no cabeçalho.
    let status: string
    if (voiceNow) status = 'Modo voz: as mensagens seguem direto, sem confirmação nem agente. /maestro voz alterna'
    else if (held?.thinking) status = 'Consultando o Haiku para escolher o modelo…'
    else if (execHeld) status = 'Plano pronto: revise na conversa. A execução leva o plano e o contexto'
    else if (suggestion) {
      status = `${suggestion.source === 'haiku' ? 'Haiku sugere' : 'Sugestão'}: ${suggestion.reasons.join(' · ')}`
    } else if (flow?.stage === 'asking') status = 'O plano parou numa pergunta: responda na conversa, ela volta para o modelo de plano'
    else if (flow?.stage === 'planning') status = `Planejando com ${model(flow.plan.model).name}; a execução segue com ${model(flow.exec.model).name}`
    else if (mainBusy && mode === 'auto') status = 'Conversa ocupada: a próxima tarefa vai para um agente paralelo'
    else if (duo) status = 'Envie a tarefa no campo abaixo: eu sugiro quem planeja e quem executa'
    else status = 'Envie a tarefa no campo abaixo: eu sugiro modelo e esforço antes de rodar'
    const duetoLabel = tiny ? (duo ? '♫ ✓' : '♫') : duo ? '♫ Dueto ✓' : '♫ Dueto'
    const miniLabel = tiny ? '▾' : '▾ Minimizar'
    const statusCells = cols - 2 - brand.length - (duetoLabel.length + 5) - (wide ? 18 : 0) - (miniLabel.length + 5) - 8

    const modeButton = (id: Mode): RenderElement => (
      <Button
        key={`mode-${id}`}
        label={MODE_LABEL[id]}
        variant={mode === id ? 'primary' : undefined}
        dimColor={dim(mode !== id)}
        onPress={() => setMode($, id)}
      />
    )

    // Cartões dos modelos: nativos e clicáveis (o nome é o botão). Duas linhas de conteúdo.
    const cardGap = 2
    const cardCells = Math.floor((cols - 2 - cardGap * 3) / 4)
    const inner = Math.max(8, cardCells - 4)
    const card = (m: (typeof MODELS)[number]): RenderElement => {
      const isSel = active.model === m.id
      const isSug = sugModel === m.id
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
              label={narrow ? m.name.split(' ')[0] : m.name}
              variant={isSel ? 'primary' : undefined}
              dimColor={dim(!isSel)}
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
    const tiles = full && isDesktop
    // O envio em espera tem contorno (duas linhas); no desktop o conteúdo cabe numa linha.
    const heldOneRow = isDesktop
    const heldRows = held ? (heldOneRow ? 3 : 4) : 0
    const base = 1 + (duo ? 1 : 0) + (full ? (tiles ? 2 : 4) : 1) + 1 + 1 + heldRows
    // A barra mostra só a tarefa mais recente e, abaixo, o acesso à lista completa.
    // Durante a espera, só a linha da tarefa: a espera dura segundos.
    // Durante a espera, a linha da tarefa só aparece se sobrar altura depois das margens.
    const withAll = tasks.length > 0 && !held
    const showLatest = tasks.length > 0 && (!held || rowsMax - base >= 5)
    const taskWant = showLatest ? (withAll ? 2 : 1) : 0
    const spare = Math.max(0, Math.min(5, rowsMax - base - taskWant))
    let gapEffort = spare >= 1 ? 1 : 0
    let gapRodar = spare >= 2 ? 1 : 0
    let gapBelow = spare >= 3 ? 1 : 0
    let gapCards = spare >= 4 ? 1 : 0
    let gapTasks = held && spare >= 5 ? 1 : 0
    // Margem acima do bloco de modelos (cartões ou linha compacta).
    let gapModels = duo ? gapEffort : gapCards
    if (isDesktop) {
      // No desktop o botão é mais alto que a linha de texto e uma unidade de margem vale
      // meia linha: entre duas linhas de botões é preciso duas unidades para elas não
      // encostarem; entre botões e um bloco (cartões, envio em espera, tarefa), uma basta.
      // Toda linha recebe o mínimo primeiro; a segunda unidade entra enquanto houver altura.
      let units = Math.max(0, rowsMax - base - taskWant) * 2
      const take = (want: boolean): number => (want && units > 0 ? (units--, 1) : 0)
      gapEffort = take(true)
      gapRodar = take(true)
      gapModels = take(true)
      gapCards = take(duo)
      gapBelow = take(!!held || showLatest)
      gapTasks = take(!!held && showLatest)
      gapRodar += take(true)
      gapCards += take(duo)
      gapEffort += take(!full)
      gapModels += take(!full)
    }
    const latest = showLatest ? ordered[0] : undefined

    // A barra está desenhando a mensagem segurada: a partir daqui a contagem pode começar.
    // Em sessão nova, a barra demora a aparecer; só agora você consegue mexer nela.
    if (held) {
      if (heldShown !== held.id) {
        heldShown = held.id
        if (!held.thinking && !held.paused && held.secondsLeft === null)
          $.clock.after(50, () => void update($, heldA, hd => (hd && hd.id === held.id && hd.secondsLeft === null && !hd.paused ? { ...hd, secondsLeft: COUNTDOWN } : hd)))
      }
    } else heldShown = null
    const left = held && held.secondsLeft !== null ? held.secondsLeft : held?.thinking ? 0 : COUNTDOWN
    // O que acontece quando a contagem acaba: no Dueto, primeiro o plano, depois a execução.
    const heldVerb = execHeld ? 'executa' : twoPhase ? 'planeja' : 'envia'
    const heldColor = duo ? DUO : sel.color
    const heldText = held ? (execHeld ? `Executar o plano: ${held.text}` : held.text) : ''
    const sendLabel = (counting: boolean) => (execHeld ? (counting && !narrow ? 'Executar agora' : 'Executar') : counting && !narrow ? 'Enviar agora' : 'Enviar')
    const heldState = !held
      ? ''
      : held.thinking
        ? 'consultando o Haiku…'
        : held.secondsLeft !== null
          ? `${heldVerb} em ${held.secondsLeft}s`
          : held.paused
            ? 'aguardando você'
            : `${heldVerb} em ${COUNTDOWN}s`
    const heldDest = execHeld ? '→ esta conversa' : `→ ${route === 'agent' ? 'agente paralelo' : 'esta conversa'}${destNote}${ultra && route === 'agent' ? ' (sem Ultracode em paralelo)' : ''}`
    // Na linha única, o destino só aparece no modo Automático (nos outros, o botão já diz).
    const helperOn = choice.helper && canHelp(choice.model)
    // Na linha única do desktop, o destino vai curto quando a janela é estreita, e o
    // apoio vira um "+ Haiku" na cor da Haiku: sobra espaço para o título da tarefa.
    const shortDest = `→ ${route === 'agent' ? 'em paralelo' : 'aqui'}${ultra && route === 'agent' ? ' (sem Ultracode)' : ''}`
    const heldInfo =
      execHeld || narrow ? heldState : mode === 'auto' || (ultra && route === 'agent') ? `${heldState} ${cols >= 105 ? heldDest : shortDest}` : heldState
    const helperTag = helperOn ? '+ Haiku' : ''
    const HELD_BAR = tiny ? 3 : narrow ? 5 : 8
    const barFilled = Math.round((left / COUNTDOWN) * HELD_BAR)
    // Letras do título: o que sobra da linha, com texto proporcional (cerca de 1,25 por célula); os botões ocupam 23 ou 27.
    const heldTitleChars = Math.max(12, Math.floor((cols - 2 - 4 - 4 - HELD_BAR - 8 - (heldInfo.length + helperTag.length + 2) / 1.25 - (held && (held.thinking || held.secondsLeft !== null) ? 29 : 25)) * 1.25))

    return (
      <Box flexDirection="column" {...shell}>
        {/* cabeçalho: marca e estado */}
        <Box flexDirection="row" gap={2} alignItems="center">
          <Box flexShrink={0}>
            <Text color={brandColor} bold wrap="truncate-end">{brand}</Text>
          </Box>
          {/* No desktop o texto é proporcional: a linha corta sozinha na borda, sem estimativa. */}
          <Box flexGrow={1} flexShrink={1} minWidth={0}>
            <Text dimColor wrap="truncate-end">{isDesktop ? status : fit(status, statusCells)}</Text>
          </Box>
          {/* Dueto: um modelo planeja, outro executa o plano */}
          <Button key="dueto" label={duetoLabel} variant={duo ? 'primary' : undefined} dimColor={dim(!duo)} onPress={() => toggleDueto($)} />
          {wide && (
            <Button key="confirm" label={confirm ? 'Confirmar envio ✓' : 'Confirmar envio'} dimColor={dim(!confirm)} onPress={() => setConfirm($, !confirm)} />
          )}
          <Button key="collapse" label={miniLabel} role="dismiss" dimColor={dim(true)} onPress={() => update($, collapsedA, () => true)} />
        </Box>

        {/* Dueto: as duas fases; a marcada é a que os cartões e o esforço ajustam */}
        {duo && (
          <Box key="row-phases" flexDirection="row" gap={2} alignItems="center" marginTop={gapCards}>
            {rowLabel('Fases')}
            {twoPhase ? (
              <Box flexDirection="row" gap={1} alignItems="center">
                <Button
                  key="ph-plan"
                  label={execHeld ? L('✓ Plano', '✓') : L('1 Plano', '1')}
                  variant={editPlan ? 'primary' : undefined}
                  dimColor={dim(!editPlan)}
                  onPress={() => (execHeld ? undefined : update($, duetoA, (d): DuetoState => ({ ...d, edit: 'plan' })))}
                />
                {pill(dueto.plan.model, planEffort, 'pill-fp')}
                <Text color={DUO} bold>→</Text>
                <Button
                  key="ph-exec"
                  label={L('2 Execução', '2')}
                  variant={!editPlan ? 'primary' : undefined}
                  dimColor={dim(editPlan)}
                  onPress={() => update($, duetoA, (d): DuetoState => ({ ...d, edit: 'exec' }))}
                />
                {pill(choice.model, execEffort, 'pill-fx', ultra, choice.helper && cols >= 96)}
              </Box>
            ) : (
              <Box flexDirection="row" gap={1} alignItems="center">
                {pill(choice.model, execEffort, 'pill-fx', ultra, choice.helper)}
                {!tiny && <Text dimColor>{fit('sem plano: roda direto, numa fase só', cols - 50)}</Text>}
              </Box>
            )}
            {twoPhase && cols >= 124 && <Text dimColor>{execHeld ? 'o plano está na conversa' : 'cartões e esforço ajustam a fase marcada'}</Text>}
            <Box flexGrow={1} />
            {!execHeld && (
              <Button
                key="ph-single"
                label={dueto.single ? L('Com plano', 'Com plano', '2 fases') : L('Sem plano', 'Sem plano', '1 fase')}
                dimColor={dim(true)}
                onPress={() => {
                  void pauseHeld($)
                  const toSingle = !dueto.single
                  // Sem plano, a tarefa inteira fica com o modelo sugerido para ela; com plano, com o da execução.
                  if (suggestion) {
                    const pick: PhaseChoice = toSingle
                      ? { model: suggestion.model, effort: suggestion.effort }
                      : (suggestion.duet?.exec ?? duetFor(suggestion.model, suggestion.effort).exec)
                    void update($, choiceA, c => ({ ...c, model: pick.model, effort: pick.effort, helper: c.helper && canHelp(pick.model), isOverride: true }))
                  }
                  return update($, duetoA, (d): DuetoState => ({ ...d, single: toSingle, edit: toSingle ? 'exec' : 'plan', planOverride: true }))
                }}
              />
            )}
          </Box>
        )}

        {/* modelos */}
        {tiles ? (
          <Box marginTop={gapModels}>
            {h('Client', {
              key: 'cards',
              module: './cards.tsx',
              width: cols - 2,
              props: {
                strong: lit,
                cardCells,
                gap: cardGap,
                cards: MODELS.map(m => ({
                  id: m.id,
                  name: narrow ? m.name.split(' ')[0] : m.name,
                  color: m.color,
                  cost: m.cost,
                  tagline: m.tagline,
                  fit: suggestion ? (suggestion.fits[m.id] ?? 0) : null,
                  isSel: active.model === m.id,
                  isSug: sugModel === m.id,
                })),
              },
            })}
          </Box>
        ) : full ? (
          <Box flexDirection="row" gap={cardGap} marginTop={gapModels}>
            {MODELS.map(card)}
          </Box>
        ) : (
          <Box flexDirection="row" gap={2} alignItems="center" marginTop={gapModels}>
            {!tiny && (
              <Box width={9} flexShrink={0}>
                <Text dimColor={!lit}>Modelo</Text>
              </Box>
            )}
            <Box flexDirection="row" gap={1} alignItems="center">
              {MODELS.map(m => (
                <Box key={`mm-${m.id}`} flexDirection="row" alignItems="center">
                  <Text color={m.color}>● </Text>
                  <Button
                    key={`m-${m.id}`}
                    label={`${narrow ? m.name.split(' ')[0] : m.name}${sugModel === m.id ? ' ★' : ''}`}
                    variant={active.model === m.id ? 'primary' : undefined}
                    dimColor={dim(active.model !== m.id)}
                    onPress={() => pickModel($, m.id)}
                  />
                </Box>
              ))}
            </Box>
          </Box>
        )}

        {/* esforço e Ultracode */}
        <Box key="row-effort" flexDirection="row" gap={2} alignItems="center" marginTop={gapEffort}>
          {rowLabel('Esforço')}
          {Svg && !tiny && <Svg key="meter" source={effortMeter(effort, sel.color)} alt={`Esforço ${effort}${ultra ? ' com Ultracode' : ''}`} />}
          <Box flexDirection="row" gap={1} alignItems="center">
            {sel.efforts.map(ef => (
              <Button
                key={`e-${ef}`}
                label={narrow ? EF[ef] : ef}
                variant={effort === ef ? 'primary' : undefined}
                dimColor={dim(effort !== ef)}
                onPress={() => pickEffort(ef)}
              />
            ))}
            <Button
              key="e-ultracode"
              label={ultra ? L('Ultracode ✓', 'Ultra ✓') : L('Ultracode', 'Ultra')}
              variant={ultra ? 'primary' : undefined}
              dimColor={dim(!ultra)}
              onPress={pickUltra}
            />
          </Box>
          <Box flexGrow={1} />
          {/* Apoio Haiku: só acima da Haiku; fica à direita, separado dos níveis de esforço */}
          {canHelp(choice.model) && (
            <Button
              key="helper"
              label={choice.helper ? L('Apoio Haiku ✓', '+Haiku ✓') : L('Apoio Haiku', '+Haiku')}
              variant={choice.helper ? 'primary' : undefined}
              dimColor={dim(!choice.helper)}
              onPress={() => toggleHelper($)}
            />
          )}
          {choice.isOverride && suggestion && (
            <Button key="reset" label={!narrow && (isDesktop || cols >= 112) ? '↺ Sugestão' : '↺'} dimColor={dim(true)} onPress={resetChoice} />
          )}
          {draft.trim() && !held && !tiny && (
            <Button key="ai" label={aiBusy ? L('Consultando…', '…') : L('Haiku opina', 'Opinar')} dimColor={dim(true)} onPress={() => (aiBusy ? undefined : askHaiku($))} />
          )}
        </Box>

        {/* onde rodar, com a explicação do modo escolhido */}
        <Box key="row-mode" flexDirection="row" gap={2} alignItems="center" marginTop={gapRodar}>
          {rowLabel('Rodar em')}
          <Box flexDirection="row" gap={1} alignItems="center">
            {modeButton('auto')}
            {modeButton('here')}
            {modeButton('agent')}
          </Box>
          {/* a dica ocupa o que sobra e corta na borda, sem quebrar em duas linhas */}
          <Box flexGrow={1} flexShrink={1} minWidth={0}>
            {!narrow && (
              <Text dimColor wrap="truncate-end">
                {isDesktop ? modeHint : fit(modeHint, cols - 2 - 9 - 48 - 14 - 6)}
              </Text>
            )}
          </Box>
          {/* Worktree: sempre visível; ligado, a tarefa vai como agente paralelo numa cópia do repositório */}
          <Button
            key="iso"
            label={choice.isolated ? L('Worktree ✓', 'Worktree ✓', 'WT ✓') : L('Worktree', 'Worktree', 'WT')}
            variant={choice.isolated ? 'primary' : undefined}
            dimColor={dim(!choice.isolated)}
            onPress={() => {
              void pauseHeld($)
              return update($, choiceA, c => ({ ...c, isolated: !c.isolated }))
            }}
          />
        </Box>

        {/* envio em espera: contorno arredondado na cor do modelo e fundo leve no desktop */}
        {held && (
          <Box
            flexDirection="column"
            marginTop={gapBelow}
            paddingX={1}
            borderStyle="round"
            borderColor={heldColor}
            backgroundColor={isDesktop ? (duo ? '#14101273' : `${heldColor}1a`) : undefined}
          >
            {heldOneRow ? (
              // Desktop: uma linha só (o modelo e o esforço já estão marcados acima).
              <Box flexDirection="row" gap={2} alignItems="center">
                <Box flexDirection="row" gap={1}>
                  <Text color={heldColor} bold>{held.thinking ? '◌' : '▶'}</Text>
                  <Text bold>{clip(heldText, heldTitleChars)}</Text>
                </Box>
                <Box flexDirection="row">
                  <Text color={heldColor}>{'━'.repeat(barFilled)}</Text>
                  <Text dimColor>{'━'.repeat(HELD_BAR - barFilled)}</Text>
                </Box>
                <Text dimColor>{heldInfo}</Text>
                {helperTag && <Text color={model('haiku').color}>{helperTag}</Text>}
                <Box flexGrow={1} />
                <Box flexDirection="row" gap={1}>
                  <Button
                    key="send-now"
                    label={sendLabel(held.thinking || held.secondsLeft !== null)}
                    variant="primary"
                    onPress={() => fireHeld($, held.id)}
                  />
                  <Button key="cancel" label={tiny ? '✕' : 'Cancelar'} dimColor={dim(true)} onPress={() => cancelHeld($)} />
                </Box>
              </Box>
            ) : (
              <Box flexDirection="column">
                <Box flexDirection="row" gap={1}>
                  <Text color={heldColor} bold>{held.thinking ? '◌' : '▶'}</Text>
                  <Text bold>{fit(heldText, cols - 10)}</Text>
                </Box>
                <Box flexDirection="row" gap={2} alignItems="center">
                  {twoPhase && !execHeld && pill(dueto.plan.model, planEffort, 'pill-hp')}
                  {twoPhase && !execHeld && <Text color={DUO} bold>→</Text>}
                  {pill(choice.model, execEffort, 'pill-hd', ultra && route !== 'agent', choice.helper)}
                  {!narrow && <Text dimColor>{heldDest}</Text>}
                  {!tiny && <Box flexDirection="row">
                    <Text color={heldColor}>{'━'.repeat(twoPhase && !execHeld ? Math.ceil(left / 2) : left)}</Text>
                    <Text dimColor>{'━'.repeat(twoPhase && !execHeld ? Math.ceil(COUNTDOWN / 2) - Math.ceil(left / 2) : COUNTDOWN - left)}</Text>
                  </Box>}
                  <Text dimColor>{heldState}</Text>
                  <Box flexGrow={1} />
                  <Box flexDirection="row" gap={1}>
                    <Button
                      key="send-now"
                      label={sendLabel(held.thinking || held.secondsLeft !== null)}
                      variant="primary"
                      onPress={() => fireHeld($, held.id)}
                    />
                    <Button key="cancel" label={tiny ? '✕' : 'Cancelar'} dimColor={dim(true)} onPress={() => cancelHeld($)} />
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
