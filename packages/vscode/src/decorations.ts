import {
  DEFAULT_COLORS,
  LEVEL_LABELS,
  LEVELS,
  STALE_COLOR,
  type Level,
  type Mark,
} from '@faultline/core';
import * as vscode from 'vscode';
import type { MarkStore } from './store';

export type Style = Level | 'stale';
const STYLES: readonly Style[] = [...LEVELS, 'stale'];

const DIAGNOSTIC_SEVERITY: Record<Level, vscode.DiagnosticSeverity> = {
  danger: vscode.DiagnosticSeverity.Error,
  suspect: vscode.DiagnosticSeverity.Warning,
  note: vscode.DiagnosticSeverity.Information,
  verified: vscode.DiagnosticSeverity.Hint,
};

export function colorFor(style: Style, scope?: vscode.ConfigurationScope): string {
  if (style === 'stale') return STALE_COLOR;
  const value = vscode.workspace
    .getConfiguration('faultline', scope)
    .get<string>(`colors.${style}`);
  return value && /^#[0-9a-f]{3,8}$/i.test(value) ? value : DEFAULT_COLORS[style];
}

export function styleOf(mark: Mark): Style {
  return mark.stale ? 'stale' : mark.level;
}

export function toRange(mark: Mark): vscode.Range {
  const { start, end } = mark.span;
  return new vscode.Range(start.line, start.character, end.line, end.character);
}

export type MarkStyle = 'gutter' | 'underline' | 'both';

/** Which parts to draw for a `faultline.markStyle` value; unknown values fall back to the default, `gutter`. */
export function markStyleParts(value: string | undefined): { gutter: boolean; underline: boolean } {
  switch (value) {
    case 'underline':
      return { gutter: false, underline: true };
    case 'both':
      return { gutter: true, underline: true };
    default:
      return { gutter: true, underline: false };
  }
}

/** Generates coloured dot icons in global storage, with the colour in the file name to bust VS Code's cache. */
export class IconCache {
  private readonly written = new Set<string>();

  constructor(private readonly dir: vscode.Uri) {}

  async ensure(color: string): Promise<vscode.Uri> {
    const name = `dot-${color.replace('#', '').toLowerCase()}.svg`;
    const uri = vscode.Uri.joinPath(this.dir, name);
    if (!this.written.has(name)) {
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 16 16"><circle cx="8" cy="8" r="4" fill="${color}"/></svg>`;
      await vscode.workspace.fs.createDirectory(this.dir);
      await vscode.workspace.fs.writeFile(uri, new TextEncoder().encode(svg));
      this.written.add(name);
    }
    return uri;
  }

  async forStyle(style: Style): Promise<vscode.Uri> {
    return this.ensure(colorFor(style));
  }
}

