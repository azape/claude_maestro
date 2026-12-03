import type { Duet, Effort, ModelId, Suggestion } from '../types'
import { MODELS, canHelp, fitEffort } from './models'

type Rule = { re: RegExp; d: number; why: string }

// Pistas em português e inglês. d > 0 puxa para modelos mais fortes.
const RULES: Rule[] = [
  { re: /\b(typo|erro de digita|renome|rename|formatar|formate|formatação|prettier|lint|coment[aá]ri|docstring|readme|mensagem de commit|commit message|changelog|traduz|translate|bump)/i, d: -22, why: 'Tarefa mecânica e localizada' },
  { re: /\b(explica|explain|o que (faz|é)|what does|resum|summari[sz]|lista(r)? |list the|onde fica|where is|encontr|find )/i, d: -14, why: 'Leitura ou busca, sem mudança complexa' },
  { re: /\b(verifi[cq]|confer[ei]|consult[ae]|existe (algum|alguma)|tem (algum|alguma)|check (if|whether)|is there|look (up|for))/i, d: -4, why: 'Consulta ou verificação' },
  { re: /\b(jira|tickets?|issues?|confluence|slack|notion|calend[aá]rio|planilha|spreadsheet|drive|crm)\b/i, d: 2, why: 'Várias consultas em ferramentas externas' },
  { re: /\b(resum[aeio]|summari[sz]e|extrai|extract|compar[ae])/i, d: -8, why: 'Leitura e resumo' },
  { re: /\b(analis[ae]|investig|diagnostic|por que|why|motivo|causa)/i, d: 8, why: 'Exige análise' },
  { re: /\b(logs?|stack ?traces?|exce[cç](ão|ões)|exceptions?|erros? (\d{3}|5\d\d)|5\d\d)\b/i, d: 10, why: 'Diagnóstico a partir de logs e erros' },
  { re: /\b(layout|responsiv\w*|anima[cç](ão|ões)|animad[oa]s?|animar|interface|tela|telas|front-?end|mobile|css|ux|mascote)\b/i, d: 10, why: 'Interface e comportamento visual' },
  { re: /\b(planej|roadmap|estrat[eé]g|proposta|propose|escopo)/i, d: 12, why: 'Planejamento e decisão' },
  { re: /\b(implementa|implement|cria(r)? |adiciona|add |endpoint|rota|route|componente|component|crud|formul[aá]rio|valida[cç])/i, d: 10, why: 'Implementação de funcionalidade' },
  { re: /\b(corrig|conserta|fix|bug|quebr|broken|falha|n[aã]o funciona)/i, d: 8, why: 'Correção de bug' },
  { re: /\b(testes?|tests?|spec|cobertura|coverage)\b/i, d: 5, why: 'Escrita de testes' },
  { re: /\b(revis|review|pull request|code review)/i, d: 12, why: 'Revisão exige julgamento' },
  { re: /\b(refator|refactor|reestrutur|restructur)/i, d: 18, why: 'Refatoração mexe em vários pontos' },
  { re: /\b(arquitetur|architect|design do sistema|system design|escalab|scalab|modelagem|schema)/i, d: 24, why: 'Decisão de arquitetura' },
  { re: /\b(migra|migration|upgrade|portar|port to)/i, d: 16, why: 'Migração com risco de regressão' },
  { re: /\b(concorr|concurren|race condition|deadlock|intermitente|flaky|memory leak|vazamento de mem)/i, d: 26, why: 'Bug difícil (concorrência ou intermitência)' },
  { re: /\b(seguran|security|vulnerab|autentica|autoriza|auth\b|oauth|jwt|criptograf|encrypt)/i, d: 14, why: 'Toca em segurança' },
  { re: /\b(performance|desempenho|otimiz|optimi|lent[oa]|slow|lat[eê]ncia|latency)/i, d: 14, why: 'Otimização exige análise' },
  { re: /\b(do zero|from scratch|reescrev|rewrite|sistema inteiro|todo o (projeto|sistema|reposit)|monorepo|v[aá]rios reposit|multiple repos)/i, d: 28, why: 'Escopo amplo, muitos arquivos' },
  { re: /\b(j[aá] tentei|n[aã]o consigo|ningu[eé]m sabe|a fundo|root cause|causa raiz)/i, d: 22, why: 'Problema que resistiu a tentativas' },
]

