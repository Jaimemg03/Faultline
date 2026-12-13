/** Severity levels, from most to least severe. */
export const LEVELS = ['danger', 'suspect', 'note', 'verified'] as const;

export type Level = (typeof LEVELS)[number];

export function isLevel(value: unknown): value is Level {
  return typeof value === 'string' && (LEVELS as readonly string[]).includes(value);
}

/** Default colours per level (spec §2). */
export const DEFAULT_COLORS: Readonly<Record<Level, string>> = {
  danger: '#E5484D',
  suspect: '#F5A524',
  note: '#3B82F6',
  verified: '#30A46C',
};

/** Colour used for stale marks. */
export const STALE_COLOR = '#8B8D98';

/** Human-readable labels per level. */
export const LEVEL_LABELS: Readonly<Record<Level, string>> = {
  danger: 'Danger',
  suspect: 'Suspect',
  note: 'Note',
  verified: 'Verified',
};

/** Zero-based line/character position, same convention as LSP and VS Code. */
export interface Position {
  line: number;
  character: number;
}

export interface Span {
  start: Position;
  end: Position;
}

/** A persisted mark (format version 1, spec §5). */
export interface Mark {
  id: string;
  /** Path relative to the workspace folder, always with forward slashes. */
  file: string;
  level: Level;
  span: Span;
  /** Text covered by the span when the mark was created or last confirmed. */
  text: string;
  note?: string;
  /**
   * Who created the mark: `"human"` or `"agent:<name>"`. Absent means human.
   * Reserved for the agent integration (spec §3.4).
   */
  author?: string;
  /** Where the mark came from, e.g. `"manual"`, `"debugger"`, `"agent-edit"`, `"mcp"`. */
  source?: string;
  stale: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface MarksFile {
  version: 1;
  marks: Mark[];
}

/** Half-open offset range `[start, end)` in a document. */
export interface OffsetRange {
  start: number;
  end: number;
}

/**
 * A single text replacement expressed against the document *before* the edit:
 * `length` characters starting at `offset` were replaced by `newLength` characters.
 */
export interface TextEdit {
  offset: number;
  length: number;
  newLength: number;
}
