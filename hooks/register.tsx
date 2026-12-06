import type { BuiltinToolResults, ElementTable, EngineInterface, Register } from 'claude-code'

type TOutput = BuiltinToolResults['SendUserFile']
type TReadOutput = BuiltinToolResults['Read']
type TAttachment = TOutput['attachments'][number]
type TSize = { width: number; height: number }
type TPicture = { size: TSize | null; png: string | null }

const READ_PATHS_LIMIT = 200
const MARGIN = 4
// Rows kept free for the prompt and the rows around a picture, so a tall one stays on screen.
const RESERVED_ROWS = 10
const MIN_BOX = 10
// A picture is drawn at its own size, about 10 x 20 pixels to a cell (one pixel to a point on
// macOS), and shrunk only to fit the terminal: never enlarged past its original resolution.
const PIXELS_PER_COLUMN = 10
const FALLBACK_VIEWPORT = { columns: 84, rows: 40 }
const GRID_GAP = 2
const CELL_RATIO = 2
const MAX_READ_BYTES = 4 * 1024 * 1024
const MAX_INLINE_BYTES = 2 * 1024 * 1024
const CACHE_LIMIT = 24
const FALLBACK_SIZE: TSize = { width: 1600, height: 1000 }

const pictures = new Map<string, TPicture>()
const readPaths = new Map<string, string>()

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'

const decodeBase64 = (text: string) => {
  const bytes: number[] = []
  let buffer = 0
  let bits = 0

  for (const char of text) {
    const value = ALPHABET.indexOf(char)
    if (value < 0) continue
    buffer = (buffer << 6) | value
    bits += 6
    if (bits >= 8) {
      bits -= 8
      bytes.push((buffer >> bits) & 0xff)
    }
  }

  return new Uint8Array(bytes)
}

const pngSize = (base64: string): TSize | null => {
  const header = decodeBase64(base64.slice(0, 44))
  const isSignature = header[1] === 0x50 && header[2] === 0x4e && header[3] === 0x47
  if (!isSignature) return null

  const view = new DataView(header.buffer)
  return { width: view.getUint32(16), height: view.getUint32(20) }
}

const isPng = (file: TAttachment) => /\.png$/i.test(file.path)

const isDrawable = (file: TAttachment) =>
  (file.isImage || SVG.test(file.path)) &&
  file.path.startsWith('/') &&
  (isPng(file) || CONVERTIBLE.test(file.path)) &&
  file.pathValidated !== false

const hasError = (file: TAttachment) => Boolean(file.upload_error || file.partial_error)

const cacheKey = (file: TAttachment) => `${file.path}:${file.size}`

const remember = (key: string, picture: TPicture) => {
  pictures.delete(key)
  pictures.set(key, picture)
  if (pictures.size > CACHE_LIMIT) {
    const oldest = pictures.keys().next().value
    if (oldest !== undefined) pictures.delete(oldest)
  }
}

const fileUrl = (path: string) => `file://${path.split('/').map(encodeURIComponent).join('/')}`

type TViewport = { columns: number; rows: number }

const boxFor = ({ width, height }: TSize, viewport?: TViewport) => {
  const { columns: viewportColumns, rows: viewportRows } = viewport ?? FALLBACK_VIEWPORT
  const maxColumns = Math.max(MIN_BOX, viewportColumns - MARGIN)
  const maxRows = Math.max(MIN_BOX, viewportRows - RESERVED_ROWS)
  let columns = Math.min(maxColumns, Math.max(1, Math.round(width / PIXELS_PER_COLUMN)))
  let rows = Math.max(1, Math.round((columns * height) / width / CELL_RATIO))

  if (rows > maxRows) {
    rows = maxRows
    columns = Math.max(1, Math.round((rows * CELL_RATIO * width) / height))
  }

  return { columns: Math.min(columns, 255), rows: Math.min(rows, 255) }
}

type TPng = { base64: string; size: TSize }
type TReadImage = TPng & { path?: string }

// Other formats are turned into a PNG by the host's own tools: sips for raster
// formats, Quick Look for SVG. Both ship with macOS; elsewhere the engine's line stays.
const CONVERTIBLE = /\.(jpe?g|gif|webp|heic|heif|tiff?|bmp|svg)$/i
const SVG = /\.svg$/i
// Converted pictures: rendered at least this sharp, and up to the larger edge while the PNG
// stays under the 2 MiB an Image takes, else at the smaller one.
const CONVERT_EDGE = 800
const CONVERT_LARGE_EDGE = 1600
const CONVERT_TIMEOUT_MS = 15_000
const CONVERT_RETRY_MS = 5_000

