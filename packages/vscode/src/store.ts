import { emptyMarksFile, parseMarksFile, serializeMarksFile, type Mark } from '@faultline/core';
import * as path from 'node:path';
import * as vscode from 'vscode';

/** Key of the bucket a mark is persisted in: a workspace folder URI, or `GLOBAL` for loose files. */
type BucketKey = string;
const GLOBAL: BucketKey = '<global>';
const GLOBAL_STATE_KEY = 'faultline.looseMarks';
const SAVE_DELAY_MS = 400;
const RELOAD_DELAY_MS = 100;

export type MarkPatch = Partial<Omit<Mark, 'id' | 'file' | 'createdAt'>>;

export interface StoreChangeEvent {
  /**
   * `tracker`: the tracker produced the change, so it does not rebuild its own cache.
   * `external`: the marks file changed on disk (git, another editor), so open documents
   * must be re-anchored.
   */
  source?: 'tracker' | 'external';
}

interface Entry {
  mark: Mark;
  bucket: BucketKey;
}

/** Single source of truth for marks: memory + persistence + change events. */
export class MarkStore implements vscode.Disposable {
  private readonly entries = new Map<string, Entry>();
  private readonly dirty = new Set<BucketKey>();
  /** Folders whose storage file exists (or that ever had marks); empty files are never created elsewhere. */
  private readonly hasFile = new Set<BucketKey>();
  private saveTimer: ReturnType<typeof setTimeout> | undefined;
  /** Content last read from or written to each folder's file, to ignore our own writes. */
  private readonly lastText = new Map<BucketKey, string>();
  private readonly watchers = new Map<BucketKey, vscode.Disposable>();
  private readonly reloadTimers = new Map<BucketKey, ReturnType<typeof setTimeout>>();
  private readonly emitter = new vscode.EventEmitter<StoreChangeEvent>();
  private readonly disposables: vscode.Disposable[] = [this.emitter];

  readonly onDidChange = this.emitter.event;

  constructor(
    private readonly context: vscode.ExtensionContext,
    private readonly log: vscode.LogOutputChannel,
  ) {
    this.disposables.push(
      vscode.workspace.onDidChangeWorkspaceFolders(async (e) => {
        for (const folder of e.removed) this.dropBucket(folder.uri.toString());
        for (const folder of e.added) {
          await this.loadFolder(folder);
          this.watch(folder);
        }
        this.emitter.fire({});
      }),
      vscode.workspace.onDidChangeConfiguration(async (e) => {
        if (!e.affectsConfiguration('faultline.storageFile')) return;
        await this.flush();
        for (const folder of vscode.workspace.workspaceFolders ?? []) {
          this.dropBucket(folder.uri.toString());
          await this.loadFolder(folder);
          this.watch(folder);
        }
        this.emitter.fire({ source: 'external' });
      }),
    );
  }

  async load(): Promise<void> {
    const loose = this.context.globalState.get<string>(GLOBAL_STATE_KEY);
    if (loose) this.ingest(GLOBAL, loose, 'global state');
    for (const folder of vscode.workspace.workspaceFolders ?? []) {
      await this.loadFolder(folder);
      this.watch(folder);
    }
    this.emitter.fire({});
  }

  private storageUri(folder: vscode.WorkspaceFolder): vscode.Uri {
    const rel = vscode.workspace
      .getConfiguration('faultline', folder.uri)
      .get<string>('storageFile', '.vscode/faultline.json');
    return vscode.Uri.joinPath(folder.uri, ...rel.split(/[\\/]+/).filter(Boolean));
  }

  private async readStorage(folder: vscode.WorkspaceFolder): Promise<string | undefined> {
    try {
      return new TextDecoder().decode(await vscode.workspace.fs.readFile(this.storageUri(folder)));
    } catch {
      return undefined; // No marks file (yet) for this folder.
    }
  }

  private async loadFolder(folder: vscode.WorkspaceFolder): Promise<void> {
    const key = folder.uri.toString();
    const text = await this.readStorage(folder);
    if (text === undefined) return;
    this.hasFile.add(key);
    this.lastText.set(key, text);
    this.ingest(key, text, this.storageUri(folder).fsPath);
  }

