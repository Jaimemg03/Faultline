import { LEVEL_LABELS, LEVELS, sortMarks, type Level, type Mark } from '@faultline/core';
import * as vscode from 'vscode';
import { styleOf, type IconCache } from './decorations';
import type { MarkStore } from './store';

export type Node = { kind: 'level'; level: Level } | { kind: 'mark'; markId: string };

/** Side panel in Run & Debug: marks grouped by level, with counts (spec §3.1). */
export class TreeProvider implements vscode.TreeDataProvider<Node>, vscode.Disposable {
  private readonly emitter = new vscode.EventEmitter<Node | undefined>();
  readonly onDidChangeTreeData = this.emitter.event;
  private readonly disposables: vscode.Disposable[] = [this.emitter];

  constructor(
    private readonly store: MarkStore,
    private readonly icons: IconCache,
  ) {
    this.disposables.push(
      store.onDidChange(() => this.emitter.fire(undefined)),
      vscode.workspace.onDidChangeConfiguration((e) => {
        if (e.affectsConfiguration('faultline.colors')) this.emitter.fire(undefined);
      }),
    );
  }

  getChildren(node?: Node): Node[] {
    if (!node) {
      return LEVELS.filter((level) => this.store.all().some((m) => m.level === level)).map(
        (level) => ({
          kind: 'level',
          level,
        }),
      );
    }
    if (node.kind === 'level') {
      return sortMarks(this.store.all().filter((m) => m.level === node.level)).map((m) => ({
        kind: 'mark',
        markId: m.id,
      }));
    }
    return [];
  }

  async getTreeItem(node: Node): Promise<vscode.TreeItem> {
    if (node.kind === 'level') {
      const count = this.store.all().filter((m) => m.level === node.level).length;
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
