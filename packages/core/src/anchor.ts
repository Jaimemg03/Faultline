import type { OffsetRange, Position, Span, TextEdit } from './types';

/**
 * Maps between offsets and line/character positions for a text snapshot.
 * Line breaks are `\n`, `\r\n` or `\r`, counted as 2 or 1 characters in offsets,
 * which matches how VS Code and LSP compute offsets.
 */
export class LineIndex {
  private readonly lineStarts: number[];

  constructor(readonly text: string) {
    const starts = [0];
    for (let i = 0; i < text.length; i++) {
      const ch = text.charCodeAt(i);
      if (ch === 13 /* \r */) {
        if (text.charCodeAt(i + 1) === 10 /* \n */) i++;
        starts.push(i + 1);
      } else if (ch === 10 /* \n */) {
        starts.push(i + 1);
      }
    }
    this.lineStarts = starts;
  }

  get lineCount(): number {
    return this.lineStarts.length;
  }

  /** Offset of the first character after the line's content (before its line break). */
  private lineContentEnd(line: number): number {
    const next = this.lineStarts[line + 1];
    if (next === undefined) return this.text.length;
    let end = next;
    if (end > 0 && this.text.charCodeAt(end - 1) === 10) end--;
    if (end > 0 && this.text.charCodeAt(end - 1) === 13) end--;
    return end;
  }

  /** Converts a position to an offset, clamping it to the document. */
  offsetAt(position: Position): number {
    if (position.line < 0) return 0;
    if (position.line >= this.lineStarts.length) return this.text.length;
    const start = this.lineStarts[position.line] ?? 0;
    const end = this.lineContentEnd(position.line);
    return Math.min(start + Math.max(0, position.character), end);
  }

  /** Converts an offset to a position, clamping it to the document. */
  positionAt(offset: number): Position {
    const o = Math.max(0, Math.min(offset, this.text.length));
    let lo = 0;
    let hi = this.lineStarts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if ((this.lineStarts[mid] ?? 0) <= o) lo = mid;
      else hi = mid - 1;
    }
    const lineStart = this.lineStarts[lo] ?? 0;
    // An offset inside a \r\n pair belongs to the end of the line content.
    return { line: lo, character: Math.min(o, this.lineContentEnd(lo)) - lineStart };
  }

  spanToRange(span: Span): OffsetRange {
    const start = this.offsetAt(span.start);
    const end = this.offsetAt(span.end);
    return start <= end ? { start, end } : { start: end, end: start };
  }

  rangeToSpan(range: OffsetRange): Span {
    return { start: this.positionAt(range.start), end: this.positionAt(range.end) };
  }
}

export interface ShiftResult extends OffsetRange {
  /** True when the edit touched the marked text itself. */
  touched: boolean;
}

/**
 * Moves a range through one edit (spec §6.1).
 *
 * - Edit entirely before the range (an insertion exactly at the start counts as before): shift.
 * - Edit entirely after the range (an insertion exactly at the end counts as after): unchanged.
 * - Any overlap: the range is trimmed or extended to cover the replacement text and is `touched`.
 */
export function shiftRange(range: OffsetRange, edit: TextEdit): ShiftResult {
  const { start, end } = range;
  const editStart = edit.offset;
  const editEnd = edit.offset + edit.length;
  const delta = edit.newLength - edit.length;

  if (editEnd <= start && (edit.length > 0 || editStart <= start)) {
    return { start: start + delta, end: end + delta, touched: false };
  }
  if (editStart >= end) {
    return { start, end, touched: false };
  }
  const newStart = Math.min(start, editStart);
  const newEnd = end > editEnd ? end + delta : editStart + edit.newLength;
  return { start: newStart, end: Math.max(newStart, newEnd), touched: true };
}

/**
 * Applies the edits of one change event in the order given. This is the same order in
 * which VS Code applies `contentChanges` (multi-cursor edits arrive last-to-first), so the
 * offset of each edit is valid for the document produced by the previous ones.
 */
export function applyEdits(range: OffsetRange, edits: readonly TextEdit[]): ShiftResult {
  let current: ShiftResult = { start: range.start, end: range.end, touched: false };
  for (const edit of edits) {
    const next = shiftRange(current, edit);
    current = { start: next.start, end: next.end, touched: current.touched || next.touched };
  }
  return current;
}

export interface RelocateResult extends OffsetRange {
  /** The text was found, at the stored position or elsewhere. */
  found: boolean;
  /** The range differs from the stored one. */
  moved: boolean;
}

/**
 * Re-anchors a stored range in a document that may have changed outside the editor (spec §6.2).
 *
 * 1. If `expected` is still at the stored range, keep it.
 * 2. Otherwise move to the exact occurrence nearest to the stored start.
 * 3. Otherwise keep the stored range, clamped to the document, with `found: false`.
 */
export function relocate(text: string, range: OffsetRange, expected: string): RelocateResult {
  const clampedStart = Math.max(0, Math.min(range.start, text.length));
  const clampedEnd = Math.max(clampedStart, Math.min(range.end, text.length));
  const clampedMoved = clampedStart !== range.start || clampedEnd !== range.end;

  if (text.slice(clampedStart, clampedEnd) === expected) {
    return { start: clampedStart, end: clampedEnd, found: true, moved: clampedMoved };
  }

  if (expected.length > 0) {
    let best = -1;
    let bestDistance = Infinity;
    for (let i = text.indexOf(expected); i !== -1; i = text.indexOf(expected, i + 1)) {
      const distance = Math.abs(i - range.start);
      if (distance < bestDistance) {
        best = i;
        bestDistance = distance;
      } else if (i > range.start) {
        break; // occurrences only get further away from here on
      }
    }
    if (best !== -1) {
      return { start: best, end: best + expected.length, found: true, moved: true };
    }
  }

  return { start: clampedStart, end: clampedEnd, found: false, moved: clampedMoved };
}

/**
 * Range covering a whole line without its leading indentation or trailing whitespace,
 * used when marking with an empty selection (spec §3.1).
 */
export function lineRangeWithoutIndent(index: LineIndex, line: number): OffsetRange {
  const lineStart = index.offsetAt({ line, character: 0 });
  const lineEnd = index.offsetAt({ line, character: Number.MAX_SAFE_INTEGER });
  const content = index.text.slice(lineStart, lineEnd);
  const leading = content.length - content.trimStart().length;
  const trailing = content.length - content.trimEnd().length;
  const start = lineStart + leading;
  return { start, end: Math.max(start, lineEnd - trailing) };
}
