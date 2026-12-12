import type { Mark } from '@faultline/core';
import assert from 'node:assert/strict';
import * as vscode from 'vscode';

interface Api {
  marks(): Mark[];
  flush(): Promise<void>;
  visibleInPanel(): Mark[];
  setFilter(filter: { levels?: string[]; file?: string; staleOnly?: boolean }): void;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function waitFor(check: () => boolean, ms = 3000): Promise<void> {
  const until = Date.now() + ms;
  while (!check()) {
    if (Date.now() > until) throw new Error('timed out waiting for condition');
    await sleep(50);
  }
}

function folder(): vscode.Uri {
  const f = vscode.workspace.workspaceFolders?.[0];
  assert.ok(f, 'workspace folder');
  return f.uri;
}

const fileUri = () => vscode.Uri.joinPath(folder(), 'src', 'charge.ts');
const storeUri = () => vscode.Uri.joinPath(folder(), '.vscode', 'faultline.json');

async function exists(uri: vscode.Uri): Promise<boolean> {
  try {
    await vscode.workspace.fs.stat(uri);
    return true;
  } catch {
    return false;
  }
}

let api: Api;
let editor: vscode.TextEditor;
const only = () => {
  const marks = api.marks();
  assert.equal(marks.length, 1);
  return marks[0]!;
};

export const tests: [string, () => Promise<void>][] = [
  [
    'activates without creating a marks file',
    async () => {
      const ext = vscode.extensions.getExtension<Api>('jaimemg03.faultline');
      assert.ok(ext);
      api = await ext.activate();
      editor = await vscode.window.showTextDocument(fileUri());
      await api.flush();
      assert.equal(await exists(storeUri()), false);
    },
  ],
  [
    'marks the current line without indentation and persists it',
    async () => {
      editor.selection = new vscode.Selection(1, 0, 1, 0);
      await vscode.commands.executeCommand('faultline.markDanger');
      const mark = only();
      assert.equal(mark.text, 'if (amount > limit) {');
      assert.equal(mark.file, 'src/charge.ts');
      assert.deepEqual(mark.span.start, { line: 1, character: 2 });
      await api.flush();
      const saved = JSON.parse(
        new TextDecoder().decode(await vscode.workspace.fs.readFile(storeUri())),
      );
      assert.equal(saved.version, 1);
      assert.equal(saved.marks[0].level, 'danger');
    },
  ],
  [
    'follows an insertion before the mark',
    async () => {
      await editor.edit((b) => b.insert(new vscode.Position(0, 0), '// header\n'));
      const mark = only();
      assert.equal(mark.span.start.line, 2);
      assert.equal(mark.stale, false);
    },
  ],
  [
    'goes stale when the marked text is edited, and confirm clears it',
    async () => {
      await editor.edit((b) => b.insert(new vscode.Position(2, 6), ' 2 *'));
      assert.equal(only().stale, true);
      await vscode.commands.executeCommand('faultline.confirmById', only().id);
      assert.equal(only().stale, false);
      assert.equal(only().text, 'if ( 2 *amount > limit) {');
    },
  ],
  [
    'relocates when the file changes on disk',
    async () => {
      await editor.document.save();
      const original = editor.document.getText();
      await vscode.workspace.fs.writeFile(
        fileUri(),
        new TextEncoder().encode('// a\n// b\n' + original),
      );
      await waitFor(() => editor.document.getText().startsWith('// a'));
      await waitFor(() => only().span.start.line === 4);
      assert.equal(only().stale, false);
    },
  ],
  [
    'marks the same line again and removes the old mark by id',
    async () => {
      const id = only().id;
      editor = await vscode.window.showTextDocument(fileUri());
      editor.selection = new vscode.Selection(4, 4, 4, 4);
      await vscode.commands.executeCommand('faultline.markVerified');
      assert.equal(api.marks().length, 2);
      await vscode.commands.executeCommand('faultline.removeById', id);
      assert.equal(only().level, 'verified');
    },
  ],
  [
    'exports Markdown',
    async () => {
      await vscode.commands.executeCommand('faultline.exportMarkdown');
      const doc = vscode.window.activeTextEditor?.document;
      assert.ok(doc);
      assert.equal(doc.languageId, 'markdown');
      assert.match(doc.getText(), /## Verified \(1\)/);
      assert.match(doc.getText(), /src\/charge\.ts:5/);
    },
  ],
  [
    'draws marks as gutter dots only by default',
    async () => {
      const config = vscode.workspace.getConfiguration('faultline');
      assert.equal(config.get('markStyle'), 'gutter');
      assert.equal(config.inspect('showGutterIcons')?.defaultValue, undefined);
    },
  ],
  [
    'binds every shortcut under the Ctrl+Shift+M chord',
    async () => {
      const ext = vscode.extensions.getExtension('jaimemg03.faultline');
      assert.ok(ext);
      const bindings = (
        ext.packageJSON as { contributes: { keybindings: { key: string; mac: string }[] } }
      ).contributes.keybindings;
      assert.equal(bindings.length, 7);
      for (const b of bindings) {
        assert.match(b.key, /^ctrl\+shift\+m \S+$/);
        assert.match(b.mac, /^cmd\+shift\+m \S+$/);
      }
    },
  ],
  [
    'toggles a breakpoint on the first line of a mark',
    async () => {
      const mark = only();
      const at = () =>
        vscode.debug.breakpoints.filter(
          (b) =>
            b instanceof vscode.SourceBreakpoint &&
            b.location.uri.toString() === fileUri().toString() &&
            b.location.range.start.line === mark.span.start.line,
        );
      await vscode.commands.executeCommand('faultline.toggleBreakpoint', mark.id);
      assert.equal(at().length, 1);
      await vscode.commands.executeCommand('faultline.toggleBreakpoint', mark.id);
      assert.equal(at().length, 0);
    },
  ],
  [
    'filters the panel by level, file and changed state',
    async () => {
      assert.equal(api.visibleInPanel().length, 1);
      api.setFilter({ levels: ['danger'] });
      assert.equal(api.visibleInPanel().length, 0);
      api.setFilter({ levels: ['verified'], file: fileUri().toString() });
      assert.equal(api.visibleInPanel().length, 1);
      api.setFilter({ staleOnly: true });
      assert.equal(api.visibleInPanel().length, 0);
      await vscode.commands.executeCommand('faultline.clearFilter');
      assert.equal(api.visibleInPanel().length, 1);
    },
  ],
  [
    'ignores its own writes to the marks file',
    async () => {
      const id = only().id;
      editor = await vscode.window.showTextDocument(fileUri());
      editor.selection = new vscode.Selection(0, 0, 0, 0);
      await vscode.commands.executeCommand('faultline.markNote');
      await api.flush();
      await sleep(400);
      assert.equal(api.marks().length, 2);
      const note = api.marks().find((m) => m.id !== id);
      assert.ok(note);
      await vscode.commands.executeCommand('faultline.removeById', note.id);
      assert.equal(only().id, id);
    },
  ],
  [
    'reloads marks when the file is changed by git or another editor',
    async () => {
      await api.flush();
      const saved = JSON.parse(
        new TextDecoder().decode(await vscode.workspace.fs.readFile(storeUri())),
      ) as { version: 1; marks: Mark[] };
      saved.marks[0]!.note = 'from another editor';
      await vscode.workspace.fs.writeFile(
        storeUri(),
        new TextEncoder().encode(JSON.stringify(saved, null, 2) + '\n'),
      );
      await waitFor(() => only().note === 'from another editor');
      await vscode.workspace.fs.writeFile(
        storeUri(),
        new TextEncoder().encode(JSON.stringify({ version: 1, marks: [] }) + '\n'),
      );
      await waitFor(() => api.marks().length === 0);
    },
  ],
];
