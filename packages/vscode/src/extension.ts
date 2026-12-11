import type { Mark } from '@faultline/core';
import * as vscode from 'vscode';
import { Commands } from './commands';
import { Decorator, IconCache } from './decorations';
import { MarkStore } from './store';
import { Tracker } from './tracker';
import { TreeProvider } from './tree';

let store: MarkStore | undefined;

/** Small API returned from `activate`, used by the integration tests. */
export interface FaultlineApi {
  marks(): Mark[];
  flush(): Promise<void>;
}

export async function activate(context: vscode.ExtensionContext): Promise<FaultlineApi> {
  const log = vscode.window.createOutputChannel('Faultline', { log: true });
  context.subscriptions.push(log);

  store = new MarkStore(context, log);
  const icons = new IconCache(vscode.Uri.joinPath(context.globalStorageUri, 'icons'));
  const decorator = new Decorator(store, icons);
  const tracker = new Tracker(store);
  const tree = new TreeProvider(store, icons);
  context.subscriptions.push(store, decorator, tracker, tree);

  await store.load();
  tracker.start();
  await decorator.init();

  context.subscriptions.push(vscode.window.registerTreeDataProvider('faultline.marks', tree));
  new Commands(store, decorator).register(context);

  const s = store;
  return { marks: () => s.all(), flush: () => s.flush() };
}

export async function deactivate(): Promise<void> {
  await store?.flush();
}
