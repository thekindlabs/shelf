# Shelf — Privacy Policy

_Last updated: 29 November 2026_

Shelf is a read-it-later extension that works entirely on your device.

## What Shelf stores
When you save a page, Shelf stores its address, title, the readable article text and images links, your tags, highlights, reading progress and preferences. This data is kept **only in your browser's local storage (IndexedDB and `chrome.storage.local`) on your computer.**

## What Shelf does not do
- No accounts, no servers, no analytics, no ads, no tracking.
- Your data is never sent to the developer or to any third party.
- Your data is never sold or used for any purpose other than letting you read what you saved.

## Network requests
- When you open a saved article, images inside it load from the original website, just like visiting the page.
- If you choose **“Download article text”** for links you imported, Shelf fetches those pages directly from your browser (without cookies), only after you grant permission.
- On-device summaries use Chrome's built-in AI. The text is processed on your device and is not sent anywhere by Shelf.

## Permissions
| Permission | Why |
|---|---|
| `activeTab`, `scripting` | Read the article on the tab you choose to save — only when you click Save, use the menu or the shortcut. |
| `contextMenus` | “Save page / Save link to Shelf” in the right-click menu. |
| `storage`, `unlimitedStorage` | Keep your library on your device. |
| Optional host access | Only requested if you ask Shelf to download text for imported links. You can revoke it anytime in `chrome://extensions`. |

## Your control
Export everything (JSON, Markdown, CSV, bookmarks) or delete everything from **Import, export & settings**. Uninstalling Shelf removes all its data.

## Contact
Questions? Open an issue on the project's GitHub page.
