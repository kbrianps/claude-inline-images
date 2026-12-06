# inline-images

A Claude Code mod that draws images right in your terminal, instead of a one-line `[image] file.png` reference.

- **Images Claude reads** show up small under the "Read N files" line, in any session. Several reads in a row sit side by side and wrap to the next row when the terminal runs out of width.
- **Images Claude sends you** (the `SendUserFile` tool, in Remote Control sessions) show up large, with the caption above.

Each image has its path below it as a link (just the file name when several share a row): click it to open the file in your system image viewer.

## Formats

| Format | How |
| --- | --- |
| PNG | drawn as is, everywhere |
| JPEG, GIF (first frame), WebP, HEIC, TIFF, BMP | converted with `sips`, macOS only |
| SVG | rendered with Quick Look (`qlmanage`), macOS only |

The terminal image element takes PNG or raw pixels only, so other formats are converted to a PNG of at most 800 px a side by tools that ship with macOS. Conversions are cached per file and done in a temporary folder under the plugin's data folder, removed right after. On other systems, or when a conversion fails, you get Claude Code's default line.

![Before and after: a PNG Claude reads, drawn inline in Ghostty](assets/demo.gif)

## Install

At the prompt of a Claude Code terminal session:

```
/plugin install inline-images --marketplace kbrianps/claude-inline-images
```

Answer `y` to add the marketplace, then pick a scope (user scope loads it in every session).

From a shell:

```
claude plugin install inline-images --marketplace kbrianps/claude-inline-images
```

Requires Claude Code 2.1.287 or newer (mods support).

## Terminals

| Terminal | Result |
| --- | --- |
| Ghostty | image |
| kitty | image |
| tmux with passthrough (see below) | image |
| iTerm2 3.5+ in fullscreen rendering | image, per the Claude Code docs (not tested yet) |
| tmux without passthrough, GNU screen | `[image] name.png` and the clickable path |
| GNOME Terminal, Ptyxis, VS Code terminal | `[image] name.png` and the clickable path |

The picture uses the kitty graphics protocol. Where the terminal can't draw it, you get the file name and the path, never a broken box.

### tmux

Add to `~/.tmux.conf` and restart tmux:

```
set -g allow-passthrough on
set -g focus-events on
```

## What it does not do

- Formats other than PNG need macOS (see Formats). GIFs are not animated.
- Reads only share a row when Claude Code groups them, that is, when nothing else comes between them.
- PNGs over 2 MiB are drawn from the file path, which needs the terminal to read the file itself: it works in local Ghostty and kitty, not over SSH or inside tmux.
- When a group of reads is expanded (ctrl+o), Claude Code's own rows are shown.
- Desktop app, VS Code extension and mobile are left untouched.
- `SendUserFile` exists only in Remote Control sessions (`claude --remote-control` or `/rc`); reads work everywhere.

## Development

```
claude plugin validate .
claude plugin test .
```

The plugin API this mod uses is early access in Claude Code and may change between releases. Tested with Claude Code 2.1.311.

## License

MIT
