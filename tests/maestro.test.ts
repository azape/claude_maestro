import { expect, mock, test } from 'claude-code/testing'
import type { TestBody } from 'claude-code/testing'

import { CALIBRATION } from '../hooks/calibration'
import { duetFor, parseAi, recommend } from '../hooks/recommend'
import { mergeYours, pulseFor, questionIn, questionView, readActivity, wrapLines } from '../hooks/activity'
import { edgeTags, humanPart, voiceSignal } from '../hooks/util'
import { execAgentPrompt } from '../hooks/duet'

const BAND = (maxRows = 30) => ({
  component: 'AbovePrompt' as const,
  props: {
    hasSurvey: false,
    isCollapsed: false,
    isWorking: false,
    maxRows,
    bodyColumns: 120,
    scroll: { offset: 0, bodyRows: maxRows - 1 },
    view: {},
  },
  viewport: { columns: 125, rows: 60 },
})

const SDK = { kind: 'sdk' as const }
const JIRA = 'Verifique se existe algum retorno do Diego em algum ticket dele no Jira, nos GACs atrelados ao VOEP-7 ou novo'
const REFACTOR = 'refatorar a arquitetura do módulo de pagamentos, tem uma race condition intermitente'
const USAGE = { input_tokens: 0, output_tokens: 0, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 }

// Tudo o que o motor responderia abaixo do mod, para a sessão poder iniciar.
function engine(on: Parameters<TestBody>[1]) {
  mock.store(on)
  on('session.start', ($, e) => ({ cwd: e.cwd }))
  on('command.register', ($, e) => ({ value: { command: e.name } }))
  on('agent.register', ($, e) => ({ value: { agent: e.name } }))
  on('prompt.read', () => ({ value: { text: '', cursor: 0 } }))
  on('agent.list', () => ({ value: [] }))
  on('settings.read', ($, e, next) => {
    return next(e)
  })
}

const ORDER = ['haiku', 'sonnet', 'opus', 'fable']
type Ui = { find: (q: { key?: string; type?: string }) => Promise<{ props: Record<string, unknown> } | undefined> }

// No desktop os cartões são um Client: clique em qualquer ponto do cartão.
// Com 120 colunas, cada cartão tem 28 células e 2 de espaço (passo de 30).
async function pickCard(ui: Ui & Record<string, unknown>, id: string, x = 5) {
  const client = await ui.find({ type: 'Client' })
  if (!client) {
    await (ui as unknown as { press: (t: { key: string }) => Promise<unknown> }).press({ key: `m-${id}` })
    return
  }
  const u = ui as unknown as {
    resize: (t: { columns: number; rows: number; in?: string }) => Promise<void>
    pointer: (t: { type: 'down' | 'move' | 'up'; x: number; y: number; button?: 'left'; in?: string }) => Promise<void>
  }
  await u.resize({ columns: 118, rows: 2, in: 'cards' })
  await u.pointer({ type: 'down', x: ORDER.indexOf(id) * 30 + x, y: 0, button: 'left', in: 'cards' })
  await u.pointer({ type: 'up', x: ORDER.indexOf(id) * 30 + x, y: 0, button: 'left', in: 'cards' })
}

async function selected(ui: Ui): Promise<string | undefined> {
  const client = await ui.find({ type: 'Client' })
  if (client) {
    const cards = (client.props.props as { cards: { id: string; isSel: boolean }[] }).cards
    return cards.find(c => c.isSel)?.id
  }
  for (const id of ORDER) if ((await ui.find({ key: `m-${id}` }))?.props.variant === 'primary') return id
  return undefined
}

const startSession = ($: Parameters<TestBody>[0]) =>
  $.session.start({ cwd: '/tmp', surface: 'desktop', isInteractive: true })

test('heurística: consulta, mecânico, dia a dia e difícil caem nas faixas certas', async () => {
  expect(recommend('corrigir typo no README')?.model).toBe('haiku')
  expect(recommend('implementar endpoint POST /users com validação dos campos')?.model).toBe('sonnet')
  const jira = recommend(JIRA)
  expect(jira?.model).toBe('sonnet')
  expect(jira?.effort).toBe('low')
  const hard = recommend(
    'refatorar a arquitetura do módulo de autenticação, tem uma race condition intermitente que ninguém sabe a causa raiz',
  )
  expect(['opus', 'fable']).toContain(hard?.model)
  expect(recommend('só analise e planeje a migração, sem alterar nada')?.planOnly).toBe(true)
  expect(recommend('faça alguma coisa pra mim agora')?.confidence).toBe('baixa')
  expect(recommend('oi')).toBe(null)
})

test('a barra aparece sozinha, sem /maestro, e cabe em pouco espaço', async ($, on) => {
  engine(on)
  for (const surface of ['terminal', 'desktop'] as const) {
    for (const rows of [30, 12, 6]) {
      const ui = await $.ui.mount({ plugin: 'azape-maestro', surface, ...BAND(rows) })
      expect((await ui.find({ key: 'mode-auto' }))?.props.variant).toBe('primary')
      expect((await ui.find({ key: 'mode-auto' }))?.props.label).toBe('Automático')
      expect((await ui.find({ key: 'mode-here' }))?.props.label).toBe('Esta conversa')
      expect((await ui.find({ key: 'mode-agent' }))?.props.label).toBe('Agente paralelo')
      expect(await ui.find({ type: 'Text', text: 'Livre: aqui. Ocupada: em paralelo.' })).toBeDefined()
      expect(await selected(ui as unknown as Ui)).toBe('sonnet')
      expect(await ui.find({ key: 'collapse' })).toBeDefined()
      await ui.unmount()
    }
  }
})

test('ao enviar uma tarefa: segura, sugere, o Haiku refina e envia sozinho após a contagem', async ($, on) => {
  engine(on)
  const clock = mock.clock(on)
  const submitted: string[] = []
  on('prompt.submit', ($, e) => {
    submitted.push(e.text)
    return { text: e.text }
  })
  on('model.complete', () => ({
    value: {
      isAnswered: true as const,
      text: '{"model":"haiku","effort":"medium","reason":"Consulta de leitura no Jira"}',
      usage: USAGE,
    },
  }))
  const steps: string[] = []
  on('turn.start', ($, e) => ({ turnId: e.turnId }))
  on('turn.step', async function* ($, e) {
    steps.push(`${e.model}/${String(e.effort)}`)
    return { turnId: e.turnId, index: e.index, answer: 'ok', toolUses: [], stopReason: 'end_turn', usage: null }
  })

  await startSession($)
  const ui = await $.ui.mount({ plugin: 'azape-maestro', surface: 'desktop', ...BAND() })

  const r = await $.prompt.submit({ text: JIRA, origin: SDK, wait: false })
  expect(r.drop).toMatch(/Maestro/)
  expect(submitted).toEqual([])
  expect(await ui.find({ key: 'send-now' })).toBeDefined()

  await clock.settle()
  expect(await ui.find({ type: 'Text', text: /envia em 15s/ })).toBeDefined()
  expect(await selected(ui as unknown as Ui)).toBe('haiku')
  expect((await ui.find({ key: 'e-medium' }))?.props.variant).toBe('primary')

  await clock.advance(10000)
  expect(submitted).toEqual([])
  expect(await ui.find({ type: 'Text', text: /envia em 5s/ })).toBeDefined()
  await clock.advance(6000)
  expect(submitted).toEqual([JIRA])
  expect(await ui.find({ key: 'send-now' })).toBeUndefined()

  const started = await $.turn.start({ text: JIRA, turnId: 'a1' })
  for await (const _ of $.turn.step({ turnId: started.turnId, index: 0, model: 'claude-opus-5-6', effort: 'high', messageCount: 1 })) {
    // consome o stream
  }
  expect(steps[0]).toBe('haiku/medium')
  await ui.unmount()
})

test('trocar o modelo durante a espera pausa o envio até o clique', async ($, on) => {
  engine(on)
  const clock = mock.clock(on)
  const submitted: string[] = []
  on('prompt.submit', ($, e) => {
    submitted.push(e.text)
    return { text: e.text }
  })
  on('model.complete', () => ({ value: { isAnswered: false as const, reason: 'aborted' as const, usage: USAGE } }))
  await startSession($)
  const ui = await $.ui.mount({ plugin: 'azape-maestro', surface: 'desktop', ...BAND() })

  await $.prompt.submit({ text: REFACTOR, origin: SDK, wait: false })
  await clock.settle()
  await pickCard(ui as never, 'fable')
  await clock.advance(20000)
  expect(submitted).toEqual([])
  expect((await ui.find({ key: 'send-now' }))?.props.label).toBe('Enviar')

  await ui.press({ key: 'send-now' })
  expect(submitted).toEqual([REFACTOR])
  await ui.unmount()
})

