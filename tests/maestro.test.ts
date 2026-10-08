import { expect, test } from 'claude-code/testing'

import { recommend } from '../hooks/recommend'

const PANE = {
  component: 'Pane' as const,
  requestId: 'maestro',
  props: {
    title: 'Maestro',
    isFocused: true,
    bodyColumns: 96,
    placement: 'dock' as const,
    scroll: { offset: 0, bodyRows: 40 },
    view: {},
  },
  viewport: { columns: 120, rows: 44 },
}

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

test('painel sugere, aceita troca manual e despacha com o tipo de agente certo', async ($, on) => {
  // Tarefas com NEGAR são recusadas com o tipo pedido no motivo, para o teste ler na tela.
  on('agent.spawn', ($, e) =>
    e.prompt.includes('NEGAR') ? { deny: `tipo ${String((e as unknown as Record<string, unknown>).subagent_type ?? e.subagentType)}` } : { model: 'claude-opus-5-5', agentId: 'a1' },
  )

  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ plugin: 'maestro', surface, ...PANE })

    await ui.input({ key: 'task', text: 'implementar endpoint POST /users com validação', kind: 'change' })
    expect((await ui.find({ key: 'm-sonnet' }))?.props.variant).toBe('primary')
    expect((await ui.find({ key: 'run' }))?.props.label).toBe('Executar com Sonnet 5.5 · medium')

    await ui.press({ key: 'm-opus' })
    expect((await ui.find({ key: 'm-opus' }))?.props.variant).toBe('primary')
    await ui.press({ key: 'e-xhigh' })
    expect((await ui.find({ key: 'run' }))?.props.label).toBe('Executar com Opus 5.5 · xhigh')

    if ((await ui.find({ key: 'iso' }))?.props.label === 'Worktree isolada: não') await ui.press({ key: 'iso' })
    await ui.press({ key: 'run' })
    expect(await ui.find({ type: 'Text', text: /implementar endpoint POST/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: '↳ pensando…' })).toBeDefined()

    const row = (await ui.findAll({ type: 'Button' })).find(b => String(b.key).startsWith('v-'))
    await ui.press({ key: String(row?.key) })
    expect(await ui.find({ type: 'Text', text: /esforço xhigh · worktree/ })).toBeDefined()
    expect(await ui.find({ key: 'stop' })).toBeDefined()
    await ui.press({ key: 'back' })

    // a worktree continua ligada; a escolha vai para o tipo de agente maestro:<modelo>-<esforço>[-wt]
    await ui.input({ key: 'task', text: 'corrigir typo no README NEGAR', kind: 'change' })
    expect((await ui.find({ key: 'm-haiku' }))?.props.variant).toBe('primary')
    await ui.input({ key: 'task', text: 'corrigir typo no README NEGAR' })
    expect(await ui.find({ type: 'Text', text: /tipo maestro:haiku-(low|medium)-wt$/ })).toBeDefined()

    await ui.unmount()
  }
})
