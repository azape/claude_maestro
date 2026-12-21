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
  // Preço da API em US$ por milhão de tokens (entrada, saída, leitura de cache).
  price: { in: number; out: number; cache: number }
}

// Últimos modelos públicos (21/dez/2026; a Haiku mais nova segue sendo a 5.5). O Maestro pede o modelo ao Claude Code pelo
// alias da família (haiku, sonnet, opus, fable), que resolve para a versão mais nova;
// nome, id completo e preço aqui servem para a barra e para o custo estimado. Os quatro
// aceitam os cinco níveis de esforço; o padrão é medium, exceto no Fable (high).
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
    // Até 100 mil tokens de prompt; acima disso, 0,50 / 2,50 / 0,05.
    price: { in: 0.1, out: 0.5, cache: 0.01 },
  },
  {
    id: 'sonnet',
    name: 'Sonnet 5.6',
    fullId: 'claude-sonnet-5-6',
    tagline: 'o dia a dia',
    bestFor: 'features, bugs comuns, testes, revisão de PR',
    efforts: ['low', 'medium', 'high', 'xhigh', 'max'],
    defaultEffort: 'medium',
    cost: 2,
    speed: 3,
    center: 42,
    color: '#4c8dff',
    price: { in: 2, out: 10, cache: 0.1 },
  },
  {
    id: 'opus',
    name: 'Opus 5.6',
    fullId: 'claude-opus-5-6',
    tagline: 'complexo',
    bestFor: 'arquitetura, refatoração grande, bugs difíceis, segurança',
    efforts: ['low', 'medium', 'high', 'xhigh', 'max'],
    defaultEffort: 'medium',
    cost: 3,
    speed: 2,
    center: 68,
    color: '#a879ff',
    price: { in: 4, out: 20, cache: 0.2 },
  },
  {
    id: 'fable',
    name: 'Fable 5.2',
    fullId: 'claude-fable-5-2',
    tagline: 'fronteira (Mythos)',
    bestFor: 'escopo enorme, problemas que resistiram, reescritas',
    efforts: ['low', 'medium', 'high', 'xhigh', 'max'],
    defaultEffort: 'high',
    cost: 4,
    speed: 1,
    center: 90,
    color: '#f2a33a',
    note: 'exige acesso ao Fable na conta',
    // Fable 5.2: mais barato que o 5.1 (que custava 10 / 50 / 0,25).
    price: { in: 8, out: 40, cache: 0.2 },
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

// "claude-opus-5-6" -> "opus"
export function family(fullId: string): ModelId | undefined {
  return MODELS.find(m => fullId.toLowerCase().includes(m.id))?.id
}

// Custo em US$ de um volume de tokens num modelo. A Haiku 5.5 cobra mais caro quando
// um prompt passa de 100 mil tokens; aqui vale a faixa comum (prompts menores).
export function costOf(id: string, tokensIn: number, tokensOut: number, cacheRead = 0): number {
  const p = model(id).price
  return (tokensIn * p.in + tokensOut * p.out + cacheRead * p.cache) / 1e6
}

export function fmtUsd(v: number): string {
  if (v <= 0) return 'US$ 0'
  if (v < 0.01) return 'menos de US$ 0,01'
  return `US$ ${v.toFixed(2).replace('.', ',')}`
}

// O ajudante do Apoio Haiku: o modelo principal o chama pelo nome azape-maestro:apoio.
export const HELPER_TYPE = 'apoio'
export const canHelp = (id: string) => id === 'sonnet' || id === 'opus' || id === 'fable'

export function agentType(id: ModelId, effort: Effort, isolated: boolean): string {
  return `${id}-${effort}${isolated ? '-wt' : ''}`
}

export function fitEffort(id: ModelId, wanted: Effort): Effort {
  const m = model(id)
  return m.efforts.includes(wanted) ? wanted : m.defaultEffort
}