test('conversa ocupada: a próxima tarefa vira agente paralelo e as duas aparecem na lista', async ($, on) => {
  engine(on)
  const clock = mock.clock(on)
  const types: string[] = []
  on('prompt.submit', ($, e) => ({ text: e.text }))
  on('model.complete', () => ({ value: { isAnswered: false as const, reason: 'aborted' as const, usage: USAGE } }))
  on('turn.start', ($, e) => ({ turnId: e.turnId }))
  on('turn.step', async function* ($, e) {
    return { turnId: e.turnId, index: e.index, answer: '', toolUses: [], stopReason: 'end_turn', usage: null }
  })
  on('agent.spawn', ($, e) => {
    types.push(String((e as unknown as Record<string, unknown>).subagent_type))
    return { model: 'claude-opus-5-6', agentId: 'ag1' }
  })
  await startSession($)
  const ui = await $.ui.mount({ plugin: 'azape-maestro', surface: 'desktop', ...BAND() })

  // a conversa principal começa uma tarefa e segue ocupada
  const started = await $.turn.start({ text: JIRA, turnId: 'm1' })
  for await (const _ of $.turn.step({ turnId: started.turnId, index: 0, model: 'claude-opus-5-6', effort: 'high', messageCount: 1 })) {
    // consome o stream
  }
  const label = async (re: RegExp) => (await ui.findAll({ type: 'Button' })).some(b => re.test(String(b.props.label)))
  expect(await label(/^Conversa · Verifique se existe/)).toBe(true)
  expect(await ui.find({ type: 'Text', text: /Conversa ocupada/ })).toBeDefined()

  await $.prompt.submit({ text: REFACTOR, origin: SDK, wait: false })
  await clock.settle()
  expect(await ui.find({ type: 'Text', text: /agente paralelo \(conversa ocupada\)/ })).toBeDefined()
  await ui.press({ key: 'send-now' })

  expect(types.length).toBe(1)
  expect(types[0]).toMatch(/^azape-maestro:(opus|fable)-/)
  // A barra mostra só a mais recente; a anterior fica na lista completa.
  expect(await label(/^refatorar a arquitetura/)).toBe(true)
  expect(await label(/^Conversa · Verifique/)).toBe(false)
  expect((await ui.find({ key: 'all-tasks' }))?.props.label).toBe('Ver todas as tarefas (2) ›')

  await ui.press({ key: 'all-tasks' })
  expect(await ui.find({ type: 'Text', text: /^Tarefas \(2\)$/ })).toBeDefined()
  expect(await label(/^refatorar a arquitetura/)).toBe(true)
  expect(await label(/^Conversa · Verifique/)).toBe(true)

  // Detalhes ao clicar no título; Voltar retorna à lista e, de novo, à barra
  const row = (await ui.findAll({ type: 'Button' })).find(b => /^refatorar/.test(String(b.props.label)))
  await ui.press({ key: String(row?.key) })
  expect(await ui.find({ key: 'stop' })).toBeDefined()
  await ui.press({ key: 'back' })
  expect(await ui.find({ type: 'Text', text: /^Tarefas \(2\)$/ })).toBeDefined()
  await ui.press({ key: 'back' })
  expect(await ui.find({ key: 'all-tasks' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /^Tarefas \(2\)$/ })).toBeUndefined()
  await ui.unmount()
})

test('escolha manual não pede confirmação e respostas curtas seguem na conversa', async ($, on) => {
  engine(on)
  mock.clock(on)
  on('turn.complete', ($, e) => ({ text: e.answer }))
  const seen: string[] = []
  on('prompt.submit', ($, e) => {
    seen.push(e.text)
    return { text: e.text }
  })
  on('turn.start', ($, e) => ({ turnId: e.turnId }))
  const steps: string[] = []
  on('turn.step', async function* ($, e) {
    steps.push(`${e.model}/${String(e.effort)}`)
    return { turnId: e.turnId, index: e.index, answer: '', toolUses: [], stopReason: 'end_turn', usage: null }
  })
  await startSession($)
  const ui = await $.ui.mount({ plugin: 'azape-maestro', surface: 'desktop', ...BAND() })

  // curta: passa direto, no modelo da sessão
  const short = await $.prompt.submit({ text: 'sim, pode aplicar', origin: SDK, wait: false })
  expect(short.drop).toBeUndefined()
  const t0 = await $.turn.start({ text: 'sim, pode aplicar', turnId: 's1' })
  for await (const _ of $.turn.step({ turnId: t0.turnId, index: 0, model: 'claude-opus-5-6', effort: 'high', messageCount: 1 })) {
    // consome o stream
  }
  expect(steps[0]).toBe('claude-opus-5-6/high')
  await $.turn.complete({ turnId: 's1', answer: 'ok', durationMs: 1, isAborted: false, reason: 'answer' })

  // manual: já escolhido, sem contenção
  await pickCard(ui as never, 'haiku')
  await ui.press({ key: 'e-low' })
  const r = await $.prompt.submit({ text: REFACTOR, origin: SDK, wait: false })
  expect(r.drop).toBeUndefined()
  expect(seen).toContain(REFACTOR)
  const t1 = await $.turn.start({ text: REFACTOR, turnId: 's2' })
  for await (const _ of $.turn.step({ turnId: t1.turnId, index: 0, model: 'claude-opus-5-6', effort: 'high', messageCount: 1 })) {
    // consome o stream
  }
  expect(steps[1]).toBe('haiku/low')
  await ui.unmount()
})

test('todos os modelos oferecem os cinco níveis e o Ultracode, que vale junto com qualquer nível', async ($, on) => {
  engine(on)
  mock.clock(on)
  await startSession($)
  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ plugin: 'azape-maestro', surface, ...BAND() })
    for (const m of ['haiku', 'sonnet', 'opus', 'fable']) {
      await pickCard(ui as never, m)
      expect(await selected(ui as unknown as Ui)).toBe(m)
      for (const ef of ['low', 'medium', 'high', 'xhigh', 'max', 'ultracode']) expect(await ui.find({ key: `e-${ef}` })).toBeDefined()
    }
    await ui.press({ key: 'e-ultracode' })
    expect((await ui.find({ key: 'e-ultracode' }))?.props.label).toBe('Ultracode ✓')
    // o nível escolhido continua marcado, e trocar de nível mantém o Ultracode
    expect((await ui.find({ key: 'e-medium' }))?.props.variant).toBe('primary')
    await ui.press({ key: 'e-high' })
    expect((await ui.find({ key: 'e-ultracode' }))?.props.variant).toBe('primary')
    expect((await ui.find({ key: 'e-high' }))?.props.variant).toBe('primary')
    await ui.press({ key: 'e-ultracode' })
    expect((await ui.find({ key: 'e-ultracode' }))?.props.variant).toBeUndefined()
    await ui.unmount()
  }
})

test('Ultracode por tarefa: liga só ao rodar, a próxima tarefa desliga, e as linhas do /effort somem', async ($, on) => {
  engine(on)
  const clock = mock.clock(on)
  const commands: string[] = []
  on('command.run', ($, e) => {
    commands.push(`/${e.command} ${e.args}`.trim())
    return { text: e.args === 'ultracode' ? 'Ultracode on. Effort stays medium.' : 'Ultracode off. Effort stays medium.' }
  })
  on('prompt.submit', ($, e) => ({ text: e.text }))
  on('model.complete', () => ({ value: { isAnswered: false as const, reason: 'aborted' as const, usage: USAGE } }))
  on('turn.start', ($, e) => ({ turnId: e.turnId }))
  on('turn.complete', ($, e) => ({ text: e.answer }))
  const steps: string[] = []
  on('turn.step', async function* ($, e) {
    steps.push(`${e.model}/${String(e.effort)}`)
    return { turnId: e.turnId, index: e.index, answer: '', toolUses: [], stopReason: 'end_turn', usage: null }
  })
  await startSession($)
  const ui = await $.ui.mount({ plugin: 'azape-maestro', surface: 'desktop', ...BAND() })

  const run = async (text: string, turnId: string) => {
    await $.prompt.submit({ text, origin: SDK, wait: false })
    await clock.settle()
    return text
  }

  // 1ª tarefa com Ultracode: nada roda antes de enviar
  await run(REFACTOR, 'u1')
  await pickCard(ui as never, 'opus')
  await ui.press({ key: 'e-high' })
  await ui.press({ key: 'e-ultracode' })
  expect(commands).toEqual([])
  await ui.press({ key: 'send-now' })
  expect(commands).toEqual(['/effort ultracode'])
  const t1 = await $.turn.start({ text: REFACTOR, turnId: 'u1' })
  for await (const _ of $.turn.step({ turnId: t1.turnId, index: 0, model: 'claude-sonnet-5-6', effort: 'medium', messageCount: 1 })) {
    // consome o stream
  }
  // o Ultracode não troca o esforço: roda no nível escolhido, com os fluxos de trabalho ligados
  expect(steps[0]).toBe('opus/high')
  await $.turn.complete({ turnId: t1.turnId, answer: 'ok', durationMs: 1, isAborted: false, reason: 'answer' })

  // as linhas do /effort que o Maestro disparou ficam fora da conversa
  const user = await $.ui.mount({
    plugin: 'azape-maestro',
    surface: 'desktop',
    component: 'UserMessage',
    props: { text: '/effort ultracode', origin: { kind: 'plugin', name: 'azape-maestro' }, isExpanded: false },
  })
  expect(await user.find({ type: 'Text' })).toBeUndefined()
  await user.unmount()
  const out = await $.ui.mount({
    plugin: 'azape-maestro',
    surface: 'desktop',
    component: 'CommandOutput',
    props: { command: 'effort', args: 'ultracode', text: 'Ultracode on. Effort stays medium.', isErrored: false },
  })
  expect(await out.find({ type: 'Text' })).toBeUndefined()
  await out.unmount()

  // 2ª tarefa sem Ultracode: desliga antes de rodar
  await run(JIRA, 'u2')
  await ui.press({ key: 'e-high' })
  await ui.press({ key: 'send-now' })
  expect(commands).toEqual(['/effort ultracode', '/effort ultracode off'])
  await ui.unmount()
})

test('Ultracode indisponível: a tarefa segue no esforço escolhido, sem travar', async ($, on) => {
  engine(on)
  const clock = mock.clock(on)
  on('command.run', () => ({ text: 'Ultracode needs dynamic workflows enabled (see /config).' }))
  const submitted: string[] = []
  on('prompt.submit', ($, e) => {
    submitted.push(e.text)
    return { text: e.text }
  })
  on('model.complete', () => ({ value: { isAnswered: false as const, reason: 'aborted' as const, usage: USAGE } }))
  on('turn.start', ($, e) => ({ turnId: e.turnId }))
  const steps: string[] = []
  on('turn.step', async function* ($, e) {
    steps.push(`${e.model}/${String(e.effort)}`)
    return { turnId: e.turnId, index: e.index, answer: '', toolUses: [], stopReason: 'end_turn', usage: null }
  })
  await startSession($)
  const ui = await $.ui.mount({ plugin: 'azape-maestro', surface: 'desktop', ...BAND() })
  await $.prompt.submit({ text: REFACTOR, origin: SDK, wait: false })
  await clock.settle()
  await ui.press({ key: 'e-ultracode' })
  await ui.press({ key: 'send-now' })
  expect(submitted).toEqual([REFACTOR])
  const t = await $.turn.start({ text: REFACTOR, turnId: 'x1' })
  for await (const _ of $.turn.step({ turnId: t.turnId, index: 0, model: 'claude-sonnet-5-6', effort: 'medium', messageCount: 1 })) {
    // consome o stream
  }
  expect(steps[0]).toMatch(/\/medium$/)
  await ui.unmount()
})

