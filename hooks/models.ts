import type { Effort, ModelId } from '../types'

export type ModelInfo = {
  id: ModelId
  name: string
  fullId: string
  tagline: string
  bestFor: string
  efforts: Effort[]
  defaultEffort: Effort
  cost: number
  speed: number
  center: number
  color: string
  note?: string
}

// Últimos modelos públicos (out/2026). O alias passado ao Claude Code sempre
// resolve para a versão mais nova da família. Os quatro aceitam os cinco níveis
// de esforço; o padrão é medium, exceto no Fable (high).
export const MODELS: ModelInfo[] = [
  {
    id: 'haiku',
    name: 'Haiku 5.5',
    fullId: 'claude-haiku-5-5',
    tagline: 'rápido e barato',
    bestFor: 'renomear, formatar, explicar, commits, buscas',
    efforts: ['low', 'medium', 'high', 'xhigh', 'max'],
    defaultEffort: 'medium',
    cost: 1,
    speed: 4,
    center: 12,
    color: '#2bb5a0',
  },
  {
    id: 'sonnet',
    name: 'Sonnet 5.5',
    fullId: 'claude-sonnet-5-5',
    tagline: 'o dia a dia',
    bestFor: 'features, bugs comuns, testes, revisão de PR',
    efforts: ['low', 'medium', 'high', 'xhigh', 'max'],
    defaultEffort: 'medium',
    cost: 2,
    speed: 3,
    center: 42,
    color: '#4c8dff',
  },
  {
    id: 'opus',
    name: 'Opus 5.5',
    fullId: 'claude-opus-5-5',
    tagline: 'complexo',
    bestFor: 'arquitetura, refatoração grande, bugs difíceis, segurança',
    efforts: ['low', 'medium', 'high', 'xhigh', 'max'],
    defaultEffort: 'medium',
    cost: 3,
    speed: 2,
    center: 68,
    color: '#a879ff',
  },
  {
    id: 'fable',
    name: 'Fable 5.1',
    fullId: 'claude-fable-5-1',
    tagline: 'fronteira (Mythos)',
    bestFor: 'escopo enorme, problemas que resistiram, reescritas',
    efforts: ['low', 'medium', 'high', 'xhigh', 'max'],
    defaultEffort: 'high',
    cost: 4,
    speed: 1,
    center: 90,
    color: '#f2a33a',
    note: 'exige acesso ao Fable na conta',
  },
]

export const EFFORT_HINT: Record<Effort, string> = {
  low: 'resposta direta, quase sem raciocínio',
  medium: 'equilíbrio entre velocidade e cuidado',
  high: 'pensa antes de agir, revisa o próprio trabalho',
  xhigh: 'raciocínio longo para problemas difíceis',
  max: 'tudo que o modelo tem, mais lento e caro',
}

export const EFFORT_LEVEL: Record<Effort, number> = { low: 1, medium: 2, high: 3, xhigh: 4, max: 5 }

const OTHER: ModelInfo = {
  ...MODELS[1]!,
  name: 'Sessão',
  fullId: '',
  tagline: 'modelo padrão da sessão',
  color: '#8b8b93',
}

export function model(id: string): ModelInfo {
  return MODELS.find(m => m.id === id) ?? OTHER
}

// "claude-opus-5-5" -> "opus"
export function family(fullId: string): ModelId | undefined {
  return MODELS.find(m => fullId.toLowerCase().includes(m.id))?.id
}

export function agentType(id: ModelId, effort: Effort, isolated: boolean): string {
  return `${id}-${effort}${isolated ? '-wt' : ''}`
}

export function fitEffort(id: ModelId, wanted: Effort): Effort {
  const m = model(id)
  return m.efforts.includes(wanted) ? wanted : m.defaultEffort
}
