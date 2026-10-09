import type { Effort, ModelId, Suggestion } from '../types'
import { EFFORT_LEVEL, MODELS } from './models'

const FONT = "-apple-system, BlinkMacSystemFont, 'SF Pro Text', 'Inter', system-ui, sans-serif"
const MUTED = '#8b8b93'
const TRACK = 'rgba(139,139,147,0.22)'

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

// Quatro cartões, um por modelo: nome, para que serve, aderência à tarefa e custo.
// Desenhado como imagem no desktop; os botões logo abaixo fazem a seleção.
export function modelCards(opts: {
  selected: ModelId
  suggestion: Suggestion | null
  width: number
}): string {
  const W = Math.max(480, Math.min(1100, opts.width))
  const H = 96
  const gap = 10
  const cw = (W - gap * 3) / 4
  const parts: string[] = []

  MODELS.forEach((m, i) => {
    const x = i * (cw + gap)
    const isSel = opts.selected === m.id
    const isSug = opts.suggestion?.model === m.id
    const fit = opts.suggestion?.fits[m.id]
    const barW = cw - 28
    parts.push(
      `<rect x="${x + 1}" y="1" width="${cw - 2}" height="${H - 2}" rx="10" fill="${m.color}" fill-opacity="${isSel ? 0.16 : 0.06}" stroke="${m.color}" stroke-opacity="${isSel ? 0.95 : 0.25}" stroke-width="${isSel ? 2 : 1}"/>`,
      `<circle cx="${x + 18}" cy="22" r="5" fill="${m.color}"/>`,
      `<text x="${x + 30}" y="27" font-family="${FONT}" font-size="14" font-weight="600" fill="${m.color}">${esc(m.name)}</text>`,
      `<text x="${x + cw - 14}" y="27" text-anchor="end" font-family="${FONT}" font-size="12" fill="${MUTED}">${'$'.repeat(m.cost)}</text>`,
      `<text x="${x + 14}" y="47" font-family="${FONT}" font-size="12" fill="${MUTED}">${esc(m.tagline)}</text>`,
      `<rect x="${x + 14}" y="62" width="${barW}" height="6" rx="3" fill="${TRACK}"/>`,
    )
    if (fit !== undefined) {
      parts.push(
        `<rect x="${x + 14}" y="62" width="${Math.max(3, (barW * fit) / 100)}" height="6" rx="3" fill="${m.color}"/>`,
        `<text x="${x + 14}" y="85" font-family="${FONT}" font-size="11" fill="${MUTED}">${fit}% de aderência</text>`,
      )
    } else {
      parts.push(`<text x="${x + 14}" y="85" font-family="${FONT}" font-size="11" fill="${MUTED}">${esc(m.bestFor.split(',')[0] ?? '')}</text>`)
    }
    if (isSug) {
      const tw = 66
      parts.push(
        `<rect x="${x + cw - tw - 12}" y="74" width="${tw}" height="15" rx="7.5" fill="${m.color}"/>`,
        `<text x="${x + cw - 12 - tw / 2}" y="85" text-anchor="middle" font-family="${FONT}" font-size="10" font-weight="600" fill="#ffffff">SUGERIDO</text>`,
      )
    }
  })

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">${parts.join('')}</svg>`
}

// Medidor de esforço: cinco degraus, cheios até o nível escolhido.
export function effortMeter(effort: Effort, color: string): string {
  const n = EFFORT_LEVEL[effort]
  const bars = [0, 1, 2, 3, 4]
    .map(i => {
      const h = 6 + i * 3
      return `<rect x="${i * 7}" y="${18 - h}" width="5" height="${h}" rx="1.5" fill="${i < n ? color : TRACK}"/>`
    })
    .join('')
  return `<svg xmlns="http://www.w3.org/2000/svg" width="34" height="18" viewBox="0 0 34 18">${bars}</svg>`
}

// Selo colorido do modelo para as linhas de agentes.
export function modelPill(name: string, color: string): string {
  const w = 10 + name.length * 7
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="18" viewBox="0 0 ${w} 18"><rect width="${w}" height="18" rx="9" fill="${color}" fill-opacity="0.18"/><text x="${w / 2}" y="13" text-anchor="middle" font-family="${FONT}" font-size="11" font-weight="600" fill="${color}">${esc(name)}</text></svg>`
}

// Selo duplo: o modelo principal e, colado à direita, o ajudante (Apoio Haiku).
export function modelPillDuo(name: string, color: string, extra: string, extraColor: string): string {
  const w1 = 10 + name.length * 7
  const w2 = 8 + extra.length * 7
  const w = w1 + w2
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="18" viewBox="0 0 ${w} 18"><rect width="${w}" height="18" rx="9" fill="${extraColor}" fill-opacity="0.18"/><rect width="${w1}" height="18" rx="9" fill="${color}" fill-opacity="0.28"/><text x="${w1 / 2}" y="13" text-anchor="middle" font-family="${FONT}" font-size="11" font-weight="600" fill="${color}">${esc(name)}</text><text x="${w1 + w2 / 2 - 2}" y="13" text-anchor="middle" font-family="${FONT}" font-size="11" font-weight="600" fill="${extraColor}">${esc(extra)}</text></svg>`
}