test('desktop: o cartão inteiro é clicável, inclusive longe do nome', async ($, on) => {
  engine(on)
  mock.clock(on)
  await startSession($)
  const ui = await $.ui.mount({ plugin: 'azape-maestro', surface: 'desktop', ...BAND() })
  expect(await ui.find({ type: 'Client', key: 'cards' })).toBeDefined()
  // clique no canto direito do cartão do Opus (perto do preço), não no nome
  await pickCard(ui as never, 'opus', 26)
  expect(await selected(ui as unknown as Ui)).toBe('opus')
  // clique no espaço entre cartões não muda nada
  const u = ui as unknown as { pointer: (t: { type: 'down'; x: number; y: number; button: 'left'; in: string }) => Promise<void> }
  await u.pointer({ type: 'down', x: 29, y: 0, button: 'left', in: 'cards' })
  expect(await selected(ui as unknown as Ui)).toBe('opus')
  await ui.unmount()
})

test('modo sem tela (claude -p, scripts): nunca segura o envio', async ($, on) => {
  engine(on)
  on('session.surfaces', () => ({ value: [] }))
  const seen: string[] = []
  on('prompt.submit', ($, e) => {
    seen.push(e.text)
    return { text: e.text }
  })
  // claude -p: sem superfície e sem pessoa no prompt
  await $.session.start({ cwd: '/tmp', surface: null, isInteractive: false })
  const r = await $.prompt.submit({ text: REFACTOR, origin: SDK, wait: false })
  expect(r.drop).toBeUndefined()
  expect(seen).toEqual([REFACTOR])
})

test('primeira mensagem de uma sessão nova: segura mesmo antes de a tela aparecer, e o reenvio do app é descartado', async ($, on) => {
  engine(on)
  const clock = mock.clock(on)
  on('session.surfaces', () => ({ value: [] }))
  const seen: string[] = []
  on('prompt.submit', ($, e) => {
    seen.push(e.text)
    return { text: e.text }
  })
  on('model.complete', () => ({ value: { isAnswered: false as const, reason: 'aborted' as const, usage: USAGE } }))
  // sessão interativa cuja tela ainda não conectou: nada desenhado, nenhuma superfície listada
  await $.session.start({ cwd: '/tmp', surface: 'desktop', isInteractive: true })
  const r1 = await $.prompt.submit({ text: REFACTOR, origin: SDK, wait: false })
  expect(r1.drop).toMatch(/Maestro/)
  expect(seen).toEqual([])
  // o app reenvia a mesma mensagem enquanto ela está na barra: descartada, sem segunda análise
  const r2 = await $.prompt.submit({ text: REFACTOR, origin: SDK, wait: false })
  expect(r2.drop).toMatch(/já está na barra/)
  // sem barra na tela, a contagem não corre: 40 s depois a mensagem continua segurada
  await clock.settle()
  await clock.advance(40000)
  expect(seen).toEqual([])
  // a barra aparece (o mod terminou de carregar): só agora a contagem de 15 s começa
  const ui = await $.ui.mount({ plugin: 'azape-maestro', surface: 'desktop', ...BAND() })
  await clock.advance(100)
  expect(await ui.find({ type: 'Text', text: /envia em 15s/ })).toBeDefined()
  await clock.advance(10000)
  expect(seen).toEqual([])
  expect(await ui.find({ type: 'Text', text: /envia em 5s/ })).toBeDefined()
  // dá para trocar o modelo nesse tempo: a troca pausa a contagem
  await pickCard(ui as never, 'fable')
  await clock.advance(30000)
  expect(seen).toEqual([])
  expect(await ui.find({ type: 'Text', text: /aguardando você/ })).toBeDefined()
  await ui.press({ key: 'send-now' })
  expect(seen).toEqual([REFACTOR])
  await ui.unmount()
  // um reenvio logo depois também é descartado
  const r3 = await $.prompt.submit({ text: REFACTOR, origin: { kind: 'unclassified' }, wait: false } as never)
  expect(r3.drop).toMatch(/acabou de ser enviada/)
  expect(seen).toEqual([REFACTOR])
  // uma mensagem diferente segue o fluxo normal
  const r4 = await $.prompt.submit({ text: JIRA, origin: SDK, wait: false })
  expect(r4.drop).toMatch(/escolhendo o modelo/)
  const st = await $.command.run({ command: 'maestro', args: 'status' } as never)
  expect(st.text).toMatch(/tela conhecida \(o Maestro pode segurar envios\): sim/)
  expect(st.text).toMatch(/repetida: já está na barra/)
  expect(st.text).toMatch(/repetida: enviada há pouco/)
})

test('as barras de aderência acompanham a escolha do Haiku, inclusive Opus e Fable', async () => {
  const base = recommend('Escreva testes unitários para o serviço de notificações')!
  expect(base.model).toBe('sonnet')
  for (const [raw, id] of [
    ['{"model":"opus","effort":"high","reason":"x"}', 'opus'],
    ['{"model":"Fable","effort":"xhigh","reason":"x"}', 'fable'],
    ['{"model":"claude-opus-5-6","effort":"max","reason":"x"}', 'opus'],
  ] as const) {
    const s = parseAi(raw, base)!
    expect(s.model).toBe(id)
    const top = Object.entries(s.fits).sort((a, b) => b[1] - a[1])[0]![0]
    expect(top).toBe(id)
  }
})

test('calibração: a heurística acerta a faixa nas tarefas de referência', async () => {
  for (const [expected, task] of CALIBRATION) {
    const got = recommend(task)!.model
    if (task.startsWith('Reescreva o backend')) expect(['opus', 'fable']).toContain(got)
    else expect(`${got} <- ${task}`).toBe(`${expected} <- ${task}`)
  }
})

test('/maestro calibrar mostra a tabela com heurística e Haiku', async ($, on) => {
  engine(on)
  on('model.complete', ($, e) => {
    const hard = /monorepo inteiro|backend de pagamentos inteiro/.test(e.prompt)
    const mid = /JWT|RabbitMQ|IDOR|Jenkins/.test(e.prompt)
    const model = hard ? 'fable' : mid ? 'opus' : 'sonnet'
    const apoio = /RabbitMQ|IDOR|Jenkins|monorepo|backend de pagamentos|Jira|logs/.test(e.prompt.split("Tarefa:").pop() ?? "")
    return {
      value: { isAnswered: true as const, text: `{"model":"${model}","effort":"high","apoio":${apoio},"reason":"x"}`, usage: USAGE },
    }
  })
  await startSession($)
  const r = await $.command.run({ command: 'maestro', args: 'calibrar' } as never)
  expect(r.text).toMatch(/Calibração das sugestões/)
  expect(r.text).toMatch(/\| opus \+ apoio \| ✓ opus · medium \+ apoio \| ✓ opus · medium \+ apoio \|/)
  expect(r.text).toMatch(/\| opus \| ✓ opus · medium \| ✓ opus · medium \|/)
  expect(r.text).toMatch(/\| fable \+ apoio \| .* \| ✓ fable · medium \+ apoio \|/)
  expect(r.text).toMatch(/Modelo: heurística acertou 16 de 17; Haiku acertou 14 de 17/)
  expect(r.text).toMatch(/Apoio Haiku: heurística acertou 17 de 17; Haiku acertou 17 de 17/)
})

test('sugestões automáticas: Opus e Fable ficam em medium; manual continua livre', async ($, on) => {
  for (const [, task] of CALIBRATION) {
    const sug = recommend(task)!
    if (sug.model === 'opus' || sug.model === 'fable') expect(`${sug.model}/${sug.effort}`).toBe(`${sug.model}/medium`)
  }
  const base = recommend(REFACTOR)!
  for (const raw of ['{"model":"opus","effort":"xhigh"}', '{"model":"fable","effort":"max"}', '{"model":"opus","effort":"low"}']) {
    const s = parseAi(raw, base)!
    expect(['low', 'medium']).toContain(s.effort)
  }
  // Haiku e Sonnet podem subir normalmente
  expect(parseAi('{"model":"sonnet","effort":"high"}', base)!.effort).toBe('high')

  // escolha manual acima de medium continua valendo
  engine(on)
  mock.clock(on)
  await startSession($)
  const ui = await $.ui.mount({ plugin: 'azape-maestro', surface: 'desktop', ...BAND() })
  await pickCard(ui as never, 'opus')
  await ui.press({ key: 'e-max' })
  expect((await ui.find({ key: 'e-max' }))?.props.variant).toBe('primary')
  await ui.unmount()
})