  /** Watches the folder's marks file to pick up changes made by git or another editor. */
  private watch(folder: vscode.WorkspaceFolder): void {
    const key = folder.uri.toString();
    this.watchers.get(key)?.dispose();
    const rel = path.posix.relative(folder.uri.path, this.storageUri(folder).path);
    const watcher = vscode.workspace.createFileSystemWatcher(
      new vscode.RelativePattern(folder, rel),
    );
    const schedule = () => {
      const pending = this.reloadTimers.get(key);
      if (pending) clearTimeout(pending);
      this.reloadTimers.set(
        key,
        setTimeout(() => {
          this.reloadTimers.delete(key);
          void this.reloadFolder(folder);
        }, RELOAD_DELAY_MS),
      );
    };
    this.watchers.set(
      key,
      vscode.Disposable.from(
        watcher,
        watcher.onDidChange(schedule),
        watcher.onDidCreate(schedule),
        watcher.onDidDelete(schedule),
      ),
    );
  }

  /** Re-reads a folder's marks file after an outside change; the file on disk wins. */
  async reloadFolder(folder: vscode.WorkspaceFolder): Promise<void> {
    const key = folder.uri.toString();
    const text = await this.readStorage(folder);
    if (text === this.lastText.get(key)) return; // Our own write, or nothing new.
    if (this.dirty.has(key)) {
      this.log.warn(
        `${this.storageUri(folder).fsPath} changed on disk; unsaved mark changes dropped.`,
      );
    }
    for (const [id, entry] of this.entries) if (entry.bucket === key) this.entries.delete(id);
    this.dirty.delete(key);
    if (text === undefined) {
      this.hasFile.delete(key);
      this.lastText.delete(key);
    } else {
      this.hasFile.add(key);
      this.lastText.set(key, text);
      this.ingest(key, text, this.storageUri(folder).fsPath);
    }
    this.log.info(`Reloaded marks from ${this.storageUri(folder).fsPath}`);
    this.emitter.fire({ source: 'external' });
  }

  private ingest(bucket: BucketKey, json: string, source: string): void {
    const { file, errors } = parseMarksFile(json);
    for (const error of errors) this.log.warn(`${source}: ${error}`);
    for (const mark of file.marks) this.entries.set(mark.id, { mark, bucket });
  }

  private dropBucket(bucket: BucketKey): void {
    for (const [id, entry] of this.entries) if (entry.bucket === bucket) this.entries.delete(id);
    this.hasFile.delete(bucket);
    this.dirty.delete(bucket);
    this.lastText.delete(bucket);
    this.watchers.get(bucket)?.dispose();
    this.watchers.delete(bucket);
  }

  // ---- Queries -------------------------------------------------------------------------------

  get(id: string): Mark | undefined {
    return this.entries.get(id)?.mark;
  }

  all(): Mark[] {
    return [...this.entries.values()].map((e) => e.mark);
  }

  get size(): number {
    return this.entries.size;
  }

  /** Where a document's marks live, and the `file` value they use. */
  locate(uri: vscode.Uri): { bucket: BucketKey; file: string } {
    const folder = vscode.workspace.getWorkspaceFolder(uri);
    if (!folder) return { bucket: GLOBAL, file: uri.toString() };
    const rel = path.posix.relative(folder.uri.path, uri.path);
    return { bucket: folder.uri.toString(), file: rel };
  }

  uriOf(mark: Mark): vscode.Uri {
    const entry = this.entries.get(mark.id);
    if (!entry || entry.bucket === GLOBAL) return vscode.Uri.parse(mark.file);
    return vscode.Uri.joinPath(vscode.Uri.parse(entry.bucket), ...mark.file.split('/'));
  }

  /** Path for display: relative path, prefixed by the folder name in multi-root workspaces. */
  displayPath(mark: Mark): string {
    const entry = this.entries.get(mark.id);
    if (!entry || entry.bucket === GLOBAL) return this.uriOf(mark).fsPath;
    const folders = vscode.workspace.workspaceFolders ?? [];
    if (folders.length <= 1) return mark.file;
    const folder = folders.find((f) => f.uri.toString() === entry.bucket);
    return folder ? `${folder.name}/${mark.file}` : mark.file;
  }

