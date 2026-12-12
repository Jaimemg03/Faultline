import { uncoveredLines, VisitLog } from '@faultline/core';
import * as vscode from 'vscode';
import { lineIsMarked, markLines, shortLocation } from './lineMarks';
import type { MarkStore } from './store';

/** A source line in the editor (zero-based). */
interface Loc {
  uri: vscode.Uri;
  line: number;
}

/** The parts of DAP messages we read. */
interface DapSource {
  path?: string;
}
interface DapFrame {
  id: number;
  line: number;
  source?: DapSource;
}
interface DapMessage {
  type?: string;
  event?: string;
  command?: string;
  success?: boolean;
  body?: {
    reason?: string;
    threadId?: number;
    description?: string;
    text?: string;
    stackFrames?: DapFrame[];
    threads?: { id: number }[];
  };
}

/** Converts a DAP source path (file path or URI) to an editor URI. */
export function sourceToUri(source: DapSource | undefined): vscode.Uri | undefined {
  const p = source?.path;
  if (!p) return undefined;
  if (/^[a-zA-Z]:[\\/]/.test(p) || p.startsWith('/') || p.startsWith('\\')) {
    return vscode.Uri.file(p);
  }
  if (/^[a-zA-Z][\w+.-]+:/.test(p)) return vscode.Uri.parse(p);
  return vscode.Uri.file(p);
}

function frameToLoc(frame: DapFrame | undefined): Loc | undefined {
  const uri = sourceToUri(frame?.source);
  // VS Code always initialises adapters with linesStartAt1: true.
  if (!uri || !frame || frame.line < 1) return undefined;
  return { uri, line: frame.line - 1 };
}

/**
 * Debugger integration (spec §3.2): offers a Danger mark on exceptions, records the lines a
 * session stopped on to offer Verified marks when it ends cleanly, and marks the current
 * stopped line as Verified on demand.
 */
export class DebugIntegration implements vscode.Disposable {
  private readonly logs = new Map<string, VisitLog>();
  /** frameId → location, from the stackTrace responses each session sent. */
  private readonly frames = new Map<string, Map<number, Loc>>();
  private readonly lastStop = new Map<string, Loc>();
  private readonly disposables: vscode.Disposable[] = [];

  constructor(private readonly store: MarkStore) {
    this.disposables.push(
      vscode.debug.registerDebugAdapterTrackerFactory('*', {
        createDebugAdapterTracker: (session) => ({
          onDidSendMessage: (msg: DapMessage) => this.onMessage(session, msg),
        }),
      }),
      vscode.debug.onDidStartDebugSession((s) => this.logs.set(s.id, new VisitLog())),
      vscode.debug.onDidTerminateDebugSession((s) => void this.onTerminate(s)),
    );
  }

  register(context: vscode.ExtensionContext): void {
    context.subscriptions.push(
      vscode.commands.registerCommand('faultline.markStoppedLineVerified', () =>
        this.markStoppedLineVerified(),
      ),
    );
  }

  private config() {
    return vscode.workspace.getConfiguration('faultline.debug');
  }

  private logFor(session: vscode.DebugSession): VisitLog {
    let log = this.logs.get(session.id);
    if (!log) this.logs.set(session.id, (log = new VisitLog()));
    return log;
  }

  private onMessage(session: vscode.DebugSession, msg: DapMessage): void {
    if (msg.type === 'event' && msg.event === 'stopped') {
      void this.onStopped(session, msg).catch(() => undefined);
    } else if (msg.type === 'response' && msg.command === 'stackTrace' && msg.success) {
      let cache = this.frames.get(session.id);
      if (!cache) this.frames.set(session.id, (cache = new Map()));
      for (const frame of msg.body?.stackFrames ?? []) {
        const loc = frameToLoc(frame);
        if (loc) cache.set(frame.id, loc);
      }
    } else if (msg.type === 'event' && msg.event === 'continued') {
      this.frames.get(session.id)?.clear();
    }
  }

  private async topFrame(
    session: vscode.DebugSession,
    threadId?: number,
  ): Promise<Loc | undefined> {
    let id = threadId;
    if (id === undefined) {
      const res = (await session.customRequest('threads')) as DapMessage['body'];
      id = res?.threads?.[0]?.id;
      if (id === undefined) return undefined;
    }
    const res = (await session.customRequest('stackTrace', {
      threadId: id,
      startFrame: 0,
      levels: 1,
    })) as DapMessage['body'];
    return frameToLoc(res?.stackFrames?.[0]);
  }

  private async onStopped(session: vscode.DebugSession, msg: DapMessage): Promise<void> {
    const body = msg.body ?? {};
    const loc = await this.topFrame(session, body.threadId);
    if (loc) this.lastStop.set(session.id, loc);
    const log = this.logFor(session);
    if (body.reason === 'exception') {
      log.markException();
      if (loc && this.config().get<boolean>('offerDangerOnException', true)) {
        await this.offerDanger(loc, body.description ?? body.text);
      }
      return;
    }
    if (loc) log.add({ file: loc.uri.toString(), line: loc.line });
  }

