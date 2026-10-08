export type ModelId = 'haiku' | 'sonnet' | 'opus' | 'fable'
export type Effort = 'low' | 'medium' | 'high' | 'xhigh' | 'max'
export type Mode = 'here' | 'agent'

export type Suggestion = {
  model: ModelId
  effort: Effort
  score: number
  reasons: string[]
  fits: Record<ModelId, number>
  planOnly: boolean
  source: 'heuristica' | 'haiku'
  note?: string
}

export type Choice = {
  model: ModelId
  effort: Effort
  isOverride: boolean
  isolated: boolean
}

export type Action = { id: string; text: string; state: 'run' | 'ok' | 'err' }

export type TaskStatus = 'starting' | 'running' | 'done' | 'error' | 'stopped'

export type Task = {
  id: string
  agentId?: string
  prompt: string
  title: string
  model: ModelId
  effort: Effort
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

export type LastRun = { model: ModelId; effort: Effort; isLive: boolean }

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
    }
  }
}
