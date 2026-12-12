import {
  exportMarkdown,
  LEVEL_LABELS,
  LEVELS,
  lineRangeWithoutIndent,
  LineIndex,
  sortMarks,
  type Level,
  type Mark,
} from '@faultline/core';
import { randomUUID } from 'node:crypto';
import * as vscode from 'vscode';
import { toRange, type Decorator } from './decorations';
import { lineIsMarked, markLines, shortLocation } from './lineMarks';
import type { MarkStore } from './store';
import type { Node } from './tree';

const UNSUPPORTED_SCHEMES = new Set(['output', 'debug', 'vscode-settings', 'git', 'walkThrough']);

/** Argument passed by the hover (`[id]`) or the panel (tree node). */
type MarkArg = string | Node | undefined;

/** Argument of commands in the `editor/lineNumber/context` menu (one-based line). */
interface LineNumberArg {
  lineNumber: number;
  uri: vscode.Uri;
}

function idFromArg(arg: MarkArg): string | undefined {
  if (typeof arg === 'string') return arg;
  if (arg && arg.kind === 'mark') return arg.markId;
  return undefined;
}

export class Commands {
  constructor(
    private readonly store: MarkStore,
    private readonly decorator: Decorator,
  ) {}

  register(context: vscode.ExtensionContext): void {
    const reg = (id: string, fn: (...args: never[]) => unknown) =>
      context.subscriptions.push(vscode.commands.registerCommand(id, fn));

    reg('faultline.markDanger', () => this.mark('danger'));
    reg('faultline.markSuspect', () => this.mark('suspect'));
    reg('faultline.markNote', () => this.mark('note'));
    reg('faultline.markVerified', () => this.mark('verified'));
    reg('faultline.markWithNote', () => this.markWithNote());
    reg('faultline.remove', (arg: MarkArg) => this.remove(arg));
    reg('faultline.removeById', (arg: MarkArg) => this.remove(arg));
    reg('faultline.changeLevel', (arg: MarkArg) => this.changeLevel(arg));
    reg('faultline.editNote', (arg: MarkArg) => this.editNote(arg));
    reg('faultline.confirm', (arg: MarkArg) => this.confirm(arg));
    reg('faultline.confirmById', (arg: MarkArg) => this.confirm(arg));
    reg('faultline.next', () => this.navigate(1));
    reg('faultline.previous', () => this.navigate(-1));
    reg('faultline.clearFile', () => this.clearFile());
    reg('faultline.clearAll', () => this.clearAll());
    reg('faultline.toggleVisibility', () => this.decorator.setVisible(!this.decorator.isVisible));
    reg('faultline.exportMarkdown', () => this.exportMarkdown());
    reg('faultline.reveal', (arg: MarkArg) => this.reveal(arg));
    reg('faultline.toggleBreakpoint', (arg: MarkArg) => this.toggleBreakpoint(arg));
    reg('faultline.markBreakpoints', () => this.markBreakpoints());
    reg('faultline.markLine', (arg?: LineNumberArg) => this.markLine(arg));
  }

  // ---- Marking -------------------------------------------------------------------------------

  private activeEditor(): vscode.TextEditor | undefined {
    const editor = vscode.window.activeTextEditor;
    if (!editor) {
      void vscode.window.showInformationMessage('Faultline: open a file to mark code.');
      return undefined;
    }
    if (editor.document.isUntitled || UNSUPPORTED_SCHEMES.has(editor.document.uri.scheme)) {
      void vscode.window.showInformationMessage('Faultline: save the file before marking it.');
      return undefined;
    }
    return editor;
  }