  private async offerDanger(loc: Loc, description?: string): Promise<void> {
    if (lineIsMarked(this.store, loc.uri, loc.line, 'danger')) return;
    const markIt = 'Mark as Danger';
    const withNote = 'Mark with Note…';
    const answer = await vscode.window.showWarningMessage(
      `Faultline: stopped on an exception at ${shortLocation(loc.uri, loc.line)}. Mark the line as Danger?`,
      markIt,
      withNote,
    );
    if (answer === markIt) {
      await markLines(this.store, loc.uri, [loc.line], 'danger', description?.trim() || undefined);
    } else if (answer === withNote) {
      const note = await vscode.window.showInputBox({
        prompt: 'Faultline: note for this Danger mark',
        value: description?.trim() ?? '',
      });
      if (note === undefined) return;
      await markLines(this.store, loc.uri, [loc.line], 'danger', note.trim() || undefined);
    }
  }

  private async onTerminate(session: vscode.DebugSession): Promise<void> {
    const log = this.logs.get(session.id);
    this.logs.delete(session.id);
    this.frames.delete(session.id);
    this.lastStop.delete(session.id);
    if (!log || log.hadException || log.size === 0) return;
    if (!this.config().get<boolean>('offerVerifiedOnSessionEnd', true)) return;

    const byFile = new Map<string, number[]>();
    for (const v of log.visits()) byFile.set(v.file, [...(byFile.get(v.file) ?? []), v.line]);
    const candidates: Loc[] = [];
    for (const [file, lines] of byFile) {
      const uri = vscode.Uri.parse(file);
      for (const line of uncoveredLines(lines, this.store.marksFor(uri), 'verified')) {
        candidates.push({ uri, line });
      }
    }
    if (candidates.length === 0) return;

    const choose = 'Choose Lines…';
    const never = "Don't Ask Again";
    const n = candidates.length;
    const answer = await vscode.window.showInformationMessage(
      `Faultline: "${session.name}" ended without exceptions. Mark the ${n} line${n === 1 ? '' : 's'} it stopped on as Verified?`,
      choose,
      never,
    );
    if (answer === never) {
      await this.config().update(
        'offerVerifiedOnSessionEnd',
        false,
        vscode.ConfigurationTarget.Global,
      );
      return;
    }
    if (answer !== choose) return;
    await this.pickAndMarkVerified(candidates);
  }

  private async pickAndMarkVerified(candidates: Loc[]): Promise<void> {
    const items = await Promise.all(
      candidates.map(async (loc) => {
        let text = '';
        try {
          const doc = await vscode.workspace.openTextDocument(loc.uri);
          text = doc.lineAt(loc.line).text.trim();
        } catch {
          // File not readable: show the location alone.
        }
        return {
          label: shortLocation(loc.uri, loc.line),
          description: text,
          detail: vscode.workspace.asRelativePath(loc.uri),
          picked: true,
          loc,
        };
      }),
    );
    const picked = await vscode.window.showQuickPick(items, {
      canPickMany: true,
      placeHolder: 'Faultline: lines to mark as Verified',
    });
    if (!picked || picked.length === 0) return;
    const byUri = new Map<string, Loc[]>();
    for (const p of picked)
      byUri.set(p.loc.uri.toString(), [...(byUri.get(p.loc.uri.toString()) ?? []), p.loc]);
    for (const locs of byUri.values()) {
      await markLines(
        this.store,
        locs[0]!.uri,
        locs.map((l) => l.line),
        'verified',
      );
    }
  }

  /** Location of the frame selected in the Call Stack, or of the last stop. */
  private async currentLocation(): Promise<Loc | undefined> {
    const item = vscode.debug.activeStackItem;
    if (item instanceof vscode.DebugStackFrame) {
      const cached = this.frames.get(item.session.id)?.get(item.frameId);
      if (cached) return cached;
      try {
        const res = (await item.session.customRequest('stackTrace', {
          threadId: item.threadId,
          startFrame: 0,
          levels: 50,
        })) as DapMessage['body'];
        const frame = res?.stackFrames?.find((f) => f.id === item.frameId);
        const loc = frameToLoc(frame);
        if (loc) return loc;
      } catch {
        // Fall back to the last stop.
      }
    }
    const session = item?.session ?? vscode.debug.activeDebugSession;
    return session ? this.lastStop.get(session.id) : undefined;
  }

  private async markStoppedLineVerified(): Promise<void> {
    const loc = await this.currentLocation();
    if (!loc) {
      void vscode.window.showInformationMessage(
        'Faultline: the debugger is not stopped on a line.',
      );
      return;
    }
    if (lineIsMarked(this.store, loc.uri, loc.line, 'verified')) {
      void vscode.window.showInformationMessage(
        `Faultline: ${shortLocation(loc.uri, loc.line)} is already Verified.`,
      );
      return;
    }
    await markLines(this.store, loc.uri, [loc.line], 'verified');
  }

  dispose(): void {
    for (const d of this.disposables) d.dispose();
  }
}
