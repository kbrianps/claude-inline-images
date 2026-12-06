import type { On } from 'claude-code'
import { expect, mock, test } from 'claude-code/testing'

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

test('leaves downloads, non-images and failed sends to the engine', async ($, on) => {
  engine(on)
  const cases = [
    { display: 'attach', attachments: [png] },
    { attachments: [{ ...png, path: '/tmp/notes.txt', isImage: false }] },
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

test('leaves a JPEG read whose path is unknown to the engine', async ($, on) => {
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

test('leaves a group whose read is not a picture to the engine', async ($, on) => {
  engine(on)
  const ui = await $.ui.mount(group('image/jpeg'))
  expect(await ui.find({ type: 'Image' })).toBeFalsy()
  await ui.unmount()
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

const call = (id: string, file_path: string, output: unknown = read('image/png').props.output) => ({
  tool_use_id: id,
  tool: 'Read',
  input: { file_path },
  isRunning: false,
  isErrored: false,
  isInterrupted: false,
  output,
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

const SVG_TEXT = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 300 150"><rect width="300" height="150"/></svg>'

// The host the converter talks to: macOS by default, every command succeeding unless `fail`.
const host = (on: On, { sysname = 'Darwin', fail = false, svg = SVG_TEXT, oversized = 0 } = {}) => {
  const runs: string[][] = []
  const writes: string[] = []
  const state = { fail, oversized }
  const clock = mock.clock(on)
  on('ui.log', () => ({ value: undefined }))
  on('session.machine', () => ({ value: { sysname, release: '25.6.0', machine: 'arm64', packageManagers: [], runtimes: [] } }))
  on('process.hookEnv', () => ({ value: { CLAUDE_PLUGIN_DATA: '/data' } }))
  on('process.run', ($, e) => {
    runs.push([...e.argv])
    const failed = state.fail && e.argv[0] !== 'mkdir' && e.argv[0] !== 'rm'
    const stdout = e.argv[1] === '-g' ? '  pixelWidth: 4000\n  pixelHeight: 3000\n' : ''
    return { value: { exitCode: failed ? 1 : 0, stdout, stderr: failed ? 'no' : '', isStdoutTruncated: false, isStderrTruncated: false } }
  })
  // The first `oversized` PNGs read back are over the 2 MiB an Image takes.
  on('fs.read', ($, e) => {
    if (e.as !== 'bytes') return { value: svg }
    const base64 = state.oversized-- > 0 ? TINY_PNG + 'A'.repeat(3_000_000) : TINY_PNG
    return { value: { base64 } }
  })
  on('fs.write', ($, e) => {
    writes.push(e.text)
    return { value: undefined }
  })
  on('fs.stat', () => ({ value: { kind: 'file', size: svg.length, mtimeMs: 1, isLink: false } as const }))
  on('tool.call', () => ({ result: read('image/jpeg').props.output }) as never)
  return Object.assign(runs, { writes, state, clock })
}

// A read made in this session: its tool.call ran here (history raises none).
const made = async ($: { tool: { call: (input: never) => Promise<unknown> } }, ...calls: ReturnType<typeof call>[]) => {
  for (const read of calls) await $.tool.call({ tool: 'Read', file_path: read.input.file_path, tool_use_id: read.tool_use_id } as never)
  return groupOf(...calls)
}

const groupOf = (...calls: ReturnType<typeof call>[]) => {
  const mounted = group('image/png')
  return { ...mounted, props: { ...mounted.props, calls } }
}

const jpegRead = (id: string, file_path: string) => call(id, file_path, read('image/jpeg').props.output)

const svgRead = (id: string, file_path: string) =>
  call(id, file_path, { type: 'text', file: { filePath: file_path, content: SVG_TEXT, numLines: 1, startLine: 1, totalLines: 1 } })

test('converts a JPEG read with sips, shrunk to 1600 px, and draws it', async ($, on) => {
  engine(on)
  const runs = host(on)
  const ui = await $.ui.mount(await made($, jpegRead('j1', '/tmp/photo-1.jpg')))

  expect(await ui.find({ type: 'Image' })).toBeTruthy()
  const convert = runs.find(argv => argv[0] === 'sips' && argv[1] === '-s')
  expect(convert?.slice(0, 7)).toEqual(['sips', '-s', 'format', 'png', '-Z', '1600', '/tmp/photo-1.jpg'])
  expect(runs.at(-1)?.slice(0, 2)).toEqual(['rm', '-rf'])
  await ui.unmount()
})

test('renders a wide SVG read with Quick Look, fitted to its square and cropped', async ($, on) => {
  engine(on)
  const runs = host(on, { svg: '<svg xmlns="http://www.w3.org/2000/svg" width="240" height="120"><rect/></svg>' })
  const ui = await $.ui.mount(await made($, svgRead('s1', '/tmp/logo-1.svg')))

  expect(await ui.find({ type: 'Image' })).toBeTruthy()
  expect(runs.writes[0]).toContain('<svg width="300" height="150" viewBox="0 0 240 120" xmlns=')
  // Laid out at its own 240 x 120, not the 800 px it was rendered at.
  expect((await ui.find({ type: 'Image' }))?.props.columns).toBe(24)
  expect(runs.some(argv => argv[0] === 'qlmanage' && argv.at(-1)?.endsWith('/picture.svg'))).toBe(true)
  const crop = runs.find(argv => argv[0] === 'sips' && argv[1] === '-c')
  expect(crop?.slice(0, 7)).toEqual(['sips', '-c', '400', '800', '--cropOffset', '1', '0'])
  await ui.unmount()
})

test('fits a tall viewBox-only SVG along its height', async ($, on) => {
  engine(on)
  const runs = host(on, { svg: '<svg viewBox="0 0 100 400" xmlns="http://www.w3.org/2000/svg"><rect/></svg>' })
  const ui = await $.ui.mount(await made($, svgRead('s3', '/tmp/tall-3.svg')))

  expect(await ui.find({ type: 'Image' })).toBeTruthy()
  expect(runs.writes[0]).toContain('<svg width="75" height="300" viewBox="0 0 100 400" xmlns=')
  const crop = runs.find(argv => argv[0] === 'sips' && argv[1] === '-c')
  expect(crop?.slice(0, 4)).toEqual(['sips', '-c', '800', '200'])
  await ui.unmount()
})

test('mixes converted and PNG reads in one grid', async ($, on) => {
  engine(on)
  host(on)
  const ui = await $.ui.mount(await made($, call('p2', '/tmp/a-2.png'), jpegRead('j2', '/tmp/b-2.jpg'), svgRead('s2', '/tmp/c-2.svg')))

  expect(await ui.findAll({ type: 'Image' })).toHaveLength(3)
  await ui.unmount()
})

test('leaves other formats to the engine off macOS or when conversion fails', async ($, on) => {
  engine(on)
  const runs = host(on, { sysname: 'Linux' })
  const ui = await $.ui.mount(groupOf(jpegRead('j3', '/tmp/photo-3.jpg')))

  expect(await ui.find({ type: 'Image' })).toBeFalsy()
  expect(runs).toHaveLength(0)
  await ui.unmount()
})

test('leaves a read to the engine when sips fails', async ($, on) => {
  engine(on)
  host(on, { fail: true })
  const ui = await $.ui.mount(groupOf(jpegRead('j4', '/tmp/photo-4.jpg')))

  expect(await ui.find({ type: 'Image' })).toBeFalsy()
  await ui.unmount()
})

test('draws a JPEG Claude sends, converted', async ($, on) => {
  engine(on)
  host(on)
  const ui = await $.ui.mount(result({ attachments: [{ ...png, path: '/tmp/photo-5.jpg' }] }))

  expect(await ui.find({ type: 'Image' })).toBeTruthy()
  expect(await ui.find({ type: 'Text', text: /engine/ })).toBeFalsy()
  await ui.unmount()
})

test('tries a failed conversion again after a pause, not on every redraw', async ($, on) => {
  engine(on)
  const runs = host(on, { fail: true })
  const mounted = await made($, jpegRead('j6', '/tmp/photo-6.jpg'))
  const converts = () => runs.filter(argv => argv[0] === 'sips' && argv[1] === '-g').length

  let ui = await $.ui.mount(mounted)
  expect(await ui.find({ type: 'Image' })).toBeFalsy()
  await ui.unmount()

  runs.state.fail = false
  ui = await $.ui.mount(mounted)
  expect(await ui.find({ type: 'Image' })).toBeFalsy()
  expect(converts()).toBe(1)
  await ui.unmount()

  await runs.clock.advance(5_001)
  ui = await $.ui.mount(mounted)
  expect(await ui.find({ type: 'Image' })).toBeTruthy()
  expect(converts()).toBe(2)
  await ui.unmount()
})

const rowOf = (id: string, file_path: string) => {
  const mounted = row('image/png', true)
  return { ...mounted, requestId: id, props: { ...mounted.props, tool_use_id: id, input: { file_path } } }
}

test('an expanded group draws its pictures side by side after its rows, which draw none', async ($, on) => {
  engine(on)
  const expanded = group('image/png', true)
  const calls = [call('v1', '/tmp/v-one.png'), call('v2', '/tmp/v-two.png'), call('v3', '/tmp/v-three.png')]
  const groupUi = await $.ui.mount({ ...expanded, props: { ...expanded.props, calls } })
  expect(await groupUi.findAll({ type: 'Image' })).toHaveLength(3)
  const links = await groupUi.findAll({ type: 'Link' })
  expect(links.map(link => link.props.label)).toEqual(['v-one.png', 'v-two.png', 'v-three.png'])
  expect((await groupUi.find({ type: 'Text', text: /engine/ }))?.text).toBe('engine')
  await groupUi.unmount()

  for (const [id, path] of [['v1', '/tmp/v-one.png'], ['v2', '/tmp/v-two.png'], ['v3', '/tmp/v-three.png']] as const) {
    const rowUi = await $.ui.mount(rowOf(id, path))
    expect(await rowUi.find({ type: 'Image' })).toBeFalsy()
    expect((await rowUi.find({ type: 'Text', text: /engine/ }))?.text).toBe('engine')
    await rowUi.unmount()
  }
})

test('an expanded group with one read draws it with its full path; its row draws none', async ($, on) => {
  engine(on)
  const expanded = group('image/png', true)
  const groupUi = await $.ui.mount({ ...expanded, props: { ...expanded.props, calls: [call('w1', '/tmp/w-one.png')] } })
  expect(await groupUi.findAll({ type: 'Image' })).toHaveLength(1)
  expect((await groupUi.find({ type: 'Link' }))?.props.label).toBe('/tmp/w-one.png')
  await groupUi.unmount()

  const rowUi = await $.ui.mount(rowOf('w1', '/tmp/w-one.png'))
  expect(await rowUi.find({ type: 'Image' })).toBeFalsy()
  await rowUi.unmount()
})

test('an expanded group owns a read that is still running, so its row never draws it', async ($, on) => {
  engine(on)
  const expanded = group('image/png', true)
  const running = { ...call('x1', '/tmp/x-one.png'), isRunning: true }
  const groupUi = await $.ui.mount({ ...expanded, props: { ...expanded.props, calls: [running] } })
  await groupUi.unmount()

  const rowUi = await $.ui.mount(rowOf('x1', '/tmp/x-one.png'))
  expect(await rowUi.find({ type: 'Image' })).toBeFalsy()
  await rowUi.unmount()
})

test('converts a large photo again at 800 px when 1600 px is over 2 MiB, laid out at its own size', async ($, on) => {
  engine(on)
  const runs = host(on, { oversized: 1 })
  const ui = await $.ui.mount(await made($, jpegRead('j7', '/tmp/photo-7.jpg')))

  const image = await ui.find({ type: 'Image' })
  expect(image).toBeTruthy()
  const shrinks = runs.filter(argv => argv[0] === 'sips' && argv[1] === '-s').map(argv => argv[5])
  expect(shrinks).toEqual(['1600', '800'])
  // 4000 px wide: as wide as the terminal allows (84 columns less the margin), never wider.
  expect(image?.props.columns).toBe(80)
  await ui.unmount()
})

test('converts a read as soon as it has its result, before anything draws it', async ($, on) => {
  const runs = host(on)
  await $.tool.call({ tool: 'Read', file_path: '/tmp/photo-8.jpg' } as never)

  expect(runs.some(argv => argv[0] === 'sips' && argv.includes('/tmp/photo-8.jpg'))).toBe(true)
})

test('leaves a JPEG from a resumed history to the engine, converting nothing', async ($, on) => {
  engine(on)
  const runs = host(on)
  const ui = await $.ui.mount(groupOf(jpegRead('h1', '/tmp/history-1.jpg')))

  expect(await ui.find({ type: 'Image' })).toBeFalsy()
  expect(runs).toHaveLength(0)
  await ui.unmount()
})