// A conversion that gave no picture is tried again once `retryAt` has passed: one that
// fails while a resumed session draws its whole history at once must not stick for good.
type TConversion = { pending: Promise<TPng | null>; retryAt?: number }
const converted = new Map<string, TConversion>()
let sequence = 0

const run = async ($: EngineInterface, argv: string[]) => {
  const { exitCode, stdout, stderr } = await $.process.run(argv, { timeoutMs: CONVERT_TIMEOUT_MS })
  if (exitCode !== 0) throw new Error(`${argv[0]} exited ${exitCode}: ${stderr.trim().slice(0, 200)}`)
  return stdout
}

// Quick Look lays an SVG out at its own CSS size on a 300 px square, top left, clipping
// what overflows, and scales that square to the thumbnail.
const QUICK_LOOK_SQUARE = 300

// The SVG with its root sized to fill the square along its longer side, and its aspect
// (width over height, from absolute width/height, else the viewBox); null when it has neither.
const fitSvg = (text: string): { svg: string; aspect: number; size: TSize } | null => {
  const match = /<svg\b[^>]*>/i.exec(text)
  if (!match) return null

  const tag = match[0]
  const attr = (name: string) => new RegExp(`\\s${name}\\s*=\\s*["']([^"']*)["']`, 'i').exec(tag)?.[1]?.trim()
  const length = (value?: string) => (value && /^[\d.]+(px)?$/.test(value) ? parseFloat(value) : 0)
  const width = length(attr('width'))
  const height = length(attr('height'))
  const [, , boxWidth = 0, boxHeight = 0] = (attr('viewBox') ?? '').split(/[\s,]+/).map(Number)

  const hasSize = width > 0 && height > 0
  const hasBox = boxWidth > 0 && boxHeight > 0
  if (!hasSize && !hasBox) return null

  const aspect = hasSize ? width / height : boxWidth / boxHeight
  const viewBox = hasBox ? attr('viewBox') : `0 0 ${width} ${height}`
  const [fitWidth, fitHeight] =
    aspect >= 1 ? [QUICK_LOOK_SQUARE, QUICK_LOOK_SQUARE / aspect] : [QUICK_LOOK_SQUARE * aspect, QUICK_LOOK_SQUARE]
  const sized = tag
    .replace(/\s(width|height|viewBox)\s*=\s*("[^"]*"|'[^']*')/gi, '')
    .replace(/^<svg\b/i, `<svg width="${fitWidth}" height="${fitHeight}" viewBox="${viewBox}"`)

  const size = hasSize ? { width, height } : { width: boxWidth, height: boxHeight }
  return { svg: text.slice(0, match.index) + sized + text.slice(match.index + tag.length), aspect, size }
}

const convertToPng = async ($: EngineInterface, path: string): Promise<TPng | null> => {
  if ((await $.session.machine()).sysname !== 'Darwin') return null

  const { CLAUDE_PLUGIN_DATA: data } = await $.process.hookEnv()
  const dir = `${data}/convert/${Date.now()}-${++sequence}`
  const out = `${dir}/out.png`
  await run($, ['mkdir', '-p', dir])

  try {
    // Draws the picture at `edge` pixels on its longer side into `out`; answers its
    // original size, which the layout sizes it by.
    let render: (edge: number) => Promise<void>
    let size: TSize
    let longest: number

    if (SVG.test(path)) {
      const fitted = fitSvg(await $.fs.read(path))
      if (!fitted) return null

      const source = `${dir}/picture.svg`
      await $.fs.write(source, fitted.svg)
      const { aspect } = fitted
      size = fitted.size
      // A vector draws sharp at any size: twice its own, for high-density screens.
      longest = 2 * Math.max(size.width, size.height)
      render = async edge => {
        await run($, ['qlmanage', '-t', '-s', String(edge), '-o', dir, source])
        // Cut the picture out of the white square, from the top left. sips centres a crop
        // whose offsets are both 0, hence the 1 (one row of pixels).
        const rows = aspect >= 1 ? Math.round(edge / aspect) : edge
        const columns = aspect >= 1 ? edge : Math.round(edge * aspect)
        await run($, ['sips', '-c', String(Math.max(1, rows)), String(Math.max(1, columns)), '--cropOffset', '1', '0', `${source}.png`, '--out', out])
      }
    } else {
      const probe = await run($, ['sips', '-g', 'pixelWidth', '-g', 'pixelHeight', path])
      const [width = 0, height = 0] = [/pixelWidth: (\d+)/, /pixelHeight: (\d+)/].map(pattern => Number(pattern.exec(probe)?.[1] ?? 0))
      if (width <= 0 || height <= 0) return null

      size = { width, height }
      longest = Math.max(width, height)
      render = async edge => {
        const shrink = edge < longest ? ['-Z', String(edge)] : []
        await run($, ['sips', '-s', 'format', 'png', ...shrink, path, '--out', out])
      }
    }

    // Never past the original's own pixels (a vector's: twice its size), at least
    // CONVERT_EDGE for a vector, at most CONVERT_LARGE_EDGE.
    const minimum = SVG.test(path) ? CONVERT_EDGE : 1
    const large = Math.round(Math.min(CONVERT_LARGE_EDGE, Math.max(minimum, longest)))
    for (const edge of new Set([large, Math.min(large, CONVERT_EDGE)])) {
      await render(edge)
      const { base64 } = await $.fs.read(out, { as: 'bytes' })
      if (pngSize(base64) && (base64.length * 3) / 4 <= MAX_INLINE_BYTES) return { base64, size }
    }
    return null
  } finally {
    await $.process.run(['rm', '-rf', dir])
  }
}

// One conversion per file version, shared by every render that asks while it runs.
// A conversion started by a drawing whose dispatch was abandoned (a newer drawing replaced
// it) is cut off with it: forgotten, not kept as a failure, so the next drawing starts over.
const pngOf = async ($: EngineInterface, path: string, key: string, signal?: AbortSignal) => {
  const known = converted.get(key)
  if (known && (known.retryAt === undefined || (await $.clock.now()) < known.retryAt)) return known.pending

  const conversion: TConversion = {
    pending: convertToPng($, path)
      .catch(error => {
        $.ui.log(`inline-images: could not convert ${path}: ${error}`, { to: 'debug' })
        return null
      })
      .then(async picture => {
        if (picture) return picture
        if (signal?.aborted) {
          if (converted.get(key) === conversion) converted.delete(key)
        } else {
          conversion.retryAt = (await $.clock.now()) + CONVERT_RETRY_MS
        }
        return null
      }),
  }
  converted.delete(key)
  converted.set(key, conversion)
  if (converted.size > CACHE_LIMIT) {
    const oldest = converted.keys().next().value
    if (oldest !== undefined) converted.delete(oldest)
  }

  return conversion.pending
}

const readImage = (output: unknown, path?: string): TReadImage | null => {
  const read = output as TReadOutput | undefined
  if (!read || read.type !== 'image' || read.file.type !== 'image/png') return null

  const { base64, dimensions } = read.file
  if ((base64.length * 3) / 4 > MAX_INLINE_BYTES) return null

  const width = dimensions?.originalWidth ?? dimensions?.displayWidth
  const height = dimensions?.originalHeight ?? dimensions?.displayHeight
  const size = width && height ? { width, height } : pngSize(base64)

  return size ? { base64, size, path } : null
}

// A PNG read as is; a JPEG, GIF or WebP read, or an SVG read as text, converted from its file,
// but only for a read made in this session (`isLive`): history a resumed session draws again
// keeps Claude Code's line for those, so resuming never runs a conversion.
const readPicture = async (
  $: EngineInterface,
  output: unknown,
  path: string | undefined,
  isLive: boolean,
  signal?: AbortSignal,
): Promise<TReadImage | null> => {
  const png = readImage(output, path)
  if (png || !isLive || !path?.startsWith('/') || !CONVERTIBLE.test(path)) return png

  const read = output as TReadOutput | undefined
  let key: string
  if (read?.type === 'image') {
    key = `${path}:${read.file.originalSize}`
  } else if (read?.type === 'text' && SVG.test(path)) {
    const stat = await $.fs.stat(path).catch(() => null)
    if (!stat) return null
    key = `${path}:${stat.mtimeMs}:${stat.size}`
  } else {
    return null
  }

  const picture = await pngOf($, path, key, signal)
  return picture ? { ...picture, path } : null
}

// Several reads sit side by side and wrap to the next row when the terminal runs out of
// columns; each tile is labelled with its file name only. A lone read keeps its full path.
const pictureGrid = ({ Box, Text, Image, Link }: ElementTable<'terminal'>, images: TReadImage[], viewport?: TViewport) => {
  const isGrid = images.length > 1

  return (
    <Box flexDirection="row" flexWrap="wrap" alignItems="flex-start" columnGap={GRID_GAP} rowGap={1} marginLeft={2}>
      {images.map((image, index) => {
        const box = boxFor(image.size, viewport)
        const name = image.path?.split('/').pop() ?? 'image.png'

        return (
          <Box key={`${index}:${image.path ?? ''}`} flexDirection="column" gap={1} width={isGrid ? box.columns : undefined}>
            <Image source={{ png: image.base64 }} columns={box.columns} rows={box.rows} alt={`[image] ${name}`} />
            {image.path ? (
              <Text dimColor wrap={isGrid ? 'truncate-middle' : undefined}>
                <Link href={fileUrl(image.path)} label={isGrid ? name : image.path} />
              </Text>
            ) : null}
          </Box>
        )
      })}
    </Box>
  )
}

// An expanded group draws each call as a ToolUse row, and Claude Code redraws those rows
// on their own schedule, often before the group has seen them. So the group draws its
// pictures itself, after its rows, and a read the group owns draws none under its row.
// A read is owned from its tool.call on (it runs before its row is first drawn) and from
// any group drawing that holds it (a resumed session's history raises no tool.call).
const groupedReads = new Set<string>()

const ownRead = (id: string) => {
  groupedReads.delete(id)
  groupedReads.add(id)
  if (groupedReads.size > READ_PATHS_LIMIT) {
    const oldest = groupedReads.values().next().value
    if (oldest !== undefined) groupedReads.delete(oldest)
  }
}

export const register: Register = on => {
  on('ui.render', { component: 'ToolGroup' }, async ($, e, next) => {
    if (e.surface !== 'terminal') return next(e)
    if (e.props.isExpanded) {
      for (const call of e.props.calls) if (call.tool === 'Read' && call.tool_use_id) ownRead(call.tool_use_id)
    }

    const reads = await Promise.all(
      e.props.calls.map(async call => {
        if (call.tool !== 'Read' || call.isRunning || call.isErrored || call.isInterrupted) return null
        const path = (call.input as { file_path?: string } | undefined)?.file_path
        const isLive = call.tool_use_id !== undefined && readPaths.has(call.tool_use_id)
        const image = await readPicture($, call.output, path, isLive, next.signal)
        return image ? { id: call.tool_use_id, image } : null
      }),
    )
    const drawn = reads.filter(read => read !== null)
    if (drawn.length === 0) return next(e)

    const images = drawn.map(read => read.image)
    // Collapsed, next(e) is the count line; expanded, it is the group's rows.
    const line = await next(e)
    const elements = $.ui.resolve(e)
    const { Box } = elements

    return (
      <Box flexDirection="column" gap={1}>
        {line}
        {pictureGrid(elements, images, e.viewport)}
      </Box>
    )
  })

  // An expanded group (--verbose, or ctrl+o outside fullscreen) draws each call as its own
  // ToolUse row with the result inline, and no ToolResult is raised for it. A read a group
  // owns is drawn by that group, after its rows; any other expanded read row gets its picture
  // under it. Collapsed groups and standalone results are handled above and below.
  on('ui.render', { component: 'ToolUse' }, async ($, e, next) => {
    const { tool, isExpanded, isRunning, isErrored, isInterrupted } = e.props
    if (e.surface !== 'terminal' || tool !== 'Read' || !isExpanded || isRunning || isErrored || isInterrupted) {
      return next(e)
    }

    // The group draws this read's picture, after its rows.
    if (groupedReads.has(e.props.tool_use_id)) return next(e)

    const path = (e.props.input as { file_path?: string } | undefined)?.file_path
    const image = await readPicture($, e.props.output, path, readPaths.has(e.props.tool_use_id), next.signal)
    if (!image) return next(e)

    const row = await next(e)
    const box = boxFor(image.size, e.viewport)
    const name = path?.split('/').pop() ?? 'image.png'
    const { Box, Text, Image, Link } = $.ui.resolve(e)

    return (
      <Box flexDirection="column" gap={1}>
        {row}
        <Box flexDirection="column" gap={1} marginLeft={2}>
          <Image source={{ png: image.base64 }} columns={box.columns} rows={box.rows} alt={`[image] ${name}`} />
          {path ? (
            <Text dimColor>
              <Link href={fileUrl(path)} label={path} />
            </Text>
          ) : null}
        </Box>
      </Box>
    )
  })

  on('tool.call', { tool: 'Read' }, async ($, e, next) => {
    ownRead(e.tool_use_id)
    readPaths.set(e.tool_use_id, e.file_path)
    if (readPaths.size > READ_PATHS_LIMIT) {
      const oldest = readPaths.keys().next().value
      if (oldest !== undefined) readPaths.delete(oldest)
    }

    // Convert as soon as the read has its result, in this call's dispatch, which no redraw
    // abandons: the picture is cached before its group is first drawn.
    const answer = await next(e)
    if (answer.result !== undefined) await readPicture($, answer.result, e.file_path, true)
    return answer
  }).catch(($, e, next) => next(e))

  on('ui.render', { component: 'ToolResult' }, async ($, e, next) => {
    if (e.surface !== 'terminal' || e.props.tool !== 'Read' || e.props.isErrored) {
      return next(e)
    }

    const path = readPaths.get(e.props.tool_use_id)
    const image = await readPicture($, e.props.output, path, path !== undefined, next.signal)
    if (!image) return next(e)

    const box = boxFor(image.size, e.viewport)
    const name = path?.split('/').pop() ?? 'image.png'
    const { Box, Text, Image, Link } = $.ui.resolve(e)

    return (
      <Box flexDirection="column" gap={1} marginBottom={1}>
        <Image source={{ png: image.base64 }} columns={box.columns} rows={box.rows} alt={`[image] ${name}`} />
        {path ? (
          <Text dimColor>
            <Link href={fileUrl(path)} label={path} />
          </Text>
        ) : null}
      </Box>
    )
  })

  on('ui.render', { component: 'ToolResult' }, async ($, e, next) => {
    if (e.surface !== 'terminal' || e.props.tool !== 'SendUserFile' || e.props.isErrored) {
      return next(e)
    }

    const output = e.props.output as TOutput | undefined
    const attachments = output?.attachments ?? []
    if (!output || output.display === 'attach' || attachments.some(hasError)) return next(e)

    const candidates = attachments.filter(isDrawable)
    if (candidates.length === 0) return next(e)

    for (const image of candidates) {
      const key = cacheKey(image)
      if (pictures.has(key)) continue

      if (!isPng(image)) {
        // Only a picture is kept: a failed conversion is left to pngOf's retry.
        const picture = await pngOf($, image.path, key)
        if (picture) remember(key, { size: picture.size, png: picture.base64 })
        continue
      }

      const original = image.scaled
        ? { width: image.scaled.original_width, height: image.scaled.original_height }
        : null

      if (image.size > MAX_READ_BYTES) {
        remember(key, { size: original, png: null })
        continue
      }

      try {
        const { base64 } = await $.fs.read(image.path, { as: 'bytes' })
        const size = pngSize(base64)
        const png = size && image.size <= MAX_INLINE_BYTES ? base64 : null
        remember(key, { size: size ?? original, png })
      } catch {
        remember(key, { size: original, png: null })
      }
    }

    // A PNG too large to hold is drawn from its path; a converted format only from its PNG.
    const images = candidates.filter(image => isPng(image) || pictures.get(cacheKey(image))?.png)
    if (images.length === 0) return next(e)

    const others = attachments.filter(file => !images.includes(file))
    const { Box, Text, Image, Link } = $.ui.resolve(e)

    return (
      <Box flexDirection="column" gap={1} marginTop={1} marginBottom={1}>
        {output.caption ? <Text dimColor>{output.caption}</Text> : null}
        {images.map(image => {
          const picture = pictures.get(cacheKey(image))
          const box = boxFor(picture?.size ?? FALLBACK_SIZE, e.viewport)
          const name = image.path.split('/').pop() ?? image.path

          return (
            <Box key={image.path} flexDirection="column" gap={1}>
              <Image
                source={
                  picture?.png
                    ? { png: picture.png }
                    : { file: image.path, format: 'png', generation: image.size }
                }
                columns={box.columns}
                rows={box.rows}
                alt={`[image] ${name}`}
              />
              <Text dimColor>
                <Link href={fileUrl(image.path)} label={image.path} />
              </Text>
            </Box>
          )
        })}
        {others.map(file => (
          <Text key={file.path} dimColor>
            {file.path}
          </Text>
        ))}
      </Box>
    )
  })
}
