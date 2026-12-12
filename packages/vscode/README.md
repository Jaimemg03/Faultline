# Faultline

Underline code ranges by severity while you debug. Marks never touch your source files, they follow your edits, and they tell you when the marked code changed.

| Level      | Colour    | Meaning                              |
| ---------- | --------- | ------------------------------------ |
| `danger`   | 🔴 red    | The bug is (or may be) here          |
| `suspect`  | 🟠 orange | Looks wrong, needs a closer look     |
| `note`     | 🔵 blue   | Context or explanation               |
| `verified` | 🟢 green  | Reviewed and correct                 |
| _changed_  | ⚪ grey   | The marked code changed since marked |

## Features (v0.1, VS Code)

- Mark the selection (or the current line, without indentation) with `Ctrl+Shift+M 1–4` (`Cmd+Shift+M` on Mac): press `Ctrl+Shift+M`, release, then the number. One mark per cursor.
- Optional note per mark (**Faultline: Mark with Note…**).
- Choose how marks look with `faultline.markStyle`: `gutter` (coloured dot in the gutter, default), `underline` or `both`. Underline style (`wavy`, `solid`, `dashed`, `dotted`, `double`), optional background tint and overview ruler mark.
- Hover with level, note, date and **Remove** / **Still valid** actions.
- Live anchoring: marks move, grow and shrink as you edit. Editing the marked text turns the mark grey (**⟲ changed**) until you confirm it.
- Files changed outside the editor (git pull, branch switch) are re-anchored by text when opened.
- **Faultline** panel in the Run & Debug view, grouped by level.
- Next / previous mark (`Ctrl+Shift+M ↓ / ↑`), clear file or all, hide/show, export to Markdown, optional Problems panel.

## Debugger integration (v0.2)

- Stopped on an **exception**? Faultline offers to mark that line as Danger, with the exception message as note (`faultline.debug.offerDangerOnException`).
- **Faultline: Mark Stopped Line as Verified** while paused marks the current line green.
- When a debug session ends **without exceptions**, Faultline offers to mark the lines it stopped on as Verified; you pick which ones (`faultline.debug.offerVerifiedOnSessionEnd`, or **Don't Ask Again**).
- **Toggle Breakpoint at Mark** from the editor menu or the panel, and create marks from breakpoints with **Mark Breakpoints…** (panel menu) or **Faultline: Mark This Line…** in the line-number context menu.
- The marks file is watched: changes from `git pull`, a branch switch or another editor reload instantly.
- Panel filters (funnel icon): by level, by file, only changed marks. The active filter shows next to the panel title.

> **Note:** `Ctrl+Shift+M` is VS Code's default shortcut for the Problems panel. While the editor has focus, Faultline uses it as a chord prefix, so open Problems from the menu (**View → Problems**) or rebind either command in **Keyboard Shortcuts**.

Marks are stored in `.vscode/faultline.json` in each workspace folder (configurable with `faultline.storageFile`). Commit it to share marks with your team, or add it to `.gitignore` to keep them personal. No telemetry, no network calls.

## Repository layout

```
packages/core     Editor-agnostic anchoring engine, file format and Markdown export (pure TypeScript)
packages/vscode   VS Code extension
packages/lsp      Language server for Zed (planned, v0.3)
packages/zed      Zed extension (planned, v0.3)
docs/SPEC.md      Project specification
```

## Development

Requires Node.js 20 or later.

```sh
npm install
npm run build        # core + extension bundle
npm test             # core unit tests (node:test)
npm run lint
npm run test:integration -w faultline   # VS Code integration tests (downloads VS Code)
```

Press **F5** in VS Code to launch an Extension Development Host.

## Roadmap

| Version | Scope                                             |
| ------- | ------------------------------------------------- |
| 0.1     | MVP in VS Code                                    |
| 0.2     | Debugger integration, file watcher, panel filters |
| 0.3     | `faultline-lsp` and Zed extension                 |
| 1.0     | Marketplace, Open VSX and Zed registry            |

## License

[MIT](LICENSE)