  /** One mark per selection; an empty selection marks its line without indentation. */
  async mark(level: Level, note?: string): Promise<Mark[]> {
    const editor = this.activeEditor();
    if (!editor) return [];
    const doc = editor.document;
    const index = new LineIndex(doc.getText());
    const now = new Date().toISOString();
    const seen = new Set<string>();
    const marks: Omit<Mark, 'file'>[] = [];

    for (const selection of editor.selections) {
      let range: vscode.Range = selection;
      if (selection.isEmpty) {
        const r = lineRangeWithoutIndent(index, selection.active.line);
        range = new vscode.Range(doc.positionAt(r.start), doc.positionAt(r.end));
      }
      if (range.isEmpty) continue;
      const key = `${doc.offsetAt(range.start)}:${doc.offsetAt(range.end)}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const mark: Omit<Mark, 'file'> = {
        id: randomUUID(),
        level,
        span: {
          start: { line: range.start.line, character: range.start.character },
          end: { line: range.end.line, character: range.end.character },
        },
        text: doc.getText(range),
        stale: false,
        createdAt: now,
        updatedAt: now,
      };
      if (note) mark.note = note;
      marks.push(mark);
    }

    if (marks.length === 0) {
      void vscode.window.showInformationMessage('Faultline: nothing to mark on an empty line.');
      return [];
    }
    if (!this.decorator.isVisible) this.decorator.setVisible(true);
    return this.store.add(doc.uri, marks);
  }

  private async pickLevel(placeHolder: string, current?: Level): Promise<Level | undefined> {
    const items = LEVELS.map((level, i) => ({
      label: LEVEL_LABELS[level],
      description: `${level === current ? '(current) ' : ''}Ctrl+Shift+M ${i + 1}`,
      level,
    }));
    const picked = await vscode.window.showQuickPick(items, { placeHolder });
    return picked?.level;
  }

  private async markWithNote(): Promise<void> {
    if (!this.activeEditor()) return;
    const level = await this.pickLevel('Faultline: choose a level');
    if (!level) return;
    const note = await vscode.window.showInputBox({
      prompt: 'Faultline: note for this mark',
      placeHolder: 'Why is this code interesting?',
    });
    if (note === undefined) return;
    await this.mark(level, note.trim() || undefined);
  }

  // ---- Acting on one mark --------------------------------------------------------------------

  /** Smallest mark under the cursor of the active editor. */
  private markAtCursor(): Mark | undefined {
    const editor = vscode.window.activeTextEditor;
    if (!editor) return undefined;
    const pos = editor.selection.active;
    const candidates = this.store
      .marksFor(editor.document.uri)
      .filter((m) => toRange(m).contains(pos))
      .sort((a, b) => {
        const ra =
          editor.document.offsetAt(toRange(a).end) - editor.document.offsetAt(toRange(a).start);
        const rb =
          editor.document.offsetAt(toRange(b).end) - editor.document.offsetAt(toRange(b).start);
        return ra - rb;
      });
    return candidates[0];
  }

  private resolve(arg: MarkArg): Mark | undefined {
    const id = idFromArg(arg);
    const mark = id ? this.store.get(id) : this.markAtCursor();
    if (!mark && !id)
      void vscode.window.showInformationMessage('Faultline: no mark under the cursor.');
    return mark;
  }

  private remove(arg: MarkArg): void {
    const mark = this.resolve(arg);
    if (mark) this.store.remove([mark.id]);
  }

  private async changeLevel(arg: MarkArg): Promise<void> {
    const mark = this.resolve(arg);
    if (!mark) return;
    const level = await this.pickLevel('Faultline: change level', mark.level);
    if (level && level !== mark.level) this.store.update(mark.id, { level });
  }

  private async editNote(arg: MarkArg): Promise<void> {
    const mark = this.resolve(arg);
    if (!mark) return;
    const note = await vscode.window.showInputBox({
      prompt: 'Faultline: note (leave empty to remove)',
      value: mark.note ?? '',
    });
    if (note === undefined) return;
    this.store.update(mark.id, { note: note.trim() });
  }

  /** "Still valid": stores the current text of the range and clears `stale` (spec §6.3). */
  private async confirm(arg: MarkArg): Promise<void> {
    const mark = this.resolve(arg);
    if (!mark) return;
    const doc = await vscode.workspace.openTextDocument(this.store.uriOf(mark));
    const range = doc.validateRange(toRange(mark));
    this.store.update(mark.id, { stale: false, text: doc.getText(range) });
  }

  private async reveal(arg: MarkArg): Promise<void> {
    const mark = this.resolve(arg);
    if (!mark) return;
    const range = toRange(mark);
    const editor = await vscode.window.showTextDocument(this.store.uriOf(mark), {
      preserveFocus: false,
    });
    const validated = editor.document.validateRange(range);
    editor.selection = new vscode.Selection(validated.start, validated.start);
    editor.revealRange(validated, vscode.TextEditorRevealType.InCenterIfOutsideViewport);
  }

  // ---- Breakpoints (spec §3.2) --------------------------------------------------------------

  private breakpointsAt(uri: vscode.Uri, line: number): vscode.SourceBreakpoint[] {
    return vscode.debug.breakpoints.filter(
      (b): b is vscode.SourceBreakpoint =>
        b instanceof vscode.SourceBreakpoint &&
        b.location.uri.toString() === uri.toString() &&
        b.location.range.start.line === line,
    );
  }

  /** Adds a breakpoint on the first line of a mark, or removes the ones already there. */
  async toggleBreakpoint(arg: MarkArg): Promise<'added' | 'removed' | undefined> {
    const mark = this.resolve(arg);
    if (!mark) return undefined;
    const uri = this.store.uriOf(mark);
    const line = mark.span.start.line;
    const existing = this.breakpointsAt(uri, line);
    if (existing.length > 0) {
      vscode.debug.removeBreakpoints(existing);
      return 'removed';
    }
    vscode.debug.addBreakpoints([
      new vscode.SourceBreakpoint(new vscode.Location(uri, new vscode.Position(line, 0))),
    ]);
    return 'added';
  }

  /** Creates marks from breakpoints whose line has no mark yet. */
  private async markBreakpoints(): Promise<void> {
    const candidates = vscode.debug.breakpoints
      .filter((b): b is vscode.SourceBreakpoint => b instanceof vscode.SourceBreakpoint)
      .map((b) => ({ uri: b.location.uri, line: b.location.range.start.line }))
      .filter(
        (c, i, all) =>
          all.findIndex((o) => o.uri.toString() === c.uri.toString() && o.line === c.line) === i &&
          !lineIsMarked(this.store, c.uri, c.line),
      );
    if (candidates.length === 0) {
      void vscode.window.showInformationMessage('Faultline: no breakpoints on unmarked lines.');
      return;
    }
    const items = candidates.map((c) => ({
      label: shortLocation(c.uri, c.line),
      detail: vscode.workspace.asRelativePath(c.uri),
      picked: true,
      c,
    }));
    const picked = await vscode.window.showQuickPick(items, {
      canPickMany: true,
      placeHolder: 'Faultline: breakpoints to mark',
    });
    if (!picked || picked.length === 0) return;
    const level = await this.pickLevel('Faultline: level for the new marks');
    if (!level) return;
    const byUri = new Map<string, { uri: vscode.Uri; lines: number[] }>();
    for (const { c } of picked) {
      const group = byUri.get(c.uri.toString()) ?? { uri: c.uri, lines: [] };
      group.lines.push(c.line);
      byUri.set(c.uri.toString(), group);
    }
    if (!this.decorator.isVisible) this.decorator.setVisible(true);
    for (const g of byUri.values()) await markLines(this.store, g.uri, g.lines, level);
  }

  /** From the line-number (gutter) context menu, e.g. on a breakpoint. */
  private async markLine(arg?: LineNumberArg): Promise<void> {
    const editor = vscode.window.activeTextEditor;
    const uri = arg?.uri ?? editor?.document.uri;
    const line = arg ? arg.lineNumber - 1 : editor?.selection.active.line;
    if (!uri || line === undefined) return;
    const level = await this.pickLevel(`Faultline: mark ${shortLocation(uri, line)}`);
    if (!level) return;
    if (!this.decorator.isVisible) this.decorator.setVisible(true);
    const added = await markLines(this.store, uri, [line], level);
    if (added.length === 0) {
      void vscode.window.showInformationMessage('Faultline: nothing to mark on an empty line.');
    }
  }

  // ---- Navigation ----------------------------------------------------------------------------

  private async navigate(direction: 1 | -1): Promise<void> {
    const editor = vscode.window.activeTextEditor;
    const inFile = editor ? sortMarks(this.store.marksFor(editor.document.uri)) : [];
    if (!editor || inFile.length === 0) {
      const all = sortMarks(this.store.all());
      const first = direction === 1 ? all[0] : all[all.length - 1];
      if (first) await this.reveal(first.id);
      else void vscode.window.showInformationMessage('Faultline: no marks yet.');
      return;
    }
    const cursor = editor.selection.active;
    const starts = inFile.map((m) => toRange(m).start);
    let target: Mark | undefined;
    if (direction === 1) {
      const i = starts.findIndex((s) => s.isAfter(cursor));
      target = inFile[i === -1 ? 0 : i];
    } else {
      let i = -1;
      starts.forEach((s, j) => {
        if (s.isBefore(cursor)) i = j;
      });
      target = inFile[i === -1 ? inFile.length - 1 : i];
    }
    if (target) await this.reveal(target.id);
  }

  // ---- Bulk ----------------------------------------------------------------------------------

  private async clearFile(): Promise<void> {
    const editor = vscode.window.activeTextEditor;
    const marks = editor ? this.store.marksFor(editor.document.uri) : [];
    if (!editor || marks.length === 0) {
      void vscode.window.showInformationMessage('Faultline: this file has no marks.');
      return;
    }
    const answer = await vscode.window.showWarningMessage(
      `Remove ${marks.length} mark${marks.length === 1 ? '' : 's'} from this file?`,
      { modal: true },
      'Remove',
    );
    if (answer === 'Remove') this.store.remove(marks.map((m) => m.id));
  }

  private async clearAll(): Promise<void> {
    const count = this.store.size;
    if (count === 0) {
      void vscode.window.showInformationMessage('Faultline: no marks to clear.');
      return;
    }
    const answer = await vscode.window.showWarningMessage(
      `Remove all ${count} Faultline mark${count === 1 ? '' : 's'}?`,
      { modal: true, detail: 'This cannot be undone.' },
      'Remove All',
    );
    if (answer === 'Remove All') this.store.remove(this.store.all().map((m) => m.id));
  }

  private async exportMarkdown(): Promise<void> {
    const content = exportMarkdown(this.store.all(), {
      generatedAt: new Date().toISOString(),
      displayPath: (m) => this.store.displayPath(m),
    });
    const doc = await vscode.workspace.openTextDocument({ language: 'markdown', content });
    await vscode.window.showTextDocument(doc);
  }
}
