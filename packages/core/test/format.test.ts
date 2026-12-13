import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { exportMarkdown } from '../src/export';
import { parseMarksFile, serializeMarksFile, validateMark } from '../src/format';
import type { Mark } from '../src/types';

const base: Mark = {
  id: 'a1',
  file: 'src/payments/charge.ts',
  level: 'danger',
  span: { start: { line: 41, character: 4 }, end: { line: 47, character: 5 } },
  text: 'if (amount > limit) { }',
  note: 'Double charge when retry meets webhook',
  stale: false,
  createdAt: '2026-12-10T23:30:00.000Z',
  updatedAt: '2026-12-10T23:30:00.000Z',
};

describe('format', () => {
  it('round-trips a file', () => {
    const json = serializeMarksFile([base]);
    const { file, errors } = parseMarksFile(json);
    assert.deepEqual(errors, []);
    assert.deepEqual(file.marks, [base]);
    assert.ok(json.endsWith('\n'));
  });

  it('keeps optional author and source, and omits them when absent', () => {
    const agentMark: Mark = {
      ...base,
      id: 'g1',
      author: 'agent:claude-code',
      source: 'agent-edit',
    };
    const json = serializeMarksFile([agentMark, base]);
    const { file, errors } = parseMarksFile(json);
    assert.deepEqual(errors, []);
    assert.deepEqual(file.marks, [base, agentMark]);
    assert.equal(json.match(/"author"/g)?.length, 1);
    assert.match(validateMark({ ...base, author: 3 }) as string, /author/);
    assert.match(validateMark({ ...base, source: {} }) as string, /source/);
  });

  it('rejects invalid JSON and unknown versions without throwing', () => {
    assert.equal(parseMarksFile('{').errors.length, 1);
    assert.match(parseMarksFile('{"version":2,"marks":[]}').errors[0] ?? '', /version/);
  });

  it('skips invalid and duplicate marks but keeps the rest', () => {
    const json = JSON.stringify({
      version: 1,
      marks: [base, { ...base, level: 'nope', id: 'b' }, base, { ...base, id: 'c' }],
    });
    const { file, errors } = parseMarksFile(json);
    assert.deepEqual(
      file.marks.map((m) => m.id),
      ['a1', 'c'],
    );
    assert.equal(errors.length, 2);
  });

  it('normalises reversed spans, backslashes and empty notes', () => {
    const result = validateMark({
      ...base,
      file: 'src\\x.ts',
      note: '',
      span: { start: base.span.end, end: base.span.start },
    });
    assert.ok(typeof result !== 'string');
    assert.equal(result.file, 'src/x.ts');
    assert.equal(result.note, undefined);
    assert.deepEqual(result.span.start, base.span.start);
  });

  it('serialises sorted by file and position', () => {
    const b: Mark = {
      ...base,
      id: 'b',
      span: { start: { line: 1, character: 0 }, end: { line: 1, character: 1 } },
    };
    const c: Mark = { ...base, id: 'c', file: 'a.ts' };
    const { file } = parseMarksFile(serializeMarksFile([base, b, c]));
    assert.deepEqual(
      file.marks.map((m) => m.id),
      ['c', 'b', 'a1'],
    );
  });
});

describe('exportMarkdown', () => {
  it('groups by level with file:line, note and snippet', () => {
    const marks: Mark[] = [
      { ...base, id: 'v', level: 'verified', note: undefined, text: 'ok()' },
      base,
      { ...base, id: 's', level: 'suspect', stale: true },
    ];
    delete marks[0]!.note;
    const md = exportMarkdown(marks);
    const danger = md.indexOf('## Danger (1)');
    const suspect = md.indexOf('## Suspect (1)');
    const verified = md.indexOf('## Verified (1)');
    assert.ok(danger > 0 && danger < suspect && suspect < verified);
    assert.match(md, /### `src\/payments\/charge\.ts:42`\n/);
    assert.match(md, /\(changed\)/);
    assert.match(md, /> Double charge when retry meets webhook/);
    assert.match(md, /```ts\nif \(amount > limit\) \{ \}\n```/);
    assert.doesNotMatch(md, /## Note/);
  });

  it('uses a longer fence when the snippet contains backticks', () => {
    const md = exportMarkdown([{ ...base, text: 'const s = ```x```;' }]);
    assert.match(md, /````ts\n/);
  });

  it('handles no marks', () => {
    assert.match(exportMarkdown([]), /No marks\./);
  });
});
