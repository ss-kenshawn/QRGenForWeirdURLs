# QRGenForWeirdURLs

A tiny command-line tool that turns any link into a 512×512 JPEG QR code — including the
"weird" ones most online generators reject or mangle, like `itms-services://` iOS install links.

- No dependencies: the QR encoder and JPEG encoder are built into `qrgen.js`.
- Works with any URI scheme (`https://`, `itms-services://`, `myapp://`, …). Text with no
  scheme is encoded exactly as typed, with a note.

## Requirements

[Node.js](https://nodejs.org/) (tested on v26). Nothing to install.

## Run

```bash
node qrgen.js
```

Then, for each QR code:

1. **Link:** paste the link and press Enter.
2. **Name:** type a file name, or leave it blank for the default `qr_YYYYMMDD_HHMMSS.jpg`.

Repeat as many times as you like. Press Enter on an empty **Link** (or Ctrl+D) to quit.

```text
QR generator — paste a link and press Enter (blank line to quit).

Link: itms-services://?action=download-manifest&url=https://example.com/app.plist
Name (blank for default): beta-build
  Saved /Users/you/Downloads/beta-build.jpg (34.0 KB)

Link:
```

## Where images go

Images are saved in the **folder you run the command from**, not next to the script. To save
somewhere specific, `cd` there first:

```bash
cd ~/Downloads && node /path/to/QRGenForWeirdURLs/qrgen.js
```

## File names

- `.jpg` is added for you (typing `.jpg` yourself is fine — it won't double up).
- Characters that aren't allowed in file names (`/ \ : * ? " < > |`) become `_`.
- Existing files are never overwritten — a duplicate name saves as `name_2.jpg`, `name_3.jpg`, …

## Limits

- Error correction level M; very long links that don't fit a QR code show
  `Link is too long to fit in a QR code.`
- Output is always 512×512 grayscale JPEG.