function escapeMarkdown(text: string): string {
  return text.replace(/[\\`*_{}[\]()#+\-.!|<>]/g, '\\$&');
}

/** Paints underlines, gutter dots, overview ruler marks and hovers; optionally publishes diagnostics. */
export class Decorator implements vscode.Disposable {
  private types = new Map<Style, vscode.TextEditorDecorationType>();
  private visible = true;
  private readonly diagnostics = vscode.languages.createDiagnosticCollection('faultline');
  private readonly disposables: vscode.Disposable[] = [this.diagnostics];

  constructor(
    private readonly store: MarkStore,
    private readonly icons: IconCache,
  ) {
    this.disposables.push(
      store.onDidChange(() => this.refresh()),
      vscode.window.onDidChangeVisibleTextEditors(() => this.paintAll()),
      vscode.workspace.onDidChangeConfiguration(async (e) => {
        if (e.affectsConfiguration('faultline')) {
          await this.createTypes();
          this.refresh();
        }
      }),
    );
  }

  async init(): Promise<void> {
    await this.createTypes();
    this.refresh();
  }

  get isVisible(): boolean {
    return this.visible;
  }

  setVisible(visible: boolean): void {
    this.visible = visible;
    void vscode.commands.executeCommand('setContext', 'faultline.hidden', !visible);
    this.refresh();
  }

  private async createTypes(): Promise<void> {
    const config = vscode.workspace.getConfiguration('faultline');
    const underline = config.get<string>('underlineStyle', 'wavy');
    const background = config.get<boolean>('highlightBackground', false);
    const { gutter, underline: underlined } = markStyleParts(config.get<string>('markStyle'));

    const next = new Map<Style, vscode.TextEditorDecorationType>();
    for (const style of STYLES) {
      const color = colorFor(style);
      const line = style === 'stale' ? 'dotted' : underline;
      next.set(
        style,
        vscode.window.createTextEditorDecorationType({
          textDecoration: underlined
            ? `underline ${line} ${color} 2px; text-underline-offset: 3px`
            : undefined,
          backgroundColor: background && color.length === 7 ? `${color}1f` : undefined,
          gutterIconPath: gutter ? await this.icons.ensure(color) : undefined,
          gutterIconSize: 'contain',
          overviewRulerColor: color,
          overviewRulerLane: vscode.OverviewRulerLane.Right,
          rangeBehavior: vscode.DecorationRangeBehavior.ClosedClosed,
          after:
            style === 'stale'
              ? { contentText: ' ⟲ changed', color, fontStyle: 'italic', margin: '0 0 0 0.5em' }
              : undefined,
        }),
      );
    }
    for (const type of this.types.values()) type.dispose();
    this.types = next;
  }

  refresh(): void {
    this.paintAll();
    this.publishDiagnostics();
  }

  private paintAll(): void {
    for (const editor of vscode.window.visibleTextEditors) this.paint(editor);
  }

  private paint(editor: vscode.TextEditor): void {
    const byStyle = new Map<Style, vscode.DecorationOptions[]>(STYLES.map((s) => [s, []]));
    if (this.visible) {
      for (const mark of this.store.marksFor(editor.document.uri)) {
        byStyle.get(styleOf(mark))?.push({ range: toRange(mark), hoverMessage: this.hover(mark) });
      }
    }
    for (const [style, options] of byStyle) {
      const type = this.types.get(style);
      if (type) editor.setDecorations(type, options);
    }
  }

  hover(mark: Mark): vscode.MarkdownString {
    const md = new vscode.MarkdownString(undefined, true);
    md.isTrusted = { enabledCommands: ['faultline.removeById', 'faultline.confirmById'] };
    md.supportThemeIcons = true;
    const created = new Date(mark.createdAt);
    const when = Number.isNaN(created.getTime()) ? mark.createdAt : created.toLocaleString();
    md.appendMarkdown(`**Faultline · ${LEVEL_LABELS[mark.level]}**`);
    if (mark.stale) md.appendMarkdown(' · ⟲ _changed_');
    md.appendMarkdown(`\n\n`);
    if (mark.note) md.appendMarkdown(`${escapeMarkdown(mark.note)}\n\n`);
    md.appendMarkdown(`_Marked ${escapeMarkdown(when)}_\n\n`);
    const arg = encodeURIComponent(JSON.stringify([mark.id]));
    md.appendMarkdown(`[$(trash) Remove](command:faultline.removeById?${arg})`);
    if (mark.stale)
      md.appendMarkdown(` · [$(check) Still valid](command:faultline.confirmById?${arg})`);
    return md;
  }

  private publishDiagnostics(): void {
    this.diagnostics.clear();
    if (
      !this.visible ||
      !vscode.workspace.getConfiguration('faultline').get<boolean>('showInProblems', false)
    ) {
      return;
    }
    const byUri = new Map<string, { uri: vscode.Uri; items: vscode.Diagnostic[] }>();
    for (const mark of this.store.all()) {
      const uri = this.store.uriOf(mark);
      const key = uri.toString();
      if (!byUri.has(key)) byUri.set(key, { uri, items: [] });
      const message = `${LEVEL_LABELS[mark.level]}${mark.stale ? ' (changed)' : ''}${mark.note ? `: ${mark.note}` : ''}`;
      const diagnostic = new vscode.Diagnostic(
        toRange(mark),
        message,
        DIAGNOSTIC_SEVERITY[mark.level],
      );
      diagnostic.source = 'faultline';
      byUri.get(key)?.items.push(diagnostic);
    }
    for (const { uri, items } of byUri.values()) this.diagnostics.set(uri, items);
  }

  dispose(): void {
    for (const type of this.types.values()) type.dispose();
    for (const d of this.disposables) d.dispose();
  }
}
