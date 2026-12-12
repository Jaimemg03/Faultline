import { lineRangeWithoutIndent, LineIndex, type Level, type Mark } from '@faultline/core';
import { randomUUID } from 'node:crypto';
import * as vscode from 'vscode';
import type { MarkStore } from './store';

/**
 * Marks whole lines (without indentation) of a document, as the debugger and breakpoint
 * integrations do (spec §3.2). Empty lines and duplicates are skipped.
 */
export async function markLines(
  store: MarkStore,
  uri: vscode.Uri,
  lines: readonly number[],
  level: Level,
  note?: string,
): Promise<Mark[]> {
  let doc: vscode.TextDocument;
  try {
    doc = await vscode.workspace.openTextDocument(uri);
  } catch {
    return [];
  }
  const index = new LineIndex(doc.getText());
  const now = new Date().toISOString();
  const marks: Omit<Mark, 'file'>[] = [];
  for (const line of new Set(lines)) {
    if (line < 0 || line >= doc.lineCount) continue;
    const r = lineRangeWithoutIndent(index, line);
    if (r.start === r.end) continue;
    const start = doc.positionAt(r.start);
    const end = doc.positionAt(r.end);
    const mark: Omit<Mark, 'file'> = {
      id: randomUUID(),
      level,
      span: {
        start: { line: start.line, character: start.character },
        end: { line: end.line, character: end.character },
      },
      text: doc.getText(new vscode.Range(start, end)),
      stale: false,
      createdAt: now,
      updatedAt: now,
    };
    if (note) mark.note = note;
    marks.push(mark);
  }
  return marks.length > 0 ? store.add(uri, marks) : [];
}

/** True when a mark of `level` (any level if omitted) covers the line. */
export function lineIsMarked(
  store: MarkStore,
  uri: vscode.Uri,
  line: number,
  level?: Level,
): boolean {
  return store
    .marksFor(uri)
    .some(
      (m) =>
        (level === undefined || m.level === level) &&
        m.span.start.line <= line &&
        line <= m.span.end.line,
    );
}

/** `file.ts:12` for messages and pickers (line is zero-based). */
export function shortLocation(uri: vscode.Uri, line: number): string {
  const p = uri.path;
  return `${p.slice(p.lastIndexOf('/') + 1)}:${line + 1}`;
}
