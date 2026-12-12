import {
  describeFilter,
  isFilterActive,
  LEVEL_LABELS,
  LEVELS,
  matchesFilter,
  normalizeFilter,
  sortMarks,
  type Level,
  type Mark,
  type MarkFilter,
} from '@faultline/core';
import * as vscode from 'vscode';
import { styleOf, type IconCache } from './decorations';
import type { MarkStore } from './store';

export type Node = { kind: 'level'; level: Level } | { kind: 'mark'; markId: string };

const FILTER_STATE_KEY = 'faultline.filter';

/** Side panel in Run & Debug: marks grouped by level, with counts (spec §3.1). */
export class TreeProvider implements vscode.TreeDataProvider<Node>, vscode.Disposable {
  private readonly emitter = new vscode.EventEmitter<Node | undefined>();
  readonly onDidChangeTreeData = this.emitter.event;
  private readonly disposables: vscode.Disposable[] = [this.emitter];
  /** Panel filter (spec §3.2). `file` holds the document URI, unique across folders. */
  private filterState: MarkFilter;
  private view: vscode.TreeView<Node> | undefined;

  constructor(
    private readonly store: MarkStore,
    private readonly icons: IconCache,
    private readonly memento: vscode.Memento,
  ) {
    this.filterState = normalizeFilter(memento.get(FILTER_STATE_KEY));
    this.disposables.push(
      store.onDidChange(() => this.refresh()),
      vscode.workspace.onDidChangeConfiguration((e) => {
        if (e.affectsConfiguration('faultline.colors')) this.refresh();
      }),
    );
  }

  attach(view: vscode.TreeView<Node>): void {
    this.view = view;
    this.refresh();
  }

  get filter(): MarkFilter {
    return this.filterState;
  }

  setFilter(filter: MarkFilter): void {
    this.filterState = normalizeFilter(filter);
    void this.memento.update(
      FILTER_STATE_KEY,
      isFilterActive(this.filterState) ? this.filterState : undefined,
    );
    this.refresh();
  }

  private refresh(): void {
    const active = isFilterActive(this.filterState);
    void vscode.commands.executeCommand('setContext', 'faultline.filterActive', active);
    void vscode.commands.executeCommand(
      'setContext',
      'faultline.staleOnly',
      this.filterState.staleOnly === true,
    );
    if (this.view) {
      this.view.description = describeFilter(this.filterState, (uri) => this.displayFile(uri));
      this.view.message =
        active && this.store.size > 0 && this.visible().length === 0
          ? 'No marks match the filter.'
          : undefined;
    }
    this.emitter.fire(undefined);
  }

  /** Key used by the file filter. */
  fileKey(mark: Mark): string {
    return this.store.uriOf(mark).toString();
  }

  /** Files that have marks: file key → display path. */
  fileChoices(): Map<string, string> {
    const files = new Map<string, string>();
    for (const m of this.store.all()) files.set(this.fileKey(m), this.store.displayPath(m));
    return files;
  }

  displayFile(uri: string): string {
    const mark = this.store.all().find((m) => this.fileKey(m) === uri);
    return mark ? this.store.displayPath(mark) : vscode.Uri.parse(uri).path;
  }

  /** Marks that pass the filter. */
  visible(): Mark[] {
    return this.store
      .all()
      .filter((m) => matchesFilter({ ...m, file: this.fileKey(m) }, this.filterState));
  }

  getChildren(node?: Node): Node[] {
    const marks = this.visible();
    if (!node) {
      return LEVELS.filter((level) => marks.some((m) => m.level === level)).map((level) => ({
        kind: 'level',
        level,
      }));
    }
    if (node.kind === 'level') {
      return sortMarks(marks.filter((m) => m.level === node.level)).map((m) => ({
        kind: 'mark',
        markId: m.id,
      }));
    }
    return [];
  }

