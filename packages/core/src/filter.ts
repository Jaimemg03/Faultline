import { LEVEL_LABELS, LEVELS, type Level, type Mark } from './types';

/** Side-panel filter (spec §3.2). Every field left out matches all marks. */
export interface MarkFilter {
  /** Levels to show; empty or missing shows every level. */
  levels?: Level[];
  /** Only marks of this file (the mark's `file` value). */
  file?: string;
  /** Only marks whose code changed (stale). */
  staleOnly?: boolean;
}

export function isFilterActive(filter: MarkFilter): boolean {
  const levels = filter.levels ?? [];
  return (
    (levels.length > 0 && levels.length < LEVELS.length) ||
    filter.file !== undefined ||
    filter.staleOnly === true
  );
}

export function matchesFilter(mark: Mark, filter: MarkFilter): boolean {
  const levels = filter.levels ?? [];
  if (levels.length > 0 && !levels.includes(mark.level)) return false;
  if (filter.file !== undefined && mark.file !== filter.file) return false;
  if (filter.staleOnly && !mark.stale) return false;
  return true;
}

export function filterMarks(marks: readonly Mark[], filter: MarkFilter): Mark[] {
  return marks.filter((m) => matchesFilter(m, filter));
}

/** Short summary for the panel header, or `undefined` when nothing is filtered. */
export function describeFilter(
  filter: MarkFilter,
  displayFile: (file: string) => string = (f) => f,
): string | undefined {
  if (!isFilterActive(filter)) return undefined;
  const parts: string[] = [];
  const levels = filter.levels ?? [];
  if (levels.length > 0 && levels.length < LEVELS.length) {
    parts.push(
      LEVELS.filter((l) => levels.includes(l))
        .map((l) => LEVEL_LABELS[l])
        .join(', '),
    );
  }
  if (filter.file !== undefined) {
    const shown = displayFile(filter.file);
    parts.push(shown.slice(shown.lastIndexOf('/') + 1));
  }
  if (filter.staleOnly) parts.push('changed only');
  return parts.join(' · ');
}

/** Drops unknown or duplicated values, e.g. from a filter restored from storage. */
export function normalizeFilter(value: unknown): MarkFilter {
  if (!value || typeof value !== 'object') return {};
  const raw = value as Record<string, unknown>;
  const out: MarkFilter = {};
  if (Array.isArray(raw.levels)) {
    const levels = LEVELS.filter((l) => (raw.levels as unknown[]).includes(l));
    if (levels.length > 0 && levels.length < LEVELS.length) out.levels = levels;
  }
  if (typeof raw.file === 'string') out.file = raw.file;
  if (raw.staleOnly === true) out.staleOnly = true;
  return out;
}
