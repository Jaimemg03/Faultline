import { sortMarks } from './format';
import { LEVEL_LABELS, LEVELS, type Mark } from './types';

export interface MarkdownExportOptions {
  title?: string;
  /** ISO date printed under the title. Omit to leave it out (keeps output deterministic). */
  generatedAt?: string;
  /** Snippet to print for a mark; defaults to the mark's stored text. */
  snippet?: (mark: Mark) => string | undefined;
  /** Path prefix to show for a mark, e.g. the workspace folder name in multi-root setups. */
  displayPath?: (mark: Mark) => string;
}

const LANGUAGE_BY_EXTENSION: Readonly<Record<string, string>> = {
  ts: 'ts',
  tsx: 'tsx',
  js: 'js',
  jsx: 'jsx',
  mjs: 'js',
  cjs: 'js',
  py: 'python',
  rs: 'rust',
  go: 'go',
  java: 'java',
  kt: 'kotlin',
  cs: 'csharp',
  c: 'c',
  h: 'c',
  cpp: 'cpp',
  hpp: 'cpp',
  rb: 'ruby',
  php: 'php',
  swift: 'swift',
  sh: 'bash',
  json: 'json',
  yml: 'yaml',
  yaml: 'yaml',
  html: 'html',
  css: 'css',
  scss: 'scss',
  sql: 'sql',
  md: 'markdown',
  vue: 'vue',
  svelte: 'svelte',
};

function languageFor(file: string): string {
  const ext = file.slice(file.lastIndexOf('.') + 1).toLowerCase();
  return LANGUAGE_BY_EXTENSION[ext] ?? '';
}

function fenceFor(code: string): string {
  const longest = Math.max(0, ...(code.match(/`+/g) ?? []).map((run) => run.length));
  return '`'.repeat(Math.max(3, longest + 1));
}

/** Renders marks as a Markdown report grouped by level (spec §3.1). */
export function exportMarkdown(
  marks: readonly Mark[],
  options: MarkdownExportOptions = {},
): string {
  const lines: string[] = [`# ${options.title ?? 'Faultline report'}`, ''];
  if (options.generatedAt) lines.push(`_Generated ${options.generatedAt}_`, '');
  if (marks.length === 0) {
    lines.push('No marks.', '');
    return lines.join('\n');
  }

  const sorted = sortMarks(marks);
  for (const level of LEVELS) {
    const group = sorted.filter((m) => m.level === level);
    if (group.length === 0) continue;
    lines.push(`## ${LEVEL_LABELS[level]} (${group.length})`, '');
    for (const mark of group) {
      const path = options.displayPath?.(mark) ?? mark.file;
      const where = `${path}:${mark.span.start.line + 1}`;
      lines.push(`### \`${where}\`${mark.stale ? ' (changed)' : ''}`, '');
      if (mark.note) lines.push(...mark.note.split(/\r?\n/).map((l) => `> ${l}`), '');
      const code = options.snippet?.(mark) ?? mark.text;
      if (code.length > 0) {
        const fence = fenceFor(code);
        lines.push(fence + languageFor(mark.file), code.replace(/\s+$/, ''), fence, '');
      }
    }
  }
  return lines.join('\n');
}