test('Fable escolhido à mão vale para a próxima mensagem, mesmo curta, e sobrevive à fila e aos avisos de agentes', async ($, on) => {
  engine(on)
  mock.clock(on)
  on('prompt.submit', ($, e) => ({ text: e.text }))
  on('turn.start', ($, e) => ({ turnId: e.turnId }))
  on('turn.complete', ($, e) => ({ text: e.answer }))
  const steps: string[] = []
  on('turn.step', async function* ($, e) {
    steps.push(`${e.model}/${String(e.effort)}`)
    return { turnId: e.turnId, index: e.index, answer: '', toolUses: [], stopReason: 'end_turn', usage: null }
  })
  const step = async (turnId: string, text: string) => {
    const t = await $.turn.start({ text, turnId })
    for await (const _ of $.turn.step({ turnId: t.turnId, index: 0, model: 'claude-opus-5-6', effort: 'medium', messageCount: 1 })) {
      // consome o stream
    }
    await $.turn.complete({ turnId: t.turnId, answer: '', durationMs: 1, isAborted: false, reason: 'answer' })
  }
  await startSession($)
  const ui = await $.ui.mount({ plugin: 'azape-maestro', surface: 'desktop', ...BAND() })

  // resposta curta com Fable escolhido à mão
  await pickCard(ui as never, 'fable')
  const r = await $.prompt.submit({ text: 'sim, pode seguir', origin: SDK, wait: false })
  expect(r.drop).toBeUndefined()
  // um aviso de agente abre um turno antes da mensagem: não pode consumir a escolha
  await step('n1', '<task-notification>agente terminou</task-notification>')
  expect(steps[0]).toBe('claude-opus-5-6/medium')
  await step('s1', 'sim, pode seguir')
  expect(steps[1]).toBe('fable/medium')

  // a escolha manual vale uma vez: a próxima resposta curta volta ao modelo da sessão
  await $.prompt.submit({ text: 'ok, obrigado', origin: SDK, wait: false })
  await step('s2', 'ok, obrigado')
  expect(steps[2]).toBe('claude-opus-5-6/medium')
  await ui.unmount()
})

test('Fable escolhido durante a espera roda em Fable, mesmo começando bem depois', async ($, on) => {
  engine(on)
  const clock = mock.clock(on)
  on('prompt.submit', ($, e) => ({ text: e.text }))
  on('model.complete', () => ({ value: { isAnswered: false as const, reason: 'aborted' as const, usage: USAGE } }))
  on('turn.start', ($, e) => ({ turnId: e.turnId }))
  const steps: string[] = []
  on('turn.step', async function* ($, e) {
    steps.push(`${e.model}/${String(e.effort)}`)
    return { turnId: e.turnId, index: e.index, answer: '', toolUses: [], stopReason: 'end_turn', usage: null }
  })
  await startSession($)
  const ui = await $.ui.mount({ plugin: 'azape-maestro', surface: 'desktop', ...BAND() })
  await $.prompt.submit({ text: JIRA, origin: SDK, wait: false })
  await clock.settle()
  await pickCard(ui as never, 'fable')
  await ui.press({ key: 'send-now' })
  // a mensagem ficou na fila atrás de outra tarefa e começa minutos depois
  await clock.advance(5 * 60 * 1000)
  const t = await $.turn.start({ text: JIRA, turnId: 'f1' })
  for await (const _ of $.turn.step({ turnId: t.turnId, index: 0, model: 'claude-opus-5-6', effort: 'medium', messageCount: 1 })) {
    // consome o stream
  }
  expect(steps[0]).toBe('fable/medium')
  await ui.unmount()
})

test('worktree: sempre visível; ligado, a tarefa vai em paralelo numa cópia mesmo com a conversa livre', async ($, on) => {
  engine(on)
  const clock = mock.clock(on)
  const types: string[] = []
  on('agent.spawn', ($, e) => {
    types.push(String((e as unknown as Record<string, unknown>).subagent_type))
    return { model: 'claude-sonnet-5-6', agentId: 'ag1' }
  })
  await startSession($)
  const ui = await $.ui.mount({ plugin: 'azape-maestro', surface: 'desktop', ...BAND() })
  // conversa livre, modo Automático: o botão já aparece
  expect((await ui.find({ key: 'iso' }))?.props.label).toBe('Worktree')
  expect(await ui.find({ type: 'Text', text: 'Livre: aqui. Ocupada: em paralelo.' })).toBeDefined()
  await ui.press({ key: 'iso' })
  expect((await ui.find({ key: 'iso' }))?.props.label).toBe('Worktree ✓')
  expect(await ui.find({ type: 'Text', text: 'Em paralelo, numa cópia isolada.' })).toBeDefined()
  await $.prompt.submit({ text: REFACTOR, origin: SDK, wait: false })
  await clock.settle()
  // na espera, o destino já mostra que vai em paralelo
  expect(await ui.find({ type: 'Text', text: /agente paralelo/ })).toBeDefined()
  await ui.press({ key: 'send-now' })
  await clock.settle()
  expect(types.length).toBe(1)
  expect(types[0]).toMatch(/^azape-maestro:\w+-\w+-wt$/)
  // vale por tarefa: a próxima volta sem worktree
  expect((await ui.find({ key: 'iso' }))?.props.label).toBe('Worktree')
  await ui.unmount()
})

const RABBIT = 'Investigue por que o consumer RabbitMQ perde mensagens de forma intermitente sob carga; leia os logs dos últimos deploys'

test('Apoio Haiku: a sugestão liga, a nota vai ao modelo e some da conversa, o ajudante aparece na tarefa com custo', async ($, on) => {
  engine(on)
  const clock = mock.clock(on)
  const submitted: string[] = []
  on('prompt.submit', ($, e) => {
    submitted.push(e.text)
    return { text: e.text }
  })
  on('model.complete', ($, e) => {
    const text = /Resuma em uma frase/.test(e.prompt)
      ? 'Achou a causa: o ack manual se perde quando o canal reconecta.'
      : '{"model":"opus","effort":"medium","apoio":true,"reason":"Investigação com muitos logs"}'
    return { value: { isAnswered: true as const, text, usage: USAGE } }
  })
  on('turn.start', ($, e) => ({ turnId: e.turnId }))
  const models: string[] = []
  on('turn.step', async function* ($, e) {
    models.push(e.model)
    return { turnId: e.turnId, index: e.index, answer: '', toolUses: [], stopReason: 'end_turn', usage: null }
  })
  const shown: string[] = []
  on('ui.render', { component: 'UserMessage' }, ($, e) => {
    shown.push(String((e.props as { text: string }).text))
    return { type: 'Box', props: {}, children: [] } as never
  })
  on('agent.spawn', () => ({ model: 'claude-haiku-5-5', agentId: 'h1' }))
  on('turn.complete', ($, e) => ({ text: e.answer }))
  await startSession($)
  const ui = await $.ui.mount({ plugin: 'azape-maestro', surface: 'desktop', ...BAND(12) })

  await $.prompt.submit({ text: RABBIT, origin: SDK, wait: false })
  await clock.settle()
  expect((await ui.find({ key: 'helper' }))?.props.label).toBe('Apoio Haiku ✓')
  expect(await ui.find({ type: 'Text', text: '+ Haiku' })).toBeDefined()
  await ui.press({ key: 'send-now' })
  expect(submitted.length).toBe(1)
  expect(submitted[0]).toContain('[Maestro: apoio Haiku ligado]')
  expect(submitted[0]).toContain('azape-maestro:apoio')

  // a linha da conversa mostra só o que foi escrito
  const row = await $.ui.mount({
    plugin: 'azape-maestro',
    surface: 'desktop',
    component: 'UserMessage',
    props: { text: submitted[0]!, origin: { kind: 'sdk' }, isExpanded: true },
  } as never)
  expect(shown[0]).toBe(RABBIT)
  await row.unmount()

  // o turno da conversa usa Opus e registra a tarefa com o apoio
  const t = await $.turn.start({ text: submitted[0]!, turnId: 'm1' })
  for await (const _ of $.turn.step({ turnId: t.turnId, index: 0, model: 'claude-sonnet-5-6', effort: 'medium', messageCount: 1 })) {
    // consome
  }
  expect(models[0]).toBe('opus')

  // o modelo chama o ajudante: ele aparece dentro da tarefa
  await $.agent.spawn({ prompt: 'leia os logs do consumer', description: 'ler logs do consumer', subagentType: 'azape-maestro:apoio' } as never)
  const pillAlt = async () => (await ui.findAll({ type: 'Svg' })).map(s => String(s.props.alt))
  expect((await pillAlt()).some(a => /Opus 5\.5, esforço medium, com apoio Haiku/.test(a))).toBe(true)
  expect(await ui.find({ type: 'Text', text: /Haiku: ler logs do consumer/ })).toBeDefined()

  // o ajudante termina, depois a conversa
  await $.turn.complete({
    turnId: 'h-turn',
    agentId: 'h1',
    answer: 'achei no consumer.ts',
    durationMs: 1,
    isAborted: false,
    reason: 'answer',
    usage: { input_tokens: 800000, output_tokens: 20000, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 },
  } as never)
  await $.turn.complete({
    turnId: 'm1',
    answer: 'A causa é o ack manual que se perde quando o canal reconecta; corrigi em consumer.ts e adicionei teste.',
    durationMs: 1,
    isAborted: false,
    reason: 'answer',
    usage: { input_tokens: 100000, output_tokens: 10000, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 },
  } as never)
  await clock.settle()

  const main = (await ui.findAll({ type: 'Button' })).find(b => /^Conversa · Investigue/.test(String(b.props.label)))
  expect(main).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /Achou a causa/ })).toBeDefined()
  await ui.press({ key: String(main?.key) })
  // Opus: 100k in (0,40) + 10k out (0,20); Haiku: 800k in (0,08) + 20k out (0,01) => 0,69; sem apoio: 900k (3,60) + 30k (0,60) => 4,20
  expect(await ui.find({ type: 'Text', text: /100\.0k in \/ 10\.0k out · US\$ 0,69/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /Apoio Haiku: 1 chamada, 88% dos tokens na Haiku, sem apoio seria US\$ 4,20/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /Resumo: Achou a causa/ })).toBeDefined()
  await ui.press({ key: 'back' })

  const rep = await $.command.run({ command: 'maestro', args: 'relatorio' } as never)
  expect(rep.text).toMatch(/\| opus \+ apoio \| 1 \| 100% \|/)
  expect(rep.text).toMatch(/88% na Haiku, economia de US\$ 3,51/)
  await ui.unmount()
})

