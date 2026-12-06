import type { On } from 'claude-code'
import { expect, test } from 'claude-code/testing'

const result = (output: unknown, surface: 'terminal' | 'desktop' = 'terminal') =>
  ({
    plugin: 'inline-images',
    component: 'ToolResult',
    requestId: 'toolu_1',
    surface,
    props: { tool_use_id: 'toolu_1', tool: 'SendUserFile', output, isErrored: false },
  }) as const

const png = {
  path: '/tmp/shot #1.png',
  size: 1234,
  isImage: true,
  scaled: { width: 800, height: 500, original_width: 1600, original_height: 1000 },
}

const engine = (on: On) =>
  on('ui.render', ($, e) => {
    const { Text } = $.ui.resolve(e)
    return <Text>engine</Text>
  })

test('draws a PNG inline in the terminal with its path below', async ($, on) => {
  engine(on)
  const ui = await $.ui.mount(result({ caption: 'Before and after', attachments: [png] }))

  expect(await ui.find({ type: 'Image' })).toBeTruthy()
  expect((await ui.find({ type: 'Text', text: /Before and after/ }))?.text).toBe('Before and after')
  expect(await ui.find({ type: 'Text', text: /engine/ })).toBeFalsy()
  await ui.unmount()
})

test('leaves every other surface to the engine', async ($, on) => {
  engine(on)
  const ui = await $.ui.mount(result({ attachments: [png] }, 'desktop'))

  expect((await ui.find({ type: 'Text', text: /engine/ }))?.text).toBe('engine')
  await ui.unmount()
})

test('leaves downloads, other formats and failed sends to the engine', async ($, on) => {
  engine(on)
  const cases = [
    { display: 'attach', attachments: [png] },
    { attachments: [{ ...png, path: '/tmp/photo.jpg' }] },
    { attachments: [{ ...png, upload_error: 'too large' }] },
  ]

  for (const output of cases) {
    const ui = await $.ui.mount(result(output))
    expect((await ui.find({ type: 'Text', text: /engine/ }))?.text).toBe('engine')
    await ui.unmount()
  }
})

const TINY_PNG =
  'iVBORw0KGgoAAAANSUhEUgAAAAQAAAACCAIAAADwyuo0AAAAEElEQVR4nGP4z8AARwzIHABvqgf5gNwAKAAAAABJRU5ErkJggg=='

const read = (type: string) =>
  ({
    plugin: 'inline-images',
    component: 'ToolResult',
    requestId: 'toolu_2',
    surface: 'terminal',
    props: {
      tool_use_id: 'toolu_2',
      tool: 'Read',
      isErrored: false,
      output: {
        type: 'image',
        file: { base64: TINY_PNG, type, originalSize: 95, dimensions: { originalWidth: 4, originalHeight: 2 } },
      },
    },
  }) as const

test('draws a PNG that Claude read, in any session', async ($, on) => {
  engine(on)
  const ui = await $.ui.mount(read('image/png'))

  expect(await ui.find({ type: 'Image' })).toBeTruthy()
  expect(await ui.find({ type: 'Text', text: /engine/ })).toBeFalsy()
  await ui.unmount()
})

test('leaves a JPEG that Claude read to the engine', async ($, on) => {
  engine(on)
  const ui = await $.ui.mount(read('image/jpeg'))

  expect((await ui.find({ type: 'Text', text: /engine/ }))?.text).toBe('engine')
  await ui.unmount()
})

const group = (type: string, isExpanded = false) =>
  ({
    plugin: 'inline-images',
    component: 'ToolGroup',
    requestId: 'group_1',
    surface: 'terminal',
    props: {
      isActive: false,
      isExpanded,
      calls: [
        {
          tool_use_id: 'toolu_3',
          tool: 'Read',
          input: { file_path: '/tmp/test.png' },
          isRunning: false,
          isErrored: false,
          isInterrupted: false,
          output: read(type).props.output,
        },
      ],
    },
  }) as const

test('keeps the grouped Read line and draws the PNG under it', async ($, on) => {
  engine(on)
  const ui = await $.ui.mount(group('image/png'))

  expect(await ui.find({ type: 'Image' })).toBeTruthy()
  expect((await ui.find({ type: 'Text', text: /engine/ }))?.text).toBe('engine')
  await ui.unmount()
})

test('leaves an expanded group and a JPEG read to the engine', async ($, on) => {
  engine(on)
  for (const mounted of [group('image/png', true), group('image/jpeg')]) {
    const ui = await $.ui.mount(mounted)
    expect(await ui.find({ type: 'Image' })).toBeFalsy()
    await ui.unmount()
  }
})

const row = (type: string, isExpanded: boolean) =>
  ({
    plugin: 'inline-images',
    component: 'ToolUse',
    requestId: 'toolu_4',
    surface: 'terminal',
    props: {
      tool_use_id: 'toolu_4',
      tool: 'Read',
      input: { file_path: '/tmp/test.png' },
      isRunning: false,
      isErrored: false,
      isInterrupted: false,
      isExpanded,
      output: read(type).props.output,
    },
  }) as const

test('draws a PNG under a Read row of an expanded group (--verbose)', async ($, on) => {
  engine(on)
  const ui = await $.ui.mount(row('image/png', true))

  expect(await ui.find({ type: 'Image' })).toBeTruthy()
  expect((await ui.find({ type: 'Text', text: /engine/ }))?.text).toBe('engine')
  await ui.unmount()
})

test('leaves a collapsed Read row and a JPEG row to the engine', async ($, on) => {
  engine(on)
  for (const mounted of [row('image/png', false), row('image/jpeg', true)]) {
    const ui = await $.ui.mount(mounted)
    expect(await ui.find({ type: 'Image' })).toBeFalsy()
    await ui.unmount()
  }
})

const call = (id: string, file_path: string) => ({
  tool_use_id: id,
  tool: 'Read',
  input: { file_path },
  isRunning: false,
  isErrored: false,
  isInterrupted: false,
  output: read('image/png').props.output,
})

test('lays several reads of one group side by side, each labelled by file name', async ($, on) => {
  engine(on)
  const mounted = group('image/png')
  const ui = await $.ui.mount({
    ...mounted,
    props: { ...mounted.props, calls: [call('a', '/tmp/one.png'), call('b', '/tmp/two.png'), call('c', '/tmp/three.png')] },
  })

  expect(await ui.findAll({ type: 'Image' })).toHaveLength(3)
  const boxes = await ui.findAll({ type: 'Box' })
  expect(boxes.some(box => box.props.flexWrap === 'wrap' && box.props.flexDirection === 'row')).toBe(true)
  const links = await ui.findAll({ type: 'Link' })
  expect(links.map(link => link.props.label)).toEqual(['one.png', 'two.png', 'three.png'])
  await ui.unmount()
})

test('keeps the full path under a lone read', async ($, on) => {
  engine(on)
  const ui = await $.ui.mount(group('image/png'))

  expect((await ui.find({ type: 'Link' }))?.props.label).toBe('/tmp/test.png')
  await ui.unmount()
})
