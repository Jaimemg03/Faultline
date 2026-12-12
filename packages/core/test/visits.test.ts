import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { uncoveredLines, VisitLog } from '../src/visits';

const span = (a: number, b: number) => ({
  start: { line: a, character: 0 },
  end: { line: b, character: 1 },
});

describe('VisitLog', () => {
  it('keeps first-visit order without duplicates', () => {
    const log = new VisitLog();
    log.add({ file: 'f', line: 3 });
    log.add({ file: 'g', line: 1 });
    log.add({ file: 'f', line: 3 });
    log.add({ file: 'f', line: -1 });
    assert.deepEqual(log.visits(), [
      { file: 'f', line: 3 },
      { file: 'g', line: 1 },
    ]);
    assert.equal(log.size, 2);
    assert.equal(log.hadException, false);
  });

  it('remembers an exception', () => {
    const log = new VisitLog();
    log.markException();
    assert.equal(log.hadException, true);
  });
});

describe('uncoveredLines', () => {
  it('skips lines inside marks of the same level only', () => {
    const marks = [
      { level: 'verified' as const, span: span(2, 4) },
      { level: 'danger' as const, span: span(7, 7) },
    ];
    assert.deepEqual(uncoveredLines([1, 2, 4, 5, 7, 7], marks, 'verified'), [1, 5, 7]);
  });
});