test('Apoio Haiku: some com a Haiku, liga e desliga à mão e acompanha o agente paralelo', async ($, on) => {
  engine(on)
  const clock = mock.clock(on)
  const spawned: string[] = []
  on('agent.spawn', ($, e) => {
    spawned.push(e.prompt)
    return { model: 'claude-opus-5-6', agentId: 'ag1' }
  })
  await startSession($)
  const ui = await $.ui.mount({ plugin: 'azape-maestro', surface: 'desktop', ...BAND(12) })
  await pickCard(ui as never, 'haiku')
  expect(await ui.find({ key: 'helper' })).toBeUndefined()
  await pickCard(ui as never, 'opus')
  expect((await ui.find({ key: 'helper' }))?.props.label).toBe('Apoio Haiku')
  await ui.press({ key: 'helper' })
  expect((await ui.find({ key: 'helper' }))?.props.label).toBe('Apoio Haiku ✓')
  await ui.press({ key: 'mode-agent' })
  await $.prompt.submit({ text: REFACTOR, origin: SDK, wait: false })
  await clock.settle()
  expect(spawned.length).toBe(1)
  expect(spawned[0]).toContain('azape-maestro:apoio')
  expect(spawned[0]!.startsWith(REFACTOR)).toBe(true)
  await ui.unmount()
})

test('agente paralelo: atividade e saída lidas da conversa dele, aviso quando para de mexer', async () => {
  const msgs = [
    { role: 'user' as const, text: REFACTOR, toolUses: [] },
    {
      role: 'assistant' as const,
      text: 'Vou ler o módulo de pagamentos primeiro.',
      toolUses: [
        { tool_use_id: 't1', tool: 'Read', input: { file_path: '/repo/payments/consumer.ts' }, text: 'ok' },
        { tool_use_id: 't2', tool: 'Bash', input: { command: 'npm test' } },
      ],
    },
  ]
  const { tools, lastText } = readActivity(msgs)
  expect(tools.map(a => a.state)).toEqual(['ok', 'run'])
  expect(tools[0]!.text).toMatch(/consumer\.ts/)
  expect(lastText).toBe('Vou ler o módulo de pagamentos primeiro.')

  // a sua mensagem enviada depois da primeira ferramenta volta para esse ponto
  const merged = mergeYours(tools, [{ id: 'you-1-x', text: 'Você: qual o status?', state: 'ok' }])
  expect(merged.map(a => a.id)).toEqual(['t1', 'you-1-x', 't2'])

  const base = {
    id: 'a', kind: 'agent' as const, prompt: REFACTOR, title: 'x', model: 'sonnet' as const, effort: 'medium' as const,
    isolated: false, status: 'running' as const, startedAt: 0, tools: 2, actions: merged,
  }
  expect(pulseFor({ ...base, lastActivityAt: 0 }, 30000, '#4c8dff')?.text).toMatch(/npm test · em andamento há 30s/)
  const idle = pulseFor({ ...base, actions: tools.map(a => ({ ...a, state: 'ok' as const })), lastActivityAt: 0 }, 150000, '#4c8dff')
  expect(idle?.text).toMatch(/Sem atividade há 2m/)
  expect(idle?.color).toBe('warning')
  expect(pulseFor({ ...base, status: 'done' }, 150000, '#4c8dff')).toBe(null)

  // a saída quebra por palavras na largura
  expect(wrapLines('**Plano**\numa duas tres quatro cinco', 10)).toEqual(['Plano', 'uma duas', 'tres', 'quatro', 'cinco'])
})

test('detalhe de agente paralelo: abas de atividade e saída, campo de mensagem em linha própria', async ($, on) => {
  engine(on)
  const clock = mock.clock(on)
  on('agent.spawn', () => ({ model: 'claude-sonnet-5-6', agentId: 'ag1' }))
  on('model.complete', () => ({ value: { isAnswered: false as const, reason: 'aborted' as const, usage: USAGE } }))
  await startSession($)
  const ui = await $.ui.mount({ plugin: 'azape-maestro', surface: 'desktop', ...BAND(13) })
  await ui.press({ key: 'mode-agent' })
  await pickCard(ui as never, 'sonnet')
  await $.prompt.submit({ text: REFACTOR, origin: SDK, wait: false })
  await clock.settle()
  const row = (await ui.findAll({ type: 'Button' })).find(b => /^refatorar/.test(String(b.props.label)))
  await ui.press({ key: String(row?.key) })
  expect((await ui.find({ key: 'tab-act' }))?.props.variant).toBe('primary')
  expect(await ui.find({ type: 'Text', text: /Trabalhando · última atividade há/ })).toBeDefined()
  await ui.press({ key: 'tab-out' })
  expect((await ui.find({ key: 'tab-out' }))?.props.variant).toBe('primary')
  expect(await ui.find({ type: 'Text', text: /a saída aparece aqui/ })).toBeDefined()
  await ui.unmount()
})

test('agente que pergunta: a pergunta é reconhecida e a tarefa fica aguardando você', async () => {
  expect(questionIn('Levantei o que existe.\n\nPergunta para você: crio a coleção nova ou estendo a de usuários?')).toBe(
    'crio a coleção nova ou estendo a de usuários?',
  )
  expect(questionIn('Terminei.\n\nQuer que eu já abra o PR?')).toBe('Quer que eu já abra o PR?')
  expect(questionIn('Terminei e os testes passaram.')).toBeUndefined()
  const t = {
    id: 'a', kind: 'agent' as const, prompt: 'x', title: 'x', model: 'opus' as const, effort: 'medium' as const,
    isolated: false, status: 'waiting' as const, startedAt: 0, tools: 0, actions: [], question: 'Qual banco uso?',
  }
  expect(pulseFor(t, 1000, '#a879ff')).toEqual({ text: 'Aguardando sua resposta: Qual banco uso?', color: 'warning' })
})

test('Ultracode em agente paralelo: avisa que não se aplica e mantém o esforço escolhido', async ($, on) => {
  engine(on)
  const clock = mock.clock(on)
  const types: string[] = []
  on('agent.spawn', ($, e) => {
    types.push(String((e as unknown as Record<string, unknown>).subagent_type))
    return { model: 'claude-fable-5-2', agentId: 'ag1' }
  })
  await startSession($)
  const ui = await $.ui.mount({ plugin: 'azape-maestro', surface: 'desktop', ...BAND() })
  await pickCard(ui as never, 'fable')
  await ui.press({ key: 'e-high' })
  await ui.press({ key: 'e-ultracode' })
  await ui.press({ key: 'iso' })
  await $.prompt.submit({ text: REFACTOR, origin: SDK, wait: false })
  await clock.settle()
  expect(types).toEqual(['azape-maestro:fable-high-wt'])
  await ui.unmount()
})

