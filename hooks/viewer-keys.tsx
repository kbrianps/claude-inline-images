import type { ClientModule } from 'claude-code'

type TProps = { label: string }

const PREVIOUS = new Set(['left', 'h', 'k', 'up', 'pageup'])
const NEXT = new Set(['right', 'l', 'j', 'down', 'pagedown', ' '])

// Arrow keys never reach a Button, only a Client that has the focus.
const ViewerKeys: ClientModule<TProps, true> = (props, surface) => {
  if (surface.state === undefined) {
    surface.onKey(({ key }) => {
      if (PREVIOUS.has(key)) surface.post({ move: -1 })
      else if (NEXT.has(key)) surface.post({ move: 1 })
      else if (key === 'q') surface.post({ close: true })
    })
    surface.setState(true)
  }

  const { Text } = surface.elements
  return <Text dimColor>{props.label}</Text>
}

export default ViewerKeys