// Pistas de muita leitura antes do raciocínio: é onde o Apoio Haiku compensa, porque
// a maior parte dos tokens vai para ler, buscar e consultar, não para decidir.
const VOLUME: RegExp[] = [
  /\b(logs?|stack ?traces?|hist[oó]rico|commits|pull requests|prs)\b/i,
  /\b(jira|tickets?|issues|confluence|slack|notion|planilha|spreadsheet|drive|crm|banco de dados|database|consultas?|queries)\b/i,
  /\b(investig|analis|diagnostic|levant|mape(ar|ie)|varr|audit|revis|review|pesquis|research)/i,
  /\b(todos? os|todas? as|o reposit[oó]rio inteiro|monorepo|v[aá]rios (arquivos|servi[cç]os|reposit)|codebase|base de c[oó]digo|documenta[cç])/i,
  /\b\d+ (servi[cç]os|reposit[oó]rios|arquivos|projetos|apps|m[oó]dulos|tickets)\b/i,
]

// Liga o apoio quando o modelo é Sonnet ou acima e a tarefa tem pista de volume de
// leitura (ou cita muitos arquivos). Tarefa focada e pequena não ganha com delegar.
export function helperFor(id: ModelId, text: string, filesCited = 0): boolean {
  if (!canHelp(id)) return false
  const hits = VOLUME.filter(re => re.test(text)).length
  return hits >= 1 || filesCited >= 5
}

const PLAN_ONLY = /\b(planej|s[oó] (analis|plane)|apenas (analis|plane)|sem alterar|n[aã]o alter|read-only|somente leitura)/i

const BASE = 32
const SPREAD = 16

// Nas sugestões automáticas, Opus e Fable não passam de medium: nesses modelos o
// esforço médio já rende o melhor resultado. Acima disso, só por escolha manual.
const AUTO_EFFORT_CAP: Partial<Record<ModelId, Effort>> = { opus: 'medium', fable: 'medium' }
const ORDER: Effort[] = ['low', 'medium', 'high', 'xhigh', 'max']

export function capAuto(model: ModelId, effort: Effort): Effort {
  const cap = AUTO_EFFORT_CAP[model]
  return cap && ORDER.indexOf(effort) > ORDER.indexOf(cap) ? cap : effort
}

function bandFor(score: number): { model: ModelId; effort: Effort } {
  if (score < 14) return { model: 'haiku', effort: 'low' }
  if (score < 26) return { model: 'haiku', effort: 'medium' }
  if (score < 36) return { model: 'sonnet', effort: 'low' }
  if (score < 46) return { model: 'sonnet', effort: 'medium' }
  if (score < 58) return { model: 'sonnet', effort: 'high' }
  if (score < 70) return { model: 'opus', effort: 'high' }
  if (score < 83) return { model: 'opus', effort: 'xhigh' }
  if (score < 93) return { model: 'fable', effort: 'xhigh' }
  return { model: 'fable', effort: 'max' }
}

