import type { ClientModule } from 'claude-code'

// Cartões dos modelos no app desktop: o bloco inteiro é clicável, acende ao passar
// o mouse e aceita teclado (setas e Enter) depois de um clique.

export type CardData = {
  id: string
  name: string
  color: string
  cost: number
  tagline: string
  fit: number | null
  isSel: boolean
  isSug: boolean
}

export type CardsProps = { cards: CardData[]; cardCells: number; gap: number; strong?: boolean }

type CardsState = { hover: number }

const Cards: ClientModule<CardsProps, CardsState> = (props, surface) => {
  const { Box, Text } = surface.elements
  const hover = surface.state?.hover ?? -1
  const step = props.cardCells + props.gap

  const at = (x: number): number => {
    if (x < 0) return -1
    const i = Math.floor(x / step)
    return i < props.cards.length && x - i * step < props.cardCells ? i : -1
  }
  const pick = (i: number) => {
    const c = props.cards[i]
    if (c) surface.post({ pick: c.id })
  }

  surface.onPointer(ev => {
    if (ev.type === 'leave') {
      if (hover !== -1) surface.setState({ hover: -1 })
      return
    }
    const i = ev.y >= 0 && ev.y < Math.max(1, surface.rows) ? at(ev.x) : -1
    if (ev.type === 'down' && (ev.button === undefined || ev.button === 'left') && i >= 0) pick(i)
    if (i !== hover) surface.setState({ hover: i })
  })

  surface.onKey(ev => {
    const cur = hover >= 0 ? hover : Math.max(0, props.cards.findIndex(c => c.isSel))
    if (ev.key === 'left') surface.setState({ hover: Math.max(0, cur - 1) })
    else if (ev.key === 'right') surface.setState({ hover: Math.min(props.cards.length - 1, cur + 1) })
    else if (ev.key === 'return' || ev.key === ' ') pick(cur)
  })

  const inner = Math.max(6, props.cardCells - 2)
  const clip = (s: string, n: number) => (s.length > n ? s.slice(0, Math.max(1, n - 1)) + '…' : s)

  return (
    <Box flexDirection="row" gap={props.gap}>
      {props.cards.map((c, i) => {
        const hot = hover === i
        // A barra e o percentual precisam caber numa linha: no desktop o traço é mais
        // largo que uma célula, então a barra fica bem mais curta que o cartão.
        const barN = Math.max(3, Math.floor((inner - 7) * 0.6))
        const filled = c.fit === null ? 0 : Math.round((c.fit / 100) * barN)
        return (
          <Box
            key={`tile-${c.id}`}
            flexDirection="column"
            width={props.cardCells}
            paddingX={1}
            backgroundColor={props.strong ? `${c.color}${c.isSel ? '66' : hot ? '40' : '26'}` : `${c.color}${c.isSel ? '33' : hot ? '22' : '0d'}`}
          >
            <Box flexDirection="row">
              <Text color={c.color}>{c.isSel ? '◉ ' : '○ '}</Text>
              <Text bold color={c.isSel || hot || props.strong ? c.color : undefined}>
                {c.name}
              </Text>
              <Box flexGrow={1} />
              <Text dimColor={!props.strong}>{'$'.repeat(c.cost)}</Text>
            </Box>
            {c.fit !== null ? (
              <Box flexDirection="row" gap={1}>
                <Box flexDirection="row">
                  <Text color={c.color}>{'━'.repeat(filled)}</Text>
                  <Text dimColor>{'━'.repeat(barN - filled)}</Text>
                </Box>
                <Text color={c.isSug ? c.color : undefined} dimColor={!c.isSug} bold={c.isSug} wrap="truncate-end">
                  {`${c.fit}%${c.isSug ? '\u00a0★' : ''}`}
                </Text>
              </Box>
            ) : (
              <Text dimColor={!props.strong}>{clip(c.tagline, inner)}</Text>
            )}
          </Box>
        )
      })}
    </Box>
  )
}

export default Cards
