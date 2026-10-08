import { expect, mock, test } from 'claude-code/testing'

import { recommend } from '../hooks/recommend'

const BAND = {
  component: 'AbovePrompt' as const,
  props: {
    hasSurvey: false,
    isWorking: false,
    maxRows: 30,
    bodyColumns: 120,
    scroll: { offset: 0, bodyRows: 29 },
    view: {},
  },
  viewport: { columns: 125, rows: 60 },
}

const COMPOSER = { kind: 'composer' as const }

test('heurística: mecânico vai para Haiku, dia a dia para Sonnet, difícil para Opus ou acima', async () => {
  expect(recommend('corrigir typo no README')?.model).toBe('haiku')
  expect(recommend('implementar endpoint POST /users com validação dos campos')?.model).toBe('sonnet')
  const hard = recommend(
    'refatorar a arquitetura do módulo de autenticação, tem uma race condition intermitente que ninguém sabe a causa raiz',
  )
  expect(['opus', 'fable']).toContain(hard?.model)
  expect(recommend('só analise e planeje a migração, sem alterar nada')?.planOnly).toBe(true)
  expect(recommend('oi')).toBe(null)
})

test('a barra acompanha o campo nativo, aceita troca manual e despacha como agente', async ($, on) => {
  mock.store(on)
  // O que ficaria abaixo dos plugins: o editor aplica o trecho; o envio entra.
  on('prompt.edit', ($, e) => {
    const text = e.text.slice(0, e.start) + e.inputText + e.text.slice(e.end)
    return { text, cursor: e.start + e.inputText.length }
  })
  on('prompt.submit', ($, e) => ({ text: e.text }))
  on('agent.spawn', ($, e) => ({
    deny: `tipo ${String((e as unknown as Record<string, unknown>).subagent_type ?? e.subagentType)}`,
  }))

  const type = (text: string) =>
    $.prompt.edit({ origin: COMPOSER, text: '', cursor: 0, start: 0, end: 0, inputText: text })

  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ plugin: 'maestro', surface, ...BAND })
    expect(await ui.find({ type: 'Text', text: /Escreva a tarefa no campo abaixo/ })).toBeDefined()

    await type('implementar endpoint POST /users com validação')
    expect((await ui.find({ key: 'm-sonnet' }))?.props.variant).toBe('primary')
    expect((await ui.find({ key: 'e-medium' }))?.props.variant).toBe('primary')

    await ui.press({ key: 'm-opus' })
    await ui.press({ key: 'e-xhigh' })
    expect((await ui.find({ key: 'm-opus' }))?.props.variant).toBe('primary')
    expect((await ui.find({ key: 'reset' }))).toBeDefined()

    // modo agente: o envio vira um agente com o tipo maestro:<modelo>-<esforço>
    await ui.press({ key: 'mode-agent' })
    const r = await $.prompt.submit({ text: 'implementar endpoint POST /users com validação', origin: COMPOSER, wait: false })
    expect(r.drop).toMatch(/agente Opus 5.5 · xhigh/)
    expect(await ui.find({ type: 'Text', text: /tipo maestro:opus-xhigh$/ })).toBeDefined()

    // recolher e abrir
    await ui.press({ key: 'collapse' })
    expect(await ui.find({ key: 'expand' })).toBeDefined()
    await ui.press({ key: 'expand' })
    await ui.press({ key: 'mode-here' })
    await ui.unmount()
  }
})

test('modo nesta conversa: o turno principal roda com o modelo e esforço escolhidos', async ($, on) => {
  mock.store(on)
  on('prompt.edit', ($, e) => ({ text: e.inputText, cursor: e.inputText.length }))
  on('prompt.submit', ($, e) => ({ text: e.text }))
  on('turn.start', ($, e) => ({ turnId: e.turnId }))
  const sent: string[] = []
  on('turn.step', async function* ($, e) {
    sent.push(`${e.model}/${String(e.effort)}`)
    return { turnId: e.turnId, index: e.index, answer: 'ok', toolUses: [], stopReason: 'end_turn', usage: null }
  })

  const task = 'corrigir typo no README'
  await $.prompt.edit({ origin: COMPOSER, text: '', cursor: 0, start: 0, end: 0, inputText: task })
  await $.prompt.submit({ text: task, origin: COMPOSER, wait: false })
  const started = await $.turn.start({ text: task, turnId: 't1' })
  for await (const _ of $.turn.step({ turnId: started.turnId, index: 0, model: 'claude-opus-5-5', effort: 'high', messageCount: 1 })) {
    // consome o stream
  }
  expect(sent[0]).toMatch(/^claude-haiku-5-5\/(low|medium)$/)
})

test('envio do app desktop, sem eventos de edição: ainda classifica e aplica no turno', async ($, on) => {
  mock.store(on)
  on('prompt.submit', ($, e) => ({ text: e.text }))
  on('turn.start', ($, e) => ({ turnId: e.turnId }))
  const sent: string[] = []
  on('turn.step', async function* ($, e) {
    sent.push(`${e.model}/${String(e.effort)}`)
    return { turnId: e.turnId, index: e.index, answer: 'ok', toolUses: [], stopReason: 'end_turn', usage: null }
  })

  const task = 'refatorar a arquitetura do módulo de pagamentos, tem uma race condition intermitente'
  await $.prompt.submit({ text: task, origin: { kind: 'sdk' }, wait: false })
  const started = await $.turn.start({ text: task, turnId: 't2' })
  for await (const _ of $.turn.step({ turnId: started.turnId, index: 0, model: 'claude-sonnet-5-5', effort: 'medium', messageCount: 1 })) {
    // consome o stream
  }
  expect(sent[0]).toMatch(/^claude-(opus-5-5|fable-5-1)\//)
})
