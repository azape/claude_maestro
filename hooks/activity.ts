import type { Action, Task } from '../types'
import { clip, describeTool, fmtDur } from './util'

// Atividade de um agente lida da conversa dele: ferramentas (com estado) e o último
// texto que ele escreveu. Funções puras, usadas pela barra e pelos testes.

type Use = { tool_use_id: string; tool: string; input?: Record<string, unknown>; text?: string; result?: unknown; isError?: true }
type Msg = { role: 'user' | 'assistant'; text?: string; toolUses?: readonly Use[] }

export function readActivity(msgs: readonly Msg[]): { tools: Action[]; lastText: string } {
  const tools: Action[] = []
  let lastText = ''
  for (const m of msgs) {
    if (m.role !== 'assistant') continue
    if (m.text && m.text.trim()) lastText = m.text.trim()
    for (const u of m.toolUses ?? []) {
      const answered = u.text !== undefined || u.result !== undefined
      tools.push({
        id: u.tool_use_id,
        text: describeTool({ tool: u.tool, ...(u.input ?? {}) }),
        state: !answered ? 'run' : u.isError ? 'err' : 'ok',
      })
    }
  }
  return { tools, lastText }
}

// As suas mensagens ao agente ("you-<posição>-<id>") voltam ao lugar em que foram
// enviadas: depois da ferramenta de número <posição>.
export function mergeYours(tools: Action[], current: Action[]): Action[] {
  const yours = current.filter(a => a.id.startsWith('you-'))
  const posOf = (a: Action) => Number(a.id.split('-')[1] ?? 0)
  const merged: Action[] = []
  let yi = 0
  tools.forEach((a, i) => {
    while (yi < yours.length && posOf(yours[yi]!) <= i) merged.push(yours[yi++]!)
    merged.push(a)
  })
  while (yi < yours.length) merged.push(yours[yi++]!)
  return merged
}

// A pergunta que o agente deixou para você no fim do turno: a linha que começa com
// "Pergunta para você:" (o Maestro pede esse formato), ou o último parágrafo, quando
// termina em interrogação. Sem pergunta, undefined.
export function questionIn(text: string | undefined): string | undefined {
  if (!text) return undefined
  const marked = text.match(/(?:^|\n)\s*\**\s*(?:pergunta(?:s)? para voc[eê]|question(?:s)? for you)\s*\**\s*:\s*([\s\S]+)$/i)
  if (marked) return tidyQuestion(marked[1]!) || undefined
  const paras = text.trim().split(/\n\s*\n/)
  const last = paras[paras.length - 1]?.trim() ?? ''
  return /\?\s*\**$/.test(last) ? tidyQuestion(last) : undefined
}

// Mantém as quebras de linha da pergunta (as alternativas A, B, C vêm uma por linha),
// tira espaços sobrando e linhas em branco repetidas. Até 4000 letras.
export const QUESTION_MAX = 4000
function tidyQuestion(q: string): string {
  return q
    .split('\n')
    .map(l => l.replace(/[ \t]+/g, ' ').trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, QUESTION_MAX)
}

export const STALE_MS = 2 * 60 * 1000

// Estado de um agente em andamento: o que roda agora, ou há quanto tempo nada muda.
export function pulseFor(t: Task, now: number, color: string): { text: string; color?: string } | null {
  if (t.kind !== 'agent') return null
  if (t.status === 'waiting') return { text: `Aguardando sua resposta: ${t.question ?? 'o agente fez uma pergunta'}`, color: 'warning' }
  if (t.status !== 'running' && t.status !== 'starting') return null
  const idle = Math.max(0, now - (t.lastActivityAt ?? t.startedAt))
  const running = [...t.actions].reverse().find(a => a.state === 'run' && !a.id.startsWith('you-'))
  if (running) {
    const long = idle > 2.5 * STALE_MS
    return { text: `▸ ${running.text} · em andamento há ${fmtDur(idle)}${long ? '; pode estar travado' : ''}`, color: long ? 'warning' : color }
  }
  if (idle >= STALE_MS)
    return { text: `Sem atividade há ${fmtDur(idle)}: pode estar pensando ou travado. Veja a Saída, fale com ele ou pare.`, color: 'warning' }
  return { text: `Trabalhando · última atividade há ${fmtDur(idle)}` }
}

// Quebra um texto em linhas de até `width` letras, por palavras; tira negrito e títulos de markdown.
export function wrapLines(text: string, width: number): string[] {
  const clean = text.replace(/\*\*/g, '').replace(/^#+\s*/gm, '')
  const out: string[] = []
  for (const para of clean.split('\n')) {
    let line = ''
    for (const word of para.split(/\s+/).filter(Boolean)) {
      if (line && line.length + 1 + word.length > width) {
        out.push(line)
        line = ''
      }
      line = line ? `${line} ${word}` : word.length > width ? clip(word, width) : word
    }
    out.push(line)
  }
  while (out.length && !out[out.length - 1]) out.pop()
  while (out.length && !out[0]) out.shift()
  return out
}

// Janela sobre a pergunta do agente: as linhas quebradas na largura, a primeira linha
// visível (`top`, ajustada ao limite) e quantas linhas sobram para rolar.
export function questionView(text: string, width: number, rows: number, top: number): { all: string[]; win: string[]; top: number; max: number } {
  const all = wrapLines(text, width)
  const max = Math.max(0, all.length - Math.max(1, rows))
  const t = Math.max(0, Math.min(top, max))
  return { all, win: all.slice(t, t + Math.max(1, rows)), top: t, max }
}
