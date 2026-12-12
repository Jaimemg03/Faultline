import { isLevel, type Mark, type MarksFile, type Position, type Span } from './types';

export const FORMAT_VERSION = 1;

export interface ParseResult {
  file: MarksFile;
  /** Problems found; invalid marks are skipped rather than failing the whole file. */
  errors: string[];
}

export function emptyMarksFile(): MarksFile {
  return { version: FORMAT_VERSION, marks: [] };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isNonNegativeInt(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0;
}

function parsePosition(value: unknown): Position | undefined {
  if (!isRecord(value) || !isNonNegativeInt(value.line) || !isNonNegativeInt(value.character)) {
    return undefined;
  }
  return { line: value.line, character: value.character };
}

function comparePositions(a: Position, b: Position): number {
  return a.line - b.line || a.character - b.character;
}

function parseSpan(value: unknown): Span | undefined {
  if (!isRecord(value)) return undefined;
  const start = parsePosition(value.start);
  const end = parsePosition(value.end);
  if (!start || !end) return undefined;
  return comparePositions(start, end) <= 0 ? { start, end } : { start: end, end: start };
}

/** Validates one mark. Returns the normalised mark or an error message. */
export function validateMark(value: unknown): Mark | string {
  if (!isRecord(value)) return 'mark is not an object';
  const { id, file, level, text, note, author, source, stale, createdAt, updatedAt } = value;
  if (typeof id !== 'string' || id.length === 0) return 'missing "id"';
  if (typeof file !== 'string' || file.length === 0) return `mark ${id}: missing "file"`;
  if (!isLevel(level)) return `mark ${id}: invalid "level"`;
  const span = parseSpan(value.span);
  if (!span) return `mark ${id}: invalid "span"`;
  if (typeof text !== 'string') return `mark ${id}: missing "text"`;
  if (note !== undefined && typeof note !== 'string') return `mark ${id}: invalid "note"`;
  if (author !== undefined && typeof author !== 'string') return `mark ${id}: invalid "author"`;
  if (source !== undefined && typeof source !== 'string') return `mark ${id}: invalid "source"`;
  const now = new Date(0).toISOString();
  const mark: Mark = {
    id,
    file: file.replace(/\\/g, '/'),
    level,
    span,
    text,
    stale: stale === true,
    createdAt: typeof createdAt === 'string' ? createdAt : now,
    updatedAt: typeof updatedAt === 'string' ? updatedAt : now,
  };
  if (typeof note === 'string' && note.length > 0) mark.note = note;
  if (typeof author === 'string' && author.length > 0) mark.author = author;
  if (typeof source === 'string' && source.length > 0) mark.source = source;
  return mark;
}

/** Parses and validates the contents of `faultline.json`. Never throws. */
export function parseMarksFile(json: string): ParseResult {
  let data: unknown;
  try {
    data = JSON.parse(json);
  } catch (err) {
    return { file: emptyMarksFile(), errors: [`invalid JSON: ${(err as Error).message}`] };
  }
  if (!isRecord(data)) return { file: emptyMarksFile(), errors: ['root is not an object'] };
  if (data.version !== FORMAT_VERSION) {
    return { file: emptyMarksFile(), errors: [`unsupported version: ${String(data.version)}`] };
  }
  if (!Array.isArray(data.marks))
    return { file: emptyMarksFile(), errors: ['"marks" is not an array'] };

  const errors: string[] = [];
  const marks: Mark[] = [];
  const seen = new Set<string>();
  for (const raw of data.marks) {
    const result = validateMark(raw);
    if (typeof result === 'string') {
      errors.push(result);
    } else if (seen.has(result.id)) {
      errors.push(`duplicate id: ${result.id}`);
    } else {
      seen.add(result.id);
      marks.push(result);
    }
  }
  return { file: { version: FORMAT_VERSION, marks }, errors };
}

/** Sorts marks by file, then position, for stable diffs. */
export function sortMarks(marks: readonly Mark[]): Mark[] {
  return [...marks].sort(
    (a, b) =>
      (a.file < b.file ? -1 : a.file > b.file ? 1 : 0) ||
      comparePositions(a.span.start, b.span.start) ||
      comparePositions(a.span.end, b.span.end) ||
      (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
  );
}

/** Serialises marks in a stable, diff-friendly way, with a trailing newline. */
export function serializeMarksFile(marks: readonly Mark[]): string {
  const ordered = sortMarks(marks).map((m) => {
    const out: Record<string, unknown> = {
      id: m.id,
      file: m.file,
      level: m.level,
      span: m.span,
      text: m.text,
    };
    if (m.note) out.note = m.note;
    if (m.author) out.author = m.author;
    if (m.source) out.source = m.source;
    out.stale = m.stale;
    out.createdAt = m.createdAt;
    out.updatedAt = m.updatedAt;
    return out;
  });
  return JSON.stringify({ version: FORMAT_VERSION, marks: ordered }, null, 2) + '\n';
}
