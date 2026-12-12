import type { Level, Mark } from './types';

/** A line where the debugger stopped (zero-based line). */
export interface Visit {
  /** Editor-specific document key (URI string in VS Code). */
  file: string;
  line: number;
}

/**
 * Lines the debugger stopped on during one session (spec §3.2), in first-visit order and
 * without duplicates. Used to offer marking them `verified` when the session ends cleanly.
 */
export class VisitLog {
  private readonly seen = new Map<string, Visit>();
  private exception = false;

  add(visit: Visit): void {
    if (visit.line < 0) return;
    const key = `${visit.file}\n${visit.line}`;
    if (!this.seen.has(key)) this.seen.set(key, { ...visit });
  }

  /** Records that the session stopped on an exception: it no longer counts as clean. */
  markException(): void {
    this.exception = true;
  }

  get hadException(): boolean {
    return this.exception;
  }

  get size(): number {
    return this.seen.size;
  }

  visits(): Visit[] {
    return [...this.seen.values()];
  }
}

/**
 * Lines that are not yet covered by a mark of `level`, given the marks of the same file.
 * A mark covers every line from its start line to its end line.
 */
export function uncoveredLines(
  lines: readonly number[],
  marks: readonly Pick<Mark, 'level' | 'span'>[],
  level: Level,
): number[] {
  const same = marks.filter((m) => m.level === level);
  const out: number[] = [];
  for (const line of lines) {
    if (out.includes(line)) continue;
    if (same.some((m) => m.span.start.line <= line && line <= m.span.end.line)) continue;
    out.push(line);
  }
  return out;
}
