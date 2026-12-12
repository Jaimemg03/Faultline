import { applyEdits, relocate, type OffsetRange, type TextEdit } from '@faultline/core';
import * as vscode from 'vscode';
import type { MarkPatch, MarkStore } from './store';

interface DocCache {
  /** Document length at the time of the cache, to detect full-content reloads. */
  length: number;
  ranges: Map<string, OffsetRange>;
}

/**
 * Live anchoring (spec §6): keeps an `id → offsets` cache per open document, because
 * `onDidChangeTextDocument` arrives with the document already modified, and moves marks
 * through each batch of edits. Re-anchors marks when a document is opened.
 */
export class Tracker implements vscode.Disposable {
  private readonly cache = new Map<string, DocCache>();
  private readonly disposables: vscode.Disposable[] = [];

  constructor(private readonly store: MarkStore) {
    this.disposables.push(
      store.onDidChange((e) => {
        if (e.source === 'tracker') return;
        this.rebuildAll();
        // Marks reloaded from disk may not match the open buffers: re-anchor them by text.
        if (e.source === 'external') {
          for (const doc of vscode.workspace.textDocuments) this.relocateDocument(doc);
        }
      }),
      vscode.workspace.onDidOpenTextDocument((doc) => this.relocateDocument(doc)),
      vscode.workspace.onDidCloseTextDocument((doc) => this.cache.delete(doc.uri.toString())),
      vscode.workspace.onDidChangeTextDocument((e) => this.onChange(e)),
    );
  }

  /** Call once after the store has loaded. */
  start(): void {
    for (const doc of vscode.workspace.textDocuments) this.relocateDocument(doc);
    this.rebuildAll();
  }

  private rebuildAll(): void {
    this.cache.clear();
    for (const doc of vscode.workspace.textDocuments) this.rebuild(doc);
  }

  private rebuild(doc: vscode.TextDocument): void {
    const marks = this.store.marksFor(doc.uri);
    if (marks.length === 0) {
      this.cache.delete(doc.uri.toString());
      return;
    }
    const ranges = new Map<string, OffsetRange>();
    for (const m of marks) {
      const range = doc.validateRange(
        new vscode.Range(
          m.span.start.line,
          m.span.start.character,
          m.span.end.line,
          m.span.end.character,
        ),
      );
      ranges.set(m.id, { start: doc.offsetAt(range.start), end: doc.offsetAt(range.end) });
    }
    this.cache.set(doc.uri.toString(), { length: doc.getText().length, ranges });
  }

  /** Re-anchors marks of a document that may have changed outside the editor (spec §6.2). */
  relocateDocument(doc: vscode.TextDocument): void {
    const marks = this.store.marksFor(doc.uri);
    if (marks.length === 0) return;
    const text = doc.getText();
    const patches: [string, MarkPatch][] = [];
    for (const m of marks) {
      const stored = {
        start: doc.offsetAt(new vscode.Position(m.span.start.line, m.span.start.character)),
        end: doc.offsetAt(new vscode.Position(m.span.end.line, m.span.end.character)),
      };
      const result = relocate(text, stored, m.text);
      const span = this.toSpan(doc, result);
      const patch: MarkPatch = {};
      if (JSON.stringify(span) !== JSON.stringify(m.span)) patch.span = span;
      if (!result.found && !m.stale) patch.stale = true;
      if (Object.keys(patch).length > 0) patches.push([m.id, patch]);
    }
    if (patches.length > 0) this.store.updateMany(patches);
    else this.rebuild(doc);
  }

  private onChange(e: vscode.TextDocumentChangeEvent): void {
    if (e.contentChanges.length === 0) return;
    const key = e.document.uri.toString();
    const cached = this.cache.get(key);
    if (!cached || cached.ranges.size === 0) return;

    // A single change replacing the whole document is a reload from disk (git checkout, external
    // edit): re-anchor by text instead of marking everything as changed.
    const only = e.contentChanges.length === 1 ? e.contentChanges[0] : undefined;
    if (only && only.rangeOffset === 0 && only.rangeLength === cached.length && cached.length > 0) {
      this.relocateDocument(e.document);
      return;
    }

    const markStale = vscode.workspace
      .getConfiguration('faultline', e.document.uri)
      .get<boolean>('markStaleOnEdit', true);
    const edits: TextEdit[] = e.contentChanges.map((c) => ({
      offset: c.rangeOffset,
      length: c.rangeLength,
      newLength: c.text.length,
    }));

    const patches: [string, MarkPatch][] = [];
    for (const [id, range] of cached.ranges) {
      const result = applyEdits(range, edits);
      if (result.start === range.start && result.end === range.end && !result.touched) continue;
      cached.ranges.set(id, { start: result.start, end: result.end });
      const patch: MarkPatch = { span: this.toSpan(e.document, result) };
      const mark = this.store.get(id);
      if (result.touched && markStale && mark && !mark.stale) patch.stale = true;
      patches.push([id, patch]);
    }
    cached.length = e.document.getText().length;
    if (patches.length > 0) this.store.updateMany(patches, { source: 'tracker' });
  }

  private toSpan(doc: vscode.TextDocument, range: OffsetRange) {
    const start = doc.positionAt(range.start);
    const end = doc.positionAt(range.end);
    return {
      start: { line: start.line, character: start.character },
      end: { line: end.line, character: end.character },
    };
  }

  dispose(): void {
    for (const d of this.disposables) d.dispose();
  }
}
