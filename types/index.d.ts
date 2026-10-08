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
}

export type Choice = {
  model: ModelId
  effort: Effort
  // Ultracode: o sexto degrau do esforço (xhigh com fluxos de trabalho ligados).
  ultra: boolean
  isOverride: boolean
  isolated: boolean
}

export type Action = { id: string; text: string; state: 'run' | 'ok' | 'err' }

export type TaskStatus = 'starting' | 'running' | 'done' | 'error' | 'stopped'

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
  tokensIn?: number
  tokensOut?: number
  actualModel?: string
}

export type Held = {
  id: string
  text: string
  thinking: boolean
  paused: boolean
  secondsLeft: number | null
}

export type LastRun = { model: ModelId; effort: Effort; ultra?: boolean; isLive: boolean }

declare module 'claude-code' {
  interface PluginState {
    maestro: {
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
    }
  }
}
