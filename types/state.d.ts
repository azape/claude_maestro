// Contrato de estado do mod: os valores que ele guarda em $.state, sob o nome do plugin.
// O contrato precisa ser autocontido (sem import), então repete os tipos de
// types/index.d.ts, que é o arquivo que o código importa. Mudou um tipo lá, mude aqui.

export type ModelId = 'haiku' | 'sonnet' | 'opus' | 'fable'
export type Effort = 'low' | 'medium' | 'high' | 'xhigh' | 'max'
export type Mode = 'auto' | 'here' | 'agent'

export type Suggestion = {
  model: ModelId
  effort: Effort
  score: number
  reasons: string[]
  fits: Record<ModelId, number>
  planOnly: boolean
  confidence: 'alta' | 'baixa'
  source: 'heuristica' | 'haiku'
  // Apoio Haiku: o modelo principal delega leituras, buscas e resumos a um ajudante Haiku.
  helper: boolean
  // Dueto: quem planeja e quem executa, quando a tarefa roda em duas fases.
  duet?: Duet
}

// As duas fases do modo Dueto. `single`: tarefa simples, roda direto, sem plano.
export type PhaseChoice = { model: ModelId; effort: Effort }
export type Duet = { plan: PhaseChoice; exec: PhaseChoice; single: boolean }
export type Phase = 'plan' | 'exec'

// Modo Dueto: ligado, a escolha da fase de plano e qual fase a barra está ajustando.
// A fase de execução usa a escolha normal (Choice).
// Modo voz: até quando o Maestro deixa as mensagens passarem direto, e se foi ligado à mão.
export type VoiceState = { until: number; forced: boolean; why: string }
export type DuetoState = { active: boolean; plan: PhaseChoice; edit: Phase; single: boolean; planOverride: boolean }

// Uma tarefa em duas fases em andamento na conversa principal.
// planning: o modelo de plano está trabalhando; asking: o plano terminou numa pergunta
// e espera a sua resposta; ready: plano pronto, execução à espera da confirmação.
export type Flow = {
  id: string
  text: string
  plan: PhaseChoice
  exec: { model: ModelId; effort: Effort; ultra: boolean; helper: boolean }
  stage: 'planning' | 'asking' | 'ready'
  at: number
}

export type Choice = {
  model: ModelId
  effort: Effort
  // Ultracode: o sexto degrau do esforço (xhigh com fluxos de trabalho ligados).
  ultra: boolean
  isOverride: boolean
  isolated: boolean
  // Apoio Haiku ligado para a próxima tarefa (só vale para Sonnet, Opus e Fable).
  helper: boolean
}

export type Action = { id: string; text: string; state: 'run' | 'ok' | 'err' }

// waiting: o agente parou para perguntar algo e espera a sua resposta.
export type TaskStatus = 'starting' | 'running' | 'waiting' | 'done' | 'error' | 'stopped'

export type Task = {
  id: string
  kind: 'main' | 'agent'
  agentId?: string
  turnId?: string
  prompt: string
  title: string
  model: ModelId | 'other'
  effort: Effort
  ultra?: boolean
  isolated: boolean
  status: TaskStatus
  startedAt: number
  endedAt?: number
  tools: number
  actions: Action[]
  answer?: string
  error?: string
  // Tokens do modelo principal: entrada (sem cache), saída e leituras de cache.
  tokensIn?: number
  tokensOut?: number
  cacheRead?: number
  actualModel?: string
  // Apoio Haiku: ligado, chamadas feitas, em andamento e tokens do ajudante.
  helper?: boolean
  helperCalls?: number
  helperLive?: number
  helperIn?: number
  helperOut?: number
  helperCache?: number
  // Resumo de uma linha do resultado, feito pela Haiku.
  summary?: string
  // Agentes paralelos: o último texto que o agente escreveu e quando algo mudou por
  // último (ferramenta nova, ferramenta terminada ou texto novo), lidos da conversa dele.
  output?: string
  lastActivityAt?: number
  // A pergunta do agente, quando ele parou esperando a sua resposta.
  question?: string
  // Dueto: a fase desta tarefa. No agente de plano, `then` guarda quem executa depois.
  phase?: Phase
  execNext?: { model: ModelId; effort: Effort; helper: boolean; isolated: boolean }
}

// Uma tarefa encerrada, guardada para o relatório de custo e acerto.
export type HistoryEntry = {
  at: number
  kind: 'main' | 'agent'
  model: ModelId | 'other'
  effort: Effort
  helper: boolean
  status: TaskStatus
  ms: number
  tokensIn: number
  tokensOut: number
  cacheRead: number
  helperCalls: number
  helperIn: number
  helperOut: number
  helperCache: number
  cost: number
  costSolo: number
  phase?: Phase
}

export type Held = {
  id: string
  text: string
  thinking: boolean
  paused: boolean
  secondsLeft: number | null
  // A mensagem inteira, com os blocos que o app anexou (é o que volta à conversa), e
  // desde quando está segurada. Ficam no estado para sobreviver a uma recarga do mod.
  raw?: string
  since?: number
  // Dueto: esta contenção é a execução de um plano pronto (e de qual tarefa).
  kind?: 'exec'
  flowId?: string
}

// Uma escolha à espera do turno da conversa (casada pelo texto) ou já ligada a um turno.
export type Pending = { text: string; model: ModelId; effort: Effort; ultra: boolean; helper: boolean; at: number; phase?: Phase; flowId?: string }
export type TurnChoice = { model: ModelId; effort: Effort; ultra: boolean; helper: boolean; at: number; phase?: Phase; flowId?: string }

export type LastRun = { model: ModelId; effort: Effort; ultra?: boolean; isLive: boolean }

declare module 'claude-code' {
  interface PluginState {
    'azape-maestro': {
      draft: string
      suggestion: Suggestion | null
      choice: Choice
      tasks: Task[]
      view: string
      now: number
      aiBusy: boolean
      mode: Mode
      collapsed: boolean
      lastRun: LastRun | null
      held: Held | null
      confirm: boolean
      mainBusy: boolean
      pending: Pending[]
      turns: Record<string, TurnChoice>
      beat: number
      hasUi: boolean
      dueto: DuetoState
      flow: Flow | null
      voice: VoiceState
    }
  }
}