test('contenção nas versões novas: rascunho visto, origem não atestada e anexo não passam sem o Maestro', async ($, on) => {
  engine(on)
  const clock = mock.clock(on)
  const submitted: string[] = []
  on('prompt.submit', ($, e) => {
    submitted.push(e.text)
    return { text: e.text }
  })
  on('model.complete', () => ({ value: { isAnswered: false as const, reason: 'aborted' as const, usage: USAGE } }))
  const steps: string[] = []
  on('turn.start', ($, e) => ({ turnId: e.turnId }))
  on('turn.step', async function* ($, e) {
    steps.push(`${e.model}/${String(e.effort)}`)
    return { turnId: e.turnId, index: e.index, answer: '', toolUses: [], stopReason: 'end_turn', usage: null }
  })
  await startSession($)
  const ui = await $.ui.mount({ plugin: 'azape-maestro', surface: 'desktop', ...BAND() })

  // o campo de mensagem foi lido enquanto a pessoa digitava: mesmo assim, segura
  await ($.prompt as unknown as { edit?: (a: unknown) => Promise<unknown> }).edit?.({ text: REFACTOR, cursor: REFACTOR.length })?.catch(() => undefined)
  const r1 = await $.prompt.submit({ text: REFACTOR, origin: SDK, wait: false })
  expect(r1.drop).toMatch(/Maestro/)
  await ui.press({ key: 'cancel' })

  // origem que o motor não atesta (canal local do app): também segura
  const r2 = await $.prompt.submit({ text: REFACTOR, origin: { kind: 'unclassified' }, wait: false } as never)
  expect(r2.drop).toMatch(/Maestro/)
  await ui.press({ key: 'cancel' })
  // aviso interno sem origem segue como veio
  const r3 = await $.prompt.submit({ text: 'aviso interno do motor sobre a sessão atual', origin: { kind: 'unclassified' }, isMeta: true, wait: false } as never)
  expect(r3.drop).toBeUndefined()

  // com anexo: não segura (o anexo se perderia), mas aplica a sugestão
  const r4 = await $.prompt.submit({ text: REFACTOR, origin: SDK, wait: false, attachments: [{ type: 'image', mediaType: 'image/png' }] } as never)
  expect(r4.drop).toBeUndefined()
  const t = await $.turn.start({ text: REFACTOR, turnId: 'att' })
  for await (const _ of $.turn.step({ turnId: t.turnId, index: 0, model: 'claude-sonnet-5-6', effort: 'low', messageCount: 1 })) {
    // consome
  }
  expect(steps[0]).toMatch(/^(opus|fable)\//)

  const st = await $.command.run({ command: 'maestro', args: 'status' } as never)
  expect(st.text).toMatch(/contida para confirmar/)
  expect(st.text).toMatch(/anexo: direto com/)
  await clock.settle()
  await ui.unmount()
})

test('sugestão olha o pedido principal: passos de acabamento no fim não rebaixam a tarefa', async () => {
  const main = 'Implemente o endpoint de exportação de relatórios de vendas com filtros por período e loja, validação dos campos e paginação.'
  const withTail = `${main}\n\nDepois, liste os arquivos alterados e me explique em um resumo curto o que mudou.`
  expect(recommend(withTail)!.model).toBe(recommend(main)!.model)
  expect(recommend(withTail)!.model).toBe('sonnet')
  // "login" não é log, "email" de um campo não é ferramenta externa
  const az = recommend('Coloque o mascote na tela de login: no campo de email ele se mexe normalmente, no de senha ele fecha os olhos.')!
  expect(az.reasons.join(' ')).not.toMatch(/logs|ferramentas externas/)
  // pedido curto e mecânico continua na Haiku
  expect(recommend("Corrija o typo 'recieve' no README")!.model).toBe('haiku')
})

test('tela que nunca aparece: depois de 45 s a tarefa segue com a sugestão, para não ficar presa', async ($, on) => {
  engine(on)
  const clock = mock.clock(on)
  on('session.surfaces', () => ({ value: [] }))
  const seen: string[] = []
  on('prompt.submit', ($, e) => {
    seen.push(e.text)
    return { text: e.text }
  })
  on('model.complete', () => ({ value: { isAnswered: false as const, reason: 'aborted' as const, usage: USAGE } }))
  await $.session.start({ cwd: '/tmp', surface: 'desktop', isInteractive: true })
  const r = await $.prompt.submit({ text: REFACTOR, origin: SDK, wait: false })
  expect(r.drop).toMatch(/Maestro/)
  await clock.settle()
  await clock.advance(40000)
  expect(seen).toEqual([])
  await clock.advance(10000)
  expect(seen).toEqual([REFACTOR])
})

const REMINDER = '<system-reminder>\nLembrete do sistema anexado pelo app ao retomar a sessão. Não faz parte da mensagem.\n</system-reminder>\n\n'

test('blocos do sistema anexados à mensagem (sessão nova ou retomada) não escondem a tarefa', async () => {
  expect(humanPart(`${REMINDER}${REFACTOR}`)).toBe(REFACTOR)
  expect(humanPart(`${REFACTOR}\n\n<system-reminder>x</system-reminder>`)).toBe(REFACTOR)
  expect(humanPart(`${REMINDER}${REFACTOR}\n<ide-context>abc</ide-context>`)).toBe(REFACTOR)
  // só aviso (um agente que terminou): vira vazio
  expect(humanPart('<task-notification>agente terminou</task-notification>')).toBe('')
  // uma tag no meio do texto da pessoa não é bloco anexado
  expect(humanPart('ajuste o <div> do layout para o mobile')).toBe('ajuste o <div> do layout para o mobile')
})

test('sessão nova: a primeira mensagem vem com bloco do sistema e mesmo assim é segurada', async ($, on) => {
  engine(on)
  const clock = mock.clock(on)
  const seen: string[] = []
  on('prompt.submit', ($, e) => {
    seen.push(e.text)
    return { text: e.text }
  })
  on('model.complete', () => ({ value: { isAnswered: false as const, reason: 'aborted' as const, usage: USAGE } }))
  await startSession($)
  const ui = await $.ui.mount({ plugin: 'azape-maestro', surface: 'desktop', ...BAND() })
  const r = await $.prompt.submit({ text: `${REMINDER}${REFACTOR}`, origin: SDK, wait: false })
  expect(r.drop).toMatch(/escolhendo o modelo/)
  // a barra mostra só o que a pessoa escreveu
  expect(await ui.find({ type: 'Text', text: /^refatorar a arquitetura/ })).toBeDefined()
  await clock.settle()
  await clock.advance(16000)
  // o reenvio leva a mensagem inteira, com o bloco, para a conversa não perder o contexto
  expect(seen).toEqual([`${REMINDER}${REFACTOR}`])
  // um aviso puro continua passando direto
  const r2 = await $.prompt.submit({ text: '<task-notification>agente terminou</task-notification>', origin: SDK, wait: false })
  expect(r2.drop).toBeUndefined()
  await ui.unmount()
})

test('sessão retomada: o modelo escolhido à mão vale mesmo com bloco do sistema no turno', async ($, on) => {
  engine(on)
  mock.clock(on)
  const steps: string[] = []
  on('prompt.submit', ($, e) => ({ text: e.text }))
  on('turn.start', ($, e) => ({ turnId: e.turnId }))
  on('turn.step', async function* ($, e) {
    steps.push(`${e.model}/${String(e.effort)}`)
    return { turnId: e.turnId, index: e.index, answer: '', toolUses: [], stopReason: 'end_turn', usage: null }
  })
  await startSession($)
  const ui = await $.ui.mount({ plugin: 'azape-maestro', surface: 'desktop', ...BAND() })
  await pickCard(ui as never, 'fable')
  await ui.press({ key: 'e-high' })
  const r = await $.prompt.submit({ text: `${REMINDER}${JIRA}`, origin: SDK, wait: false })
  expect(r.drop).toBeUndefined()
  // o turno chega com o bloco na frente: a escolha pendente ainda casa
  const t = await $.turn.start({ text: `${REMINDER}${JIRA}`, turnId: 'r1' })
  for await (const _ of $.turn.step({ turnId: t.turnId, index: 0, model: 'claude-opus-5-6', effort: 'medium', messageCount: 1 })) {
    // consome
  }
  expect(steps[0]).toBe('fable/high')
  // a tarefa registrada mostra só o texto da pessoa
  const row = (await ui.findAll({ type: 'Button' })).find(b => /^Conversa · Verifique/.test(String(b.props.label)))
  expect(row).toBeDefined()
  await ui.unmount()
})

test('app sem tela ao abrir: depois de ver a tela uma vez, a primeira mensagem digitada numa sessão nova já é segurada', async ($, on) => {
  // Uma sessão anterior mostrou a barra.
  mock.store(on, { uiSeen: { tela: true } })
  const clock = mock.clock(on)
  on('session.start', ($, e) => ({ cwd: e.cwd }))
  on('command.register', ($, e) => ({ value: { command: e.name } }))
  on('agent.register', ($, e) => ({ value: { agent: e.name } }))
  on('prompt.read', () => ({ value: { text: '', cursor: 0 } }))
  on('agent.list', () => ({ value: [] }))
  on('settings.read', ($, e, next) => {
    return next(e)
  })
  on('session.surfaces', () => ({ value: [] }))
  on('ui.toast', () => ({ value: undefined }))
  on('model.complete', () => ({ value: { isAnswered: false as const, reason: 'aborted' as const, usage: USAGE } }))
  const seen: string[] = []
  on('prompt.submit', ($, e) => {
    seen.push(e.text)
    return { text: e.text }
  })
  // Sessão nova no app: sem superfície ainda e sem terminal.
  await $.session.start({ cwd: '/tmp', surface: null, isInteractive: false })
  // Um script (claude -p, SDK) segue direto: a tela lembrada vale só para o campo de mensagem.
  const pending = $.prompt.submit({ text: REFACTOR, origin: SDK, wait: false })
  await clock.advance(4000)
  const viaScript = await pending
  expect(viaScript.drop).toBeUndefined()
  expect(seen).toEqual([REFACTOR])
  const typed = await $.prompt.submit({ text: `${REFACTOR} de novo`, origin: { kind: 'composer' }, wait: false } as never)
  expect(typed.drop).toMatch(/Maestro/)
  expect(seen).toEqual([REFACTOR])
  await clock.settle()
})

test('turno de subagente não ocupa a conversa nem leva a escolha da mensagem', async ($, on) => {
  engine(on)
  mock.clock(on)
  on('ui.toast', () => ({ value: undefined }))
  on('ui.status', () => ({ value: undefined }))
  on('prompt.submit', ($, e) => ({ text: e.text }))
  on('turn.start', ($, e) => ({ turnId: e.turnId }))
  on('turn.complete', ($, e) => ({ text: e.answer }))
  const steps: string[] = []
  on('turn.step', async function* ($, e) {
    steps.push(`${e.model}/${String(e.effort)}`)
    return { turnId: e.turnId, index: e.index, answer: '', toolUses: [], stopReason: 'end_turn', usage: null }
  })
  await startSession($)
  const ui = await $.ui.mount({ plugin: 'azape-maestro', surface: 'desktop', ...BAND() })
  await pickCard(ui as never, 'opus')
  const r = await $.prompt.submit({ text: REFACTOR, origin: SDK, wait: false })
  expect(r.drop).toBeUndefined()
  // Um subagente começa com o mesmo texto (o modelo repassou o pedido): não é o turno da conversa.
  await $.turn.start({ text: REFACTOR, turnId: 'sub', agentId: 'ag9' })
  const t = await $.turn.start({ text: REFACTOR, turnId: 'principal' })
  for await (const _ of $.turn.step({ turnId: t.turnId, index: 0, model: 'claude-sonnet-5-6', effort: 'low', messageCount: 1 })) {
    // consome o stream
  }
  expect(steps[0]).toBe('opus/medium')
  await $.turn.complete({ turnId: t.turnId, answer: '', durationMs: 1, isAborted: false, reason: 'answer' })
  // Outro subagente começa depois: a conversa continua livre.
  await $.turn.start({ text: 'outra coisa qualquer para o subagente', turnId: 'sub2', agentId: 'ag10' })
  const st = await $.command.run({ command: 'maestro', args: 'status' } as never)
  expect(st.text).toMatch(/conversa ocupada: não/)
})

test('pergunta longa do agente: quebras de linha mantidas e janela que rola até a última alternativa', async () => {
  const opts = Array.from({ length: 6 }, (_, i) => `${'ABCDEF'[i]}) Caminho ${i + 1}: ${'detalhe do que muda '.repeat(4)}`)
  const answer = `Levantei o código.\n\nPergunta para você: qual caminho você prefere?\n\n\n${opts.map(o => `  ${o}  `).join('\n')}`
  const q = questionIn(answer)!
  expect(q.split('\n')).toEqual(['qual caminho você prefere?', '', ...opts.map(o => o.trim())])
  // perguntas longas não são mais cortadas em 400 letras
  expect(questionIn(`Pergunta para você: ${'x '.repeat(1500)}?`)!.length).toBeGreaterThan(2000)
  const text = `Aguardando sua resposta: ${q}`
  const first = questionView(text, 60, 6, 0)
  expect(first.win[0]).toBe('Aguardando sua resposta: qual caminho você prefere?')
  expect(first.win.some(l => l.startsWith('A) Caminho 1'))).toBe(true)
  expect(first.all.some(l => l.startsWith('F) Caminho 6'))).toBe(true)
  expect(first.win.some(l => l.startsWith('F) Caminho 6'))).toBe(false)
  expect(first.max).toBeGreaterThan(0)
  // rolar além do fim para na última janela, que mostra a última alternativa
  const last = questionView(text, 60, 6, 999)
  expect(last.top).toBe(first.max)
  expect(last.win.some(l => l.startsWith('F) Caminho 6'))).toBe(true)
  // pergunta curta cabe inteira, sem rolagem
  expect(questionView('Aguardando sua resposta: Qual banco uso?', 60, 6, 3)).toEqual({
    all: ['Aguardando sua resposta: Qual banco uso?'],
    win: ['Aguardando sua resposta: Qual banco uso?'],
    top: 0,
    max: 0,
  })
})

// ── Modo Dueto: um modelo planeja, outro executa o plano ───────────────────

test('Dueto: regra local das duas fases e as fases vindas da Haiku', async () => {
  expect(duetFor('haiku', 'low').single).toBe(true)
  expect(duetFor('sonnet', 'low').single).toBe(true)
  expect(duetFor('sonnet', 'medium')).toEqual({ plan: { model: 'opus', effort: 'medium' }, exec: { model: 'sonnet', effort: 'medium' }, single: false })
  expect(duetFor('opus', 'medium')).toEqual({ plan: { model: 'opus', effort: 'high' }, exec: { model: 'sonnet', effort: 'medium' }, single: false })
  expect(duetFor('fable', 'medium')).toEqual({ plan: { model: 'fable', effort: 'medium' }, exec: { model: 'opus', effort: 'medium' }, single: false })
  const base = recommend(REFACTOR)!
  expect(base.duet?.single).toBe(false)
  // a Haiku manda as duas fases
  const both = parseAi('{"model":"opus","effort":"medium","apoio":false,"plano":{"model":"fable","effort":"high"},"execucao":{"model":"sonnet","effort":"low"},"reason":"x"}', base)!
  expect(both.duet).toEqual({ plan: { model: 'fable', effort: 'high' }, exec: { model: 'sonnet', effort: 'low' }, single: false })
  // "plano": null é tarefa simples, numa fase só, com o modelo escolhido
  const simple = parseAi('{"model":"haiku","effort":"low","apoio":false,"plano":null,"execucao":null,"reason":"x"}', base)!
  expect(simple.duet?.single).toBe(true)
  expect(simple.duet?.exec.model).toBe('haiku')
  // sem os campos, vale a regra local
  expect(parseAi('{"model":"opus","effort":"medium","reason":"x"}', base)!.duet).toEqual(duetFor('opus', 'medium'))
})

// O que o motor responde num fluxo de duas fases na conversa.
function duetEngine(on: Parameters<TestBody>[1]) {
  engine(on)
  const clock = mock.clock(on)
  on('ui.toast', () => ({ value: undefined }))
  on('ui.status', () => ({ value: undefined }))
  on('command.run', () => ({ text: 'ok' }) as never)
  on('model.complete', () => ({ value: { isAnswered: false as const, reason: 'aborted' as const, usage: USAGE } }))
  on('turn.start', ($, e) => ({ turnId: e.turnId }))
  on('turn.complete', ($, e) => ({ text: e.answer }))
  const submitted: string[] = []
  on('prompt.submit', ($, e) => {
    submitted.push(e.text)
    return { text: e.text }
  })
  const steps: string[] = []
  on('turn.step', async function* ($, e) {
    steps.push(`${e.model}/${String(e.effort)}`)
    return { turnId: e.turnId, index: e.index, answer: '', toolUses: [], stopReason: 'end_turn', usage: null }
  })
  return { clock, submitted, steps }
}

test('Dueto na conversa: plano com um modelo, execução segurada e depois com outro, na mesma conversa', async ($, on) => {
  const { clock, submitted, steps } = duetEngine(on)
  await startSession($)
  const ui = await $.ui.mount({ plugin: 'azape-maestro', surface: 'desktop', ...BAND() })
  const labels = async () => (await ui.findAll({ type: 'Button' })).map(b => String(b.props.label))
  // clássico: sem a linha de fases
  expect(await ui.find({ key: 'ph-plan' })).toBeUndefined()
  await ui.press({ key: 'dueto' })
  expect((await ui.find({ key: 'dueto' }))?.props.label).toBe('♫ Dueto ✓')
  expect(await ui.find({ type: 'Text', text: '◆◆ Maestro Dueto' })).toBeDefined()

  const duet = recommend(REFACTOR)!.duet!
  const r = await $.prompt.submit({ text: REFACTOR, origin: SDK, wait: false })
  expect(r.drop).toMatch(/Maestro/)
  await clock.settle()
  // a barra mostra as duas fases e ajusta o plano primeiro
  expect((await ui.find({ key: 'ph-plan' }))?.props.variant).toBe('primary')
  expect(await selected(ui as never)).toBe(duet.plan.model)
  await ui.press({ key: 'ph-exec' })
  expect(await selected(ui as never)).toBe(duet.exec.model)

  // fase 1: o plano segue com a nota de planejamento
  await ui.press({ key: 'send-now' })
  expect(submitted.length).toBe(1)
  expect(submitted[0]).toContain(REFACTOR)
  expect(submitted[0]).toContain('[Maestro: fase de plano]')
  const t1 = await $.turn.start({ text: submitted[0]!, turnId: 'plano' })
  for await (const _ of $.turn.step({ turnId: t1.turnId, index: 0, model: 'claude-haiku-5-5', effort: 'low', messageCount: 1 })) {
    // consome o stream
  }
  expect(steps[0]).toBe(`${duet.plan.model}/${duet.plan.effort}`)
  expect((await labels()).some(l => l.startsWith('Plano · '))).toBe(true)

  // o plano termina: a execução fica segurada, já na fase 2
  await $.turn.complete({ turnId: t1.turnId, answer: '1. Trocar a fila\n2. Testar\n\nPLANO PRONTO', durationMs: 1, isAborted: false, reason: 'answer' })
  await clock.advance(200)
  expect(submitted.length).toBe(1)
  expect(String((await ui.find({ key: 'send-now' }))?.props.label)).toMatch(/^Executar/)
  expect((await ui.find({ key: 'ph-plan' }))?.props.label).toBe('✓ Plano')
  expect(await selected(ui as never)).toBe(duet.exec.model)

  // fase 2: a execução entra na mesma conversa, com o outro modelo
  await ui.press({ key: 'send-now' })
  expect(submitted.length).toBe(2)
  expect(submitted[1]!.startsWith('Execução do plano: ')).toBe(true)
  expect(submitted[1]).toContain('[Maestro: fase de execução]')
  const t2 = await $.turn.start({ text: submitted[1]!, turnId: 'exec' })
  for await (const _ of $.turn.step({ turnId: t2.turnId, index: 0, model: 'claude-haiku-5-5', effort: 'low', messageCount: 1 })) {
    // consome o stream
  }
  expect(steps[1]).toBe(`${duet.exec.model}/${duet.exec.effort}`)
  expect((await labels()).some(l => l.startsWith('Execução · refatorar'))).toBe(true)
  await ui.unmount()
})

test('Dueto na conversa: plano que para numa pergunta volta para o modelo de plano; cancelar a execução não envia nada', async ($, on) => {
  const { clock, submitted, steps } = duetEngine(on)
  await startSession($)
  const ui = await $.ui.mount({ plugin: 'azape-maestro', surface: 'desktop', ...BAND() })
  await ui.press({ key: 'dueto' })
  const duet = recommend(REFACTOR)!.duet!
  await $.prompt.submit({ text: REFACTOR, origin: SDK, wait: false })
  await clock.settle()
  await ui.press({ key: 'send-now' })
  const t1 = await $.turn.start({ text: submitted[0]!, turnId: 'p1' })
  for await (const _ of $.turn.step({ turnId: t1.turnId, index: 0, model: 'claude-haiku-5-5', effort: 'low', messageCount: 1 })) {
    // consome o stream
  }
  await $.turn.complete({ turnId: t1.turnId, answer: 'Achei dois caminhos.\n\nPergunta para você: fila nova ou trava no banco?', durationMs: 1, isAborted: false, reason: 'answer' })
  await clock.advance(200)
  // nada de execução ainda
  expect(await ui.find({ key: 'send-now' })).toBeUndefined()
  // a resposta curta segue direto, com a nota de plano, no modelo de plano
  const reply = await $.prompt.submit({ text: 'fila nova', origin: SDK, wait: false })
  expect(reply.drop).toBeUndefined()
  expect(reply.text).toContain('[Maestro: fase de plano]')
  const t2 = await $.turn.start({ text: reply.text!, turnId: 'p2' })
  for await (const _ of $.turn.step({ turnId: t2.turnId, index: 0, model: 'claude-haiku-5-5', effort: 'low', messageCount: 1 })) {
    // consome o stream
  }
  expect(steps[1]).toBe(`${duet.plan.model}/${duet.plan.effort}`)
  await $.turn.complete({ turnId: t2.turnId, answer: 'Plano com fila nova.\n\nPLANO PRONTO', durationMs: 1, isAborted: false, reason: 'answer' })
  await clock.advance(200)
  expect(String((await ui.find({ key: 'send-now' }))?.props.label)).toMatch(/^Executar/)
  // cancelar: o plano fica na conversa e nada é enviado
  const before = submitted.length
  await ui.press({ key: 'cancel' })
  await clock.advance(20000)
  expect(submitted.length).toBe(before)
  expect(await ui.find({ key: 'send-now' })).toBeUndefined()
  await ui.unmount()
})

test('Dueto em paralelo: o agente de plano sai com a nota de plano; a execução leva a tarefa e o plano inteiro', async ($, on) => {
  const spawned: { type: string; prompt: string }[] = []
  on('agent.spawn', ($, e) => {
    spawned.push({ type: String((e as unknown as Record<string, unknown>).subagent_type), prompt: e.prompt })
    return { model: 'claude-opus-5-6', agentId: `ag${spawned.length}` }
  })
  const { clock } = duetEngine(on)
  await startSession($)
  const ui = await $.ui.mount({ plugin: 'azape-maestro', surface: 'desktop', ...BAND() })
  await ui.press({ key: 'dueto' })
  await ui.press({ key: 'mode-agent' })
  const duet = recommend(REFACTOR)!.duet!
  await $.prompt.submit({ text: REFACTOR, origin: SDK, wait: false })
  await clock.settle()
  await ui.press({ key: 'send-now' })
  await clock.settle()
  expect(spawned.length).toBe(1)
  expect(spawned[0]!.type).toBe(`azape-maestro:${duet.plan.model}-${duet.plan.effort}`)
  expect(spawned[0]!.prompt).toContain('[Maestro: fase de plano]')
  // quem executa é um agente novo, sem o contexto do plano: recebe a tarefa e o plano inteiro
  const PLAN = `Contexto: a fila em payments/queue.ts perde mensagens.\n1. Trocar por fila com confirmação\n2. Rodar os testes\n\nPLANO PRONTO`
  const prompt = execAgentPrompt(REFACTOR, PLAN)
  expect(prompt.startsWith(REFACTOR)).toBe(true)
  expect(prompt).toContain('[Maestro: fase de execução]')
  expect(prompt).toContain('payments/queue.ts perde mensagens')
  expect(prompt).toContain('2. Rodar os testes')
  await ui.unmount()
})

test('larguras: rótulos encurtam abaixo de 84 colunas e viram ícones abaixo de 64; Dueto contorna o cartão', async ($, on) => {
  engine(on)
  const at = (cols: number, surface: 'terminal' | 'desktop') => {
    const b = BAND()
    return $.ui.mount({ plugin: 'azape-maestro', surface, ...b, props: { ...b.props, bodyColumns: cols } })
  }
  const label = async (ui: Awaited<ReturnType<typeof at>>, key: string) => (await ui.find({ key }))?.props.label
  for (const surface of ['terminal', 'desktop'] as const) {
    let ui = await at(120, surface)
    expect(await label(ui, 'collapse')).toBe('▾ Minimizar')
    expect(await label(ui, 'dueto')).toBe('♫ Dueto')
    expect(await ui.find({ key: 'confirm' })).toBeDefined()
    // clássico: sem contorno do modo
    expect((await ui.findAll({ type: 'Box' })).some(b => b.props.borderColor === '#f0679e')).toBe(false)
    await ui.unmount()

    ui = await at(90, surface)
    expect(await label(ui, 'collapse')).toBe('▾ Minimizar')
    expect(await ui.find({ key: 'confirm' })).toBeUndefined()
    expect(await label(ui, 'mode-here')).toBe('Esta conversa')
    await ui.unmount()

    ui = await at(70, surface)
    expect(await label(ui, 'collapse')).toBe('▾ Minimizar')
    expect(await label(ui, 'mode-auto')).toBe('Auto')
    expect(await label(ui, 'mode-agent')).toBe('Paralelo')
    expect(await label(ui, 'e-medium')).toBe('med')
    expect(await label(ui, 'e-ultracode')).toBe('Ultra')
    expect(await ui.find({ type: 'Text', text: 'Rodar em' })).toBeDefined()
    await ui.unmount()

    ui = await at(56, surface)
    expect(await label(ui, 'collapse')).toBe('▾')
    expect(await label(ui, 'dueto')).toBe('♫')
    expect(await label(ui, 'iso')).toBe('WT')
    expect(await ui.find({ type: 'Text', text: 'Rodar em' })).toBeUndefined()
    await ui.press({ key: 'dueto' })
    expect(await label(ui, 'dueto')).toBe('♫ ✓')
    expect(await ui.find({ type: 'Text', text: '◆◆ Dueto' })).toBeDefined()
    expect(await label(ui, 'ph-plan')).toBe('1')
    expect(await label(ui, 'ph-single')).toBe('1 fase')
    // Dueto: contorno na cor do modo em todo o cartão; fundo só no desktop
    const frame = (await ui.findAll({ type: 'Box' })).find(b => b.props.borderColor === '#f0679e')
    expect(frame).toBeDefined()
    expect(frame?.props.backgroundColor).toBe(surface === 'desktop' ? '#f0679e24' : undefined)
    // sobre o fundo do Dueto, no desktop, nenhum botão fica apagado
    expect((await ui.findAll({ type: 'Button' })).some(b => b.props.dimColor === true)).toBe(surface !== 'desktop')
    await ui.press({ key: 'collapse' })
    expect(await label(ui, 'expand')).toBe('▴')
    await ui.press({ key: 'expand' })
    await ui.press({ key: 'dueto' })
    await ui.unmount()
  }
})

test('Dueto em janela baixa: os cartões continuam; a dica e o estado cortam na borda, sem quebrar linha', async ($, on) => {
  engine(on)
  for (const rows of [12, 10]) {
    const b = BAND(rows)
    const ui = await $.ui.mount({ plugin: 'azape-maestro', surface: 'desktop', ...b, props: { ...b.props, bodyColumns: 89 } })
    await ui.press({ key: 'dueto' })
    expect(await ui.find({ type: 'Client' })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: 'Modelo' })).toBeUndefined()
    const hint = await ui.find({ type: 'Text', text: 'Livre: aqui. Ocupada: em paralelo.' })
    expect(hint?.props.wrap).toBe('truncate-end')
    expect((await ui.find({ type: 'Text', text: /^Envie a tarefa no campo abaixo/ }))?.props.wrap).toBe('truncate-end')
    await ui.press({ key: 'dueto' })
    await ui.unmount()
  }
})

