import type { On } from 'claude-code'
import { expect, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'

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

const readAt = (id: string) => {
  const mounted = read('image/png')
  return { ...mounted, requestId: id, props: { ...mounted.props, tool_use_id: id } } as const
}

const viewer = (surface: 'terminal' | 'desktop' = 'desktop') =>
  ({
    plugin: 'inline-images',
    component: 'Pane',
    requestId: 'image-viewer',
    surface,
    props: {
      title: 'Image',
      isFocused: true,
      bodyColumns: 120,
      placement: 'full',
      scroll: { offset: 0, bodyRows: 40 },
      view: {},
    },
  }) as const

const readTwo = async ($: Engine, on: On) => {
  engine(on)
  on('tool.call', () => ({ result: {} }))
  for (const [id, path] of [['toolu_a', '/tmp/a.png'], ['toolu_b', '/tmp/b.png']] as const) {
    await $.tool.call({ tool: 'Read', tool_use_id: id, file_path: path })
    const ui = await $.ui.mount(readAt(id))
    await ui.unmount()
  }
}

test('a click on an image opens the viewer full screen', async ($, on) => {
  const opened: unknown[] = []
  on('ui.open', (_, e) => {
    opened.push(e)
    return { value: { isPlaced: true } }
  })
  await readTwo($, on)
  const ui = await $.ui.mount(readAt('toolu_a'))

  await $.ui.press({ plugin: 'inline-images', key: 'view:read:/tmp/a.png:' + TINY_PNG.length })
  expect(opened).toEqual([
    expect.objectContaining({ id: 'image-viewer', placement: 'full', focus: true, closeOnEscape: true }),
  ])
  await ui.unmount()
})

test('the viewer pages through the images with Next and Previous', async ($, on) => {
  on('ui.open', () => ({ value: { isPlaced: true } }))
  await readTwo($, on)
  const thumb = await $.ui.mount(readAt('toolu_a'))
  await $.ui.press({ plugin: 'inline-images', key: 'view:read:/tmp/a.png:' + TINY_PNG.length })
  await thumb.unmount()

  const ui = await $.ui.mount(viewer())
  expect((await ui.find({ type: 'Text', text: /\/ 2/ }))?.text).toBe('1 / 2  a.png')

  await $.ui.press({ plugin: 'inline-images', key: 'next' })
  expect((await ui.find({ type: 'Text', text: /\/ 2/ }))?.text).toBe('2 / 2  b.png')

  await $.ui.press({ plugin: 'inline-images', key: 'next' })
  expect((await ui.find({ type: 'Text', text: /\/ 2/ }))?.text).toBe('2 / 2  b.png')

  await $.ui.press({ plugin: 'inline-images', key: 'previous' })
  expect((await ui.find({ type: 'Text', text: /\/ 2/ }))?.text).toBe('1 / 2  a.png')
  await ui.unmount()
})

test('the arrow keys page the viewer', async ($, on) => {
  on('ui.open', () => ({ value: { isPlaced: true } }))
  await readTwo($, on)
  const thumb = await $.ui.mount(readAt('toolu_a'))
  await $.ui.press({ plugin: 'inline-images', key: 'view:read:/tmp/a.png:' + TINY_PNG.length })
  await thumb.unmount()

  const ui = await $.ui.mount(viewer('terminal'))
  expect((await ui.find({ type: 'Text', text: /\/ 2/, in: 'keys' }))?.text).toBe('1 / 2  a.png')

  await ui.key({ key: 'right' })
  expect((await ui.find({ type: 'Text', text: /\/ 2/, in: 'keys' }))?.text).toBe('2 / 2  b.png')

  await ui.key({ key: 'left' })
  expect((await ui.find({ type: 'Text', text: /\/ 2/, in: 'keys' }))?.text).toBe('1 / 2  a.png')
  await ui.unmount()
})