export function recommend(text: string): Suggestion | null {
  const t = text.trim()
  if (t.length < 4) return null

  let score = BASE
  const hits: { d: number; why: string }[] = []
  // O pedido principal é a primeira frase. Pistas que puxam para baixo (listar, resumir,
  // verificar, explicar) só contam quando estão nele: um "depois liste os arquivos e
  // resuma" no fim não transforma uma implementação em tarefa de Haiku.
  const main = (t.split(/\n\s*\n/)[0] ?? t).split(/(?<=[.!?])\s+/)[0] ?? t
  for (const r of RULES) {
    if (r.d < 0 && !r.re.test(main)) continue
    if (r.re.test(t)) {
      score += r.d
      hits.push({ d: r.d, why: r.why })
    }
  }

  const words = t.split(/\s+/).length
  if (words > 300) {
    score += 14
    hits.push({ d: 14, why: 'Descrição longa' })
  } else if (words > 120) {
    score += 8
    hits.push({ d: 8, why: 'Descrição detalhada' })
  }

  const files = t.match(/[\w./-]+\.(tsx?|jsx?|py|go|rb|java|kt|swift|cs|php|rs|vue|html|css|sql|ya?ml|json)\b/gi) ?? []
  if (files.length >= 8) {
    score += 14
    hits.push({ d: 14, why: `${files.length} arquivos citados` })
  } else if (files.length >= 3) {
    score += 7
    hits.push({ d: 7, why: `${files.length} arquivos citados` })
  }

  const items = t.split('\n').filter(l => /^\s*([-*•]|\d+[.)])\s/.test(l)).length
  if (items >= 5) {
    score += 8
    hits.push({ d: 8, why: `${items} itens na lista` })
  }

  score = Math.max(0, Math.min(100, score))
  const band = bandFor(score)

  const fits = fitsFor(score)

  const reasons = hits
    .sort((a, b) => Math.abs(b.d) - Math.abs(a.d))
    .slice(0, 3)
    .map(h => h.why)
  if (reasons.length === 0) reasons.push('Sem pistas fortes: padrão do dia a dia')

  return {
    model: band.model,
    effort: capAuto(band.model, fitEffort(band.model, band.effort)),
    score,
    reasons,
    fits,
    planOnly: PLAN_ONLY.test(t),
    confidence: hits.length === 0 ? 'baixa' : 'alta',
    source: 'heuristica',
    helper: helperFor(band.model, t, files.length),
    duet: duetFor(band.model, capAuto(band.model, fitEffort(band.model, band.effort))),
  }
}

// Dueto: a partir do modelo que faria a tarefa inteira, quem planeja e quem executa.
// O plano fica com o modelo mais forte, com mais esforço; a execução, guiada pelo plano,
// desce um degrau. Tarefa simples (Haiku, ou Sonnet em low) roda direto, sem plano.
export function duetFor(id: ModelId, effort: Effort): Duet {
  if (id === 'haiku') return { plan: { model: 'haiku', effort }, exec: { model: 'haiku', effort }, single: true }
  if (id === 'sonnet') {
    if (effort === 'low') return { plan: { model: 'sonnet', effort }, exec: { model: 'sonnet', effort }, single: true }
    return { plan: { model: 'opus', effort: 'medium' }, exec: { model: 'sonnet', effort: 'medium' }, single: false }
  }
  if (id === 'opus') return { plan: { model: 'opus', effort: 'high' }, exec: { model: 'sonnet', effort: 'medium' }, single: false }
  return { plan: { model: 'fable', effort: 'medium' }, exec: { model: 'opus', effort: 'medium' }, single: false }
}

// Aderência de cada modelo a uma pontuação de dificuldade (0 a 100).
export function fitsFor(score: number): Record<ModelId, number> {
  const fits = {} as Record<ModelId, number>
  for (const m of MODELS) fits[m.id] = Math.round(100 * Math.exp(-((score - m.center) ** 2) / (2 * SPREAD ** 2)))
  return fits
}

// Pontuação equivalente a uma escolha (modelo + esforço), para as barras
// acompanharem a sugestão do Haiku em vez de ficarem com as da heurística.
const EFFORT_SHIFT: Record<Effort, number> = { low: -6, medium: -2, high: 2, xhigh: 6, max: 9 }
export function scoreFor(id: ModelId, effort: Effort): number {
  const m = MODELS.find(x => x.id === id)
  return Math.max(0, Math.min(100, (m?.center ?? 40) + EFFORT_SHIFT[effort]))
}

const IDS: ModelId[] = ['haiku', 'sonnet', 'opus', 'fable']
const EFFORTS: Effort[] = ['low', 'medium', 'high', 'xhigh', 'max']