test('respiro entre as linhas no desktop: linhas de botões vizinhas nunca encostam', async ($, on) => {
  engine(on)
  const ui = await $.ui.mount({ plugin: 'azape-maestro', surface: 'desktop', ...BAND(12) })
  const top = async (key: string) => (await ui.find({ key }))?.props.marginTop
  // clássico: cartões acima do esforço (uma unidade basta); esforço e "Rodar em" são duas linhas de botões
  expect(await top('row-effort')).toBe(1)
  expect(await top('row-mode')).toBe(2)
  await ui.press({ key: 'dueto' })
  // Dueto: cabeçalho e fases também são duas linhas de botões
  expect(await top('row-phases')).toBe(2)
  expect(await top('row-effort')).toBe(1)
  expect(await top('row-mode')).toBe(2)
  await ui.press({ key: 'dueto' })
  await ui.unmount()
  // terminal: o texto ocupa a linha inteira, uma unidade continua sendo o respiro
  const term = await $.ui.mount({ plugin: 'azape-maestro', surface: 'terminal', ...BAND(30) })
  expect((await term.find({ key: 'row-mode' }))?.props.marginTop).toBe(1)
  await term.unmount()
})

test('modo voz: sinais reconhecidos e os que não são voz', async () => {
  expect(voiceSignal({ text: REFACTOR, attachments: [{ type: 'audio', mediaType: 'audio/webm' }] })).toBe('áudio anexado')
  expect(voiceSignal({ text: `<voice-transcript>x</voice-transcript>\n${REFACTOR}` })).toBe('bloco <voice-transcript>')
  expect(voiceSignal({ text: REFACTOR, context: ['The user is speaking in voice mode.'] })).toBe('contexto de voz')
  expect(voiceSignal({ text: REFACTOR, dictated: true })).toBe('ditado no campo')
  expect(voiceSignal({ text: `<system-reminder>lembrete</system-reminder>\n${REFACTOR}`, attachments: [{ type: 'image' }] })).toBe(null)
  expect(edgeTags(`<a>1</a> meio <b>2</b>`)).toEqual(['a', 'b'])
})

