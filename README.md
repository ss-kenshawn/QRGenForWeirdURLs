# QRGenForWeirdURLs

A tiny command-line tool that turns any link into a 512×512 JPEG QR code (with an optional text label underneath) — including the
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
3. **Label:** type text to print under the QR code, or leave it blank for none.

Repeat as many times as you like. Press Enter on an empty **Link** (or Ctrl+D) to quit.

```text
QR generator — paste a link and press Enter (blank line to quit).

Link: itms-services://?action=download-manifest&url=https://example.com/app.plist
Name (blank for default): beta-build
Label (blank for none): Beta build 1.2.3 (iOS)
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

## Labels

- The image stays 512×512: the QR code shrinks to make room, and the label is drawn centered
  under it, below the white margin scanners need, so it doesn't affect scanning.
- Text shrinks and wraps to fit: up to ~26 characters per line at the largest size, down to
  ~40 per line at the smallest. Longer labels mean a smaller QR code.
- The QR code's squares are never shrunk below 2 px. If the label would need that, you get
  `Label is too long to fit with this link — shorten the label.` In practice that's only
  near the limits: ~240 characters with the longest possible link, ~800 with a short one.
- Only basic Latin letters, digits and symbols (ASCII) can be drawn; anything else (accents,
  Chinese, emoji, …) shows as `?`, and the tool prints a note when that happens.

## Limits

- The white margin around the code is 2 squares wide, half the official minimum, to give the
  code more room. Phones scan it fine on a light background; on a dark slide or page, put it on
  a white box first.
- Error correction level M; very long links that don't fit a QR code show
  `Link is too long to fit in a QR code.`
- Output is always 512×512 grayscale JPEG.