export const AI_PROMPT = (task: string) => `Você escolhe o modelo Claude e o nível de esforço para uma tarefa de programação no Claude Code.
Modelos: haiku (mecânico: renomear, formatar, explicar, buscar), sonnet (dia a dia: features, bugs comuns, testes, revisão), opus (complexo: arquitetura, refatoração grande, bugs difíceis, segurança), fable (fronteira: escopo enorme, problemas que resistiram).
Esforços: low, medium, high, xhigh, max. Escolha o menor que resolve bem. Para opus e fable, use no máximo medium: nesses modelos o esforço médio já rende o melhor resultado.
Considere se a tarefa mexe em código, usa ferramentas externas (Jira, Slack, e-mail) em vários passos, ou é só leitura e resumo.
Avalie a tarefa inteira, não a última frase: escolha pelo passo mais difícil do pedido principal. Passos de acabamento no fim (listar arquivos, resumir o que mudou, conferir testes, "tenha cuidado com X") não reduzem a complexidade da tarefa.
Apoio: com sonnet, opus ou fable, o modelo pode delegar a um ajudante haiku as leituras, buscas, consultas e resumos de volume (muitos arquivos, logs, tickets, documentação, histórico), ficando só com o raciocínio e as edições. Use "apoio": true quando a tarefa exige bastante leitura ou consulta antes de decidir; false quando é focada (poucos arquivos já conhecidos) ou quando o modelo escolhido é haiku.
Duas fases (opcional): se a tarefa ganha com um plano antes de mexer no código, indique também quem planeja e quem executa. O plano fica com o modelo mais forte (pode usar high); a execução, guiada pelo plano, com um modelo mais barato. Tarefa simples não precisa de plano: use "plano": null.
Responda SOMENTE com JSON: {"model":"...","effort":"...","apoio":true ou false,"plano":{"model":"...","effort":"..."} ou null,"execucao":{"model":"...","effort":"..."} ou null,"reason":"uma frase curta em português"}

Tarefa:
${task.length > 10000 ? `${task.slice(0, 8000)}\n[...]\n${task.slice(-2000)}` : task}`

export function parseAi(text: string, base: Suggestion): Suggestion | null {
  const m = text.match(/\{[\s\S]*\}/)
  if (!m) return null
  try {
    const j = JSON.parse(m[0]) as { model?: string; effort?: string; apoio?: unknown; reason?: string; plano?: unknown; execucao?: unknown }
    const name = String(j.model ?? '').toLowerCase()
    const id = IDS.find(x => name === x || name.includes(x))
    const ef = EFFORTS.find(x => x === String(j.effort ?? '').toLowerCase())
    if (!id || !ef) return null
    const effort = capAuto(id, fitEffort(id, ef))
    const score = scoreFor(id, fitEffort(id, ef))
    // As duas fases da Haiku, quando vierem bem formadas; senão, a regra local.
    const phase = (v: unknown) => {
      if (!v || typeof v !== 'object') return null
      const o = v as { model?: unknown; effort?: unknown }
      const pm = IDS.find(x => String(o.model ?? '').toLowerCase().includes(x))
      const pe = EFFORTS.find(x => x === String(o.effort ?? '').toLowerCase())
      return pm && pe ? { model: pm, effort: fitEffort(pm, pe) } : null
    }
    const local = duetFor(id, effort)
    const pl = phase(j.plano)
    const ex = phase(j.execucao)
    const duet: Duet = j.plano === null ? { ...local, exec: { model: id, effort }, plan: { model: id, effort }, single: true } : pl ? { plan: pl, exec: ex ?? local.exec, single: false } : local
    return {
      ...base,
      model: id,
      effort,
      score,
      fits: fitsFor(score),
      reasons: [j.reason?.slice(0, 160) || 'Opinião do Haiku'],
      confidence: 'alta',
      source: 'haiku',
      // Sem o campo, vale a heurística para o modelo que a Haiku escolheu.
      helper: canHelp(id) && (typeof j.apoio === 'boolean' ? j.apoio : helperFor(id, base.reasons.join(' '))),
      duet,
    }
  } catch {
    return null
  }
}
