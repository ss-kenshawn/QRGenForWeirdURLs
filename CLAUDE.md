# Claude Code Instructions for QRGenForWeirdURLs

## Project Overview

A single-file Node.js CLI (`qrgen.js`) that prompts for a link plus an optional file name and
saves a 512×512 JPEG QR code. Built for URIs that other generators handle badly
(e.g. `itms-services://`). See `README.md` for user-facing usage.

```
QRGenForWeirdURLs/
├── qrgen.js      # everything: QR encoder, JPEG encoder, prompt loop
├── README.md     # what it is + how to run
├── CLAUDE.md     # this file
└── .gitignore    # ignores generated *.jpg
```

## Code Layout (`qrgen.js`)

| Section | What it does |
|---------|--------------|
| Constants (`SIZE`, `BORDER`, `QUALITY`, `SCHEME`) | Output size, quiet zone, JPEG quality, URI-scheme check |
| QR encoder (`makeQr` and helpers) | ISO/IEC 18004, byte mode, ECC level M only, versions 1–40 |
| JPEG encoder (`encodeJpeg`) | Baseline grayscale JPEG |
| `renderQr` | QR matrix → 512×512 pixels → JPEG bytes |
| `cleanName` / `outputPath` | Sanitizes the typed name; falls back to `qr_<timestamp>`; never overwrites (`_2`, `_3`, …) |
| `main` | Prompt loop: Link → Name → save; blank link or EOF quits |

`makeQr`, `renderQr` and `encodeJpeg` are exported for reuse/testing.

## Rules

- **Zero dependencies.** Node built-ins only (`fs`, `path`, `readline`). No `package.json`, no npm.
- **Keep it one file.** Don't split `qrgen.js` into modules.
- **Match the existing style:** `'use strict'`, CommonJS `require`, terse code, comments only
  where the *why* isn't obvious.
- **Input is line-queued, not `rl.question()`.** Pasted or piped input arrives all at once and
  `question()` drops lines; keep the queue in `main`.
- Keep `README.md` in sync when prompts, defaults or output behavior change.

## Testing

No test framework. Pipe input from a scratch folder (images land in the current directory):

```bash
mkdir -p /tmp/qrtest && cd /tmp/qrtest
printf 'https://example.com\nmy-name\nhttps://example.com\n\n' | node /path/to/qrgen.js
file *.jpg   # expect: JPEG image data ... 512x512
```

Cover: custom name, blank name (default), duplicate name, name with `/` or `.jpg`,
input ending mid-prompt (EOF), blank link to quit. Scan one output with a phone to be sure.

## Git

- Generated images are ignored — don't commit `.jpg` files.
- Don't commit without asking; stage and hand over.