  async getTreeItem(node: Node): Promise<vscode.TreeItem> {
    if (node.kind === 'level') {
      const count = this.visible().filter((m) => m.level === node.level).length;
      const item = new vscode.TreeItem(
        LEVEL_LABELS[node.level],
        vscode.TreeItemCollapsibleState.Expanded,
      );
      item.id = `level:${node.level}`;
      item.description = String(count);
      item.iconPath = await this.icons.forStyle(node.level);
      item.contextValue = 'faultline.level';
      return item;
    }
    const mark = this.store.get(node.markId);
    if (!mark) return new vscode.TreeItem('(removed)');
    return this.markItem(mark);
  }

  private async markItem(mark: Mark): Promise<vscode.TreeItem> {
    const path = this.store.displayPath(mark);
    const base = path.slice(path.lastIndexOf('/') + 1);
    const item = new vscode.TreeItem(`${base}:${mark.span.start.line + 1}`);
    item.id = `mark:${mark.id}`;
    const firstLine = mark.text.trim().split(/\r?\n/)[0] ?? '';
    item.description = [mark.stale ? '⟲ changed' : '', mark.note ?? firstLine]
      .filter(Boolean)
      .join(' · ');
    const tooltip = new vscode.MarkdownString();
    tooltip.appendMarkdown(
      `**${LEVEL_LABELS[mark.level]}**${mark.stale ? ' · ⟲ changed' : ''}\n\n`,
    );
    tooltip.appendText(`${path}:${mark.span.start.line + 1}`);
    if (mark.note) tooltip.appendMarkdown('\n\n').appendText(mark.note);
    if (mark.text) tooltip.appendMarkdown('\n\n').appendCodeblock(mark.text.slice(0, 500));
    item.tooltip = tooltip;
    item.iconPath = await this.icons.forStyle(styleOf(mark));
    item.contextValue = mark.stale ? 'faultline.mark.stale' : 'faultline.mark';
    item.command = {
      command: 'faultline.reveal',
      title: 'Reveal Mark',
      arguments: [mark.id],
    };
    return item;
  }

  getParent(node: Node): Node | undefined {
    if (node.kind === 'level') return undefined;
    const mark = this.store.get(node.markId);
    return mark ? { kind: 'level', level: mark.level } : undefined;
  }

  dispose(): void {
    for (const d of this.disposables) d.dispose();
  }
}

/** Panel filter commands (spec §3.2): by level, by file, only changed marks. */
export function registerFilterCommands(context: vscode.ExtensionContext, tree: TreeProvider): void {
  const reg = (id: string, fn: () => unknown) =>
    context.subscriptions.push(vscode.commands.registerCommand(id, fn));

  reg('faultline.filterByLevel', async () => {
    const current = tree.filter.levels ?? [];
    const picked = await vscode.window.showQuickPick(
      LEVELS.map((level) => ({
        label: LEVEL_LABELS[level],
        picked: current.length === 0 || current.includes(level),
        level,
      })),
      { canPickMany: true, placeHolder: 'Faultline: levels to show' },
    );
    if (!picked) return;
    tree.setFilter({ ...tree.filter, levels: picked.map((p) => p.level) });
  });

  reg('faultline.filterByFile', async () => {
    const files = tree.fileChoices();
    const all = { label: '$(files) All files', key: undefined as string | undefined };
    const items = [
      all,
      ...[...files.entries()]
        .sort((a, b) => a[1].localeCompare(b[1]))
        .map(([key, label]) => ({
          label,
          description: key === tree.filter.file ? '(current)' : undefined,
          key: key as string | undefined,
        })),
    ];
    const picked = await vscode.window.showQuickPick(items, {
      placeHolder: 'Faultline: show marks of one file',
    });
    if (!picked) return;
    const next = { ...tree.filter };
    if (picked.key === undefined) delete next.file;
    else next.file = picked.key;
    tree.setFilter(next);
  });

  const toggleStale = () => tree.setFilter({ ...tree.filter, staleOnly: !tree.filter.staleOnly });
  reg('faultline.showOnlyChanged', toggleStale);
  reg('faultline.showAllStates', toggleStale);
  reg('faultline.clearFilter', () => tree.setFilter({}));
}
