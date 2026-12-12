import type { Mark, MarkFilter } from '@faultline/core';
import * as vscode from 'vscode';
import { Commands } from './commands';
import { Decorator, IconCache } from './decorations';
import { MarkStore } from './store';
import { Tracker } from './tracker';
import { DebugIntegration } from './debug';
import { registerFilterCommands, TreeProvider } from './tree';

let store: MarkStore | undefined;

/** Small API returned from `activate`, used by the integration tests. */
export interface FaultlineApi {
  marks(): Mark[];
  flush(): Promise<void>;
  /** Marks shown in the side panel with the current filter. */
  visibleInPanel(): Mark[];
  setFilter(filter: MarkFilter): void;
}

export async function activate(context: vscode.ExtensionContext): Promise<FaultlineApi> {
  const log = vscode.window.createOutputChannel('Faultline', { log: true });
  context.subscriptions.push(log);

  store = new MarkStore(context, log);
  const icons = new IconCache(vscode.Uri.joinPath(context.globalStorageUri, 'icons'));
  const decorator = new Decorator(store, icons);
  const tracker = new Tracker(store);
  const tree = new TreeProvider(store, icons, context.workspaceState);
  const debug = new DebugIntegration(store);
  context.subscriptions.push(store, decorator, tracker, tree, debug);

  await store.load();
  tracker.start();
  await decorator.init();

  const view = vscode.window.createTreeView('faultline.marks', { treeDataProvider: tree });
  context.subscriptions.push(view);
  tree.attach(view);
  const commands = new Commands(store, decorator);
  commands.register(context);
  debug.register(context);
  registerFilterCommands(context, tree);

  const s = store;
  return {
    marks: () => s.all(),
    flush: () => s.flush(),
    visibleInPanel: () => tree.visible(),
    setFilter: (filter) => tree.setFilter(filter),
  };
}

export async function deactivate(): Promise<void> {
  await store?.flush();
}