test('modo voz: a mensagem falada segue intacta, sem contenção, e a barra avisa', async ($, on) => {
  engine(on)
  mock.clock(on)
  const submitted: string[] = []
  on('prompt.submit', ($, e) => {
    submitted.push(e.text)
    return { text: e.text }
  })
  on('ui.toast', () => ({ value: undefined }))
  await startSession($)
  const ui = await $.ui.mount({ plugin: 'azape-maestro', surface: 'desktop', ...BAND() })

  const spoken = `<voice-transcript>ok</voice-transcript>\n${REFACTOR}`
  const r = await $.prompt.submit({ text: spoken, origin: SDK, wait: false })
  expect(r.drop).toBeUndefined()
  expect(submitted).toEqual([spoken])
  expect(await ui.find({ type: 'Text', text: /Modo voz/ })).toBeDefined()

  // dentro da janela de voz, a próxima mensagem também passa direto
  const r2 = await $.prompt.submit({ text: REFACTOR, origin: SDK, wait: false })
  expect(r2.drop).toBeUndefined()

  // /maestro voz alterna à mão: desliga, e a tarefa volta a ser segurada
  const off = await $.command.run({ command: 'maestro', args: 'voz' } as never)
  expect(off.text).toMatch(/fora do modo voz/)
  const r3 = await $.prompt.submit({ text: `${REFACTOR} agora`, origin: SDK, wait: false })
  expect(r3.drop).toMatch(/Maestro/)
  await ui.unmount()
})
