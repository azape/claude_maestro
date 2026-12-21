import type { Mode, Task } from '../types'

export const uid = () => Math.random().toString(36).slice(2, 10)

export function titleOf(prompt: string): string {
  const first = prompt.trim().split('\n')[0] ?? ''
  return first.length > 90 ? first.slice(0, 89) + '…' : first
}

export function clip(s: string, n: number): string {
  const one = s.replace(/\s+/g, ' ').trim()
  return one.length > n ? one.slice(0, Math.max(1, n - 1)) + '…' : one
}

export function fmtDur(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000))
  const m = Math.floor(s / 60)
  const h = Math.floor(m / 60)
  const pad = (x: number) => String(x).padStart(2, '0')
  return h > 0 ? `${h}h${pad(m % 60)}` : m > 0 ? `${m}m${pad(s % 60)}s` : `${s}s`
}

export function fmtTok(n?: number): string {
  if (n === undefined) return '0'
  return n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n)
}

export const isLive = (t: Task) => t.status === 'running' || t.status === 'starting'

// Quem envia: a pessoa no terminal, no app desktop (SDK) ou pelo Remote Control (bridge).
// Mensagens da pessoa: do campo (composer), do app ou SDK (sdk), do celular (bridge) e,
// desde as versões recentes do Claude Code, as que chegam por um canal que o motor não
// consegue atestar (unclassified), quando não são avisos internos (isMeta).
export const isPerson = (kind?: string, isMeta?: boolean) =>
  kind === undefined || kind === 'composer' || kind === 'sdk' || kind === 'bridge' || (kind === 'unclassified' && !isMeta)

// Respostas curtas ("sim", "pode aplicar") seguem na conversa; só tarefas passam pelo Maestro.
export const isTaskText = (t: string) => t.length >= 25 || t.split(/\s+/).length >= 5

// O app anexa blocos como <system-reminder>…</system-reminder> no começo ou no fim da
// mensagem (lembretes do sistema, memória) ao abrir ou retomar uma sessão. Para decidir
// e mostrar, o Maestro olha só a parte que a pessoa escreveu. Um texto que vira vazio
// era só um aviso (um agente que terminou, por exemplo).
const EDGE_BLOCK_START = /^\s*<([a-zA-Z][\w-]*)(?:\s[^>]*)?>[\s\S]*?<\/\1>\s*/
const EDGE_BLOCK_END = /\s*<([a-zA-Z][\w-]*)(?:\s[^>]*)?>[\s\S]*?<\/\1>\s*$/
export function humanPart(text: string): string {
  let t = text
  for (let i = 0; i < 12; i++) {
    const next = t.replace(EDGE_BLOCK_START, '').replace(EDGE_BLOCK_END, '')
    if (next === t) break
    t = next
  }
  return t.trim()
}
export const hasNoticeBlocks = (text: string) => humanPart(text) !== text.trim()

// Modo voz: a mensagem chegou falada, não digitada. Nesse caso o Maestro não segura,
// não troca modelo e não manda para agente: a conversa por voz precisa fluir, e um
// agente em paralelo faz a voz ler o mesmo resultado duas vezes (por extenso e no resumo).
// Sinais, em ordem: áudio anexado, um bloco de voz/ditado na borda da mensagem, um
// contexto do app que fala em voz, ou o campo preenchido por ditado sem tecla digitada.
const VOICE_WORD = /voice|voz|dictat|ditad|speech|spoken|transcri/i
export type VoiceInput = {
  text: string
  attachments?: readonly { type: string; mediaType?: string }[]
  context?: readonly string[]
  dictated?: boolean
}
export function voiceSignal(e: VoiceInput): string | null {
  if (e.attachments?.some(a => a.type === 'audio' || /^audio\//.test(a.mediaType ?? ''))) return 'áudio anexado'
  const tags = edgeTags(e.text)
  const tag = tags.find(t => VOICE_WORD.test(t))
  if (tag) return `bloco <${tag}>`
  if (e.context?.some(c => VOICE_WORD.test(c.slice(0, 400)))) return 'contexto de voz'
  if (e.dictated) return 'ditado no campo'
  return null
}
// Nomes dos blocos <tag>…</tag> que o app pôs no começo ou no fim da mensagem.
export function edgeTags(text: string): string[] {
  const out: string[] = []
  let t = text
  for (let i = 0; i < 12; i++) {
    const a = t.match(EDGE_BLOCK_START)
    const b = t.match(EDGE_BLOCK_END)
    if (a?.[1]) out.push(a[1])
    if (b?.[1] && b.index !== 0) out.push(b[1])
    const next = t.replace(EDGE_BLOCK_START, '').replace(EDGE_BLOCK_END, '')
    if (next === t) break
    t = next
  }
  return out
}

// Worktree só existe para agente paralelo: ligado, a tarefa vai em paralelo em qualquer modo.
export function resolveRoute(mode: Mode, mainBusy: boolean, worktree = false): 'main' | 'agent' {
  if (worktree || mode === 'agent') return 'agent'
  if (mode === 'here') return 'main'
  return mainBusy ? 'agent' : 'main'
}

// Comandos costumam vir como "cd /caminho/longo && git log": mostra só a parte que importa.
function shortCommand(cmd: string): string {
  const parts = cmd.split(/\s*(?:&&|;|\|\|)\s*/).map(p => p.trim()).filter(Boolean)
  const real = parts.filter(p => !/^(cd|mkdir|export|set)\b/.test(p))
  return (real[0] ?? parts[0] ?? cmd).replace(/\s+/g, ' ')
}

function words(name: string): string {
  return name
    .replace(/_/g, ' ')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .toLowerCase()
}

export function describeTool(e: Record<string, unknown>): string {
  const tool = String(e.tool)
  const s = (k: string) => (typeof e[k] === 'string' ? (e[k] as string) : '')
  const short = (p: string) => p.split('/').slice(-2).join('/')
  switch (tool) {
    case 'Read':
      return `Lendo ${short(s('file_path'))}`
    case 'Write':
      return `Criando ${short(s('file_path'))}`
    case 'Edit':
    case 'NotebookEdit':
      return `Editando ${short(s('file_path') || s('notebook_path'))}`
    case 'Bash':
      return `Terminal: ${shortCommand(s('command'))}`
    case 'Grep':
      return `Buscando "${s('pattern')}"`
    case 'Glob':
      return `Listando ${s('pattern')}`
    case 'WebFetch':
      return `Abrindo ${s('url')}`
    case 'WebSearch':
      return `Pesquisando ${s('query')}`
    case 'Agent':
      return `Subagente: ${s('description')}`
    case 'TodoWrite':
    case 'TaskCreate':
    case 'TaskUpdate':
      return 'Atualizando o plano'
    default: {
      if (!tool.startsWith('mcp__')) return tool
      const [, server = '', name = ''] = tool.split('__')
      return `${server.replace(/_/g, ' ')}: ${words(name)}`
    }
  }
}