  marksFor(uri: vscode.Uri): Mark[] {
    const { bucket, file } = this.locate(uri);
    const out: Mark[] = [];
    for (const entry of this.entries.values()) {
      if (entry.bucket === bucket && entry.mark.file === file) out.push(entry.mark);
    }
    return out;
  }

  // ---- Mutations -----------------------------------------------------------------------------

  add(uri: vscode.Uri, marks: Omit<Mark, 'file'>[]): Mark[] {
    const { bucket, file } = this.locate(uri);
    const added = marks.map((m) => ({ ...m, file }));
    for (const mark of added) this.entries.set(mark.id, { mark, bucket });
    this.changed([bucket]);
    return added;
  }

  update(id: string, patch: MarkPatch): void {
    this.updateMany([[id, patch]]);
  }

  /** Applies several patches with a single change event. */
  updateMany(patches: Iterable<[string, MarkPatch]>, event: StoreChangeEvent = {}): void {
    const buckets = new Set<BucketKey>();
    const now = new Date().toISOString();
    for (const [id, patch] of patches) {
      const entry = this.entries.get(id);
      if (!entry) continue;
      const touchesContent =
        patch.level !== undefined ||
        patch.note !== undefined ||
        patch.stale !== undefined ||
        patch.text !== undefined;
      entry.mark = {
        ...entry.mark,
        ...patch,
        updatedAt: touchesContent ? now : entry.mark.updatedAt,
      };
      if (entry.mark.note === '') delete entry.mark.note;
      buckets.add(entry.bucket);
    }
    if (buckets.size > 0) this.changed(buckets, event);
  }

  remove(ids: Iterable<string>): void {
    const buckets = new Set<BucketKey>();
    for (const id of ids) {
      const entry = this.entries.get(id);
      if (!entry) continue;
      this.entries.delete(id);
      buckets.add(entry.bucket);
    }
    if (buckets.size > 0) this.changed(buckets);
  }

  private changed(buckets: Iterable<BucketKey>, event: StoreChangeEvent = {}): void {
    for (const b of buckets) this.dirty.add(b);
    this.scheduleSave();
    this.emitter.fire(event);
  }

  // ---- Persistence ---------------------------------------------------------------------------

  private scheduleSave(): void {
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => void this.flush(), SAVE_DELAY_MS);
  }

  async flush(): Promise<void> {
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = undefined;
    const buckets = [...this.dirty];
    this.dirty.clear();
    for (const bucket of buckets) {
      const marks = [...this.entries.values()]
        .filter((e) => e.bucket === bucket)
        .map((e) => e.mark);
      try {
        if (bucket === GLOBAL) {
          await this.context.globalState.update(
            GLOBAL_STATE_KEY,
            marks.length ? serializeMarksFile(marks) : undefined,
          );
          continue;
        }
        const folder = vscode.workspace.workspaceFolders?.find((f) => f.uri.toString() === bucket);
        if (!folder) continue;
        // Never create an empty file in a folder that never had one.
        if (marks.length === 0 && !this.hasFile.has(bucket)) continue;
        const target = this.storageUri(folder);
        await vscode.workspace.fs.createDirectory(vscode.Uri.joinPath(target, '..'));
        const content = marks.length
          ? serializeMarksFile(marks)
          : serializeMarksFile(emptyMarksFile().marks);
        // Remember it before writing, so the watcher event for this write is ignored.
        this.lastText.set(bucket, content);
        await vscode.workspace.fs.writeFile(target, new TextEncoder().encode(content));
        this.hasFile.add(bucket);
      } catch (err) {
        this.log.error(`Could not save marks: ${(err as Error).message}`);
        this.dirty.add(bucket);
      }
    }
  }

  dispose(): void {
    for (const d of this.disposables) d.dispose();
    for (const w of this.watchers.values()) w.dispose();
    for (const t of this.reloadTimers.values()) clearTimeout(t);
  }
}
