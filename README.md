# Shelf — Read It Later

**A free, private, open-source home for everything you want to read later.**
Pocket shut down in 2025. Shelf is a simple replacement that keeps your library **on your own device** — no account, no server, no tracking.

## Features
- **One-click save**: toolbar button, right-click menu, or <kbd>Alt</kbd>+<kbd>Shift</kbd>+<kbd>S</kbd>
- **Clean reader view**: serif / sans / readability font, light / sepia / dark, adjustable size and width
- **Works offline**: article text is stored locally when you save
- **Highlights**: select text → *Highlight*; see them all in one place and export them to Markdown
- **Listen**: read any article aloud with your browser's text-to-speech
- **On-device AI summary** ✨ using Chrome's built-in Summarizer, where it's available (nothing leaves your computer)
- **Tags, favorites, archive, full-text search**, reading progress, sorting by reading time
- **Import** from Pocket (CSV/HTML), Omnivore (JSON), Instapaper (CSV), browser bookmarks, or plain URL lists
- **Export** everything as JSON backup, Markdown, CSV or bookmarks HTML — your data is yours

## Install (development)
1. Download or clone this repository.
2. Open `chrome://extensions` and switch on **Developer mode**.
3. Click **Load unpacked** and select this folder.
4. Pin Shelf to the toolbar and save your first article.

## Coming from Pocket?
Pocket deleted user data in late 2025. If you still have your export (`part_000000.csv` or `ril_export.html`), open **Shelf → Import, export & settings** and drop it in. Then click **Download article text** to make your old saves readable offline.

## Project structure
| File | Purpose |
|---|---|
| `manifest.json` | Manifest V3 config |
| `background.js` | Service worker: save, context menus, shortcut, badge |
| `extractor.js` | Dependency-free article extractor (allow-list sanitising) |
| `db.js` | IndexedDB storage |
| `popup.*` | Toolbar popup (save + tag) |
| `library.*` | Library, highlights and settings |
| `reader.js` | Reader view, highlights, text-to-speech, AI summary |
| `io.js` | Import / export parsers |
| `tests/` | Node tests for the parsers |

## Development
- Parser tests: `node --test tests/io.test.mjs`
- UI preview without reloading the extension: run `python -m http.server 8765` in this folder and open `http://localhost:8765/dev/library.html` (uses a small `chrome.*` shim).
- When packaging for the Chrome Web Store, zip everything **except** `dev/`, `tests/`, `store/` and `.claude/`.

## Privacy
See [PRIVACY.md](PRIVACY.md). TL;DR: everything stays on your device.

## Roadmap
- [ ] Notes on highlights
- [ ] Optional sync through your own Google Drive or a folder you choose
- [ ] Firefox and Edge builds
- [ ] Translations of the interface
- [ ] Reading stats and streaks

## Contributing
Issues and pull requests welcome! Good first issues are labelled `good first issue`.

## Support
Shelf is free forever. If it helps you, you can support development via GitHub Sponsors or Ko-fi.

## License
MIT
