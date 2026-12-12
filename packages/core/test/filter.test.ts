import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  describeFilter,
  filterMarks,
  isFilterActive,
  matchesFilter,
  normalizeFilter,
} from '../src/filter';
import type { Level, Mark } from '../src/types';

function mk(id: string, level: Level, file: string, stale = false): Mark {
  return {
    id,
    file,
    level,
    span: { start: { line: 0, character: 0 }, end: { line: 0, character: 1 } },
    text: 'x',
    stale,
    createdAt: '2026-12-12T00:00:00.000Z',
    updatedAt: '2026-12-12T00:00:00.000Z',
  };
}

const marks = [
  mk('a', 'danger', 'src/a.ts'),
  mk('b', 'note', 'src/a.ts', true),
  mk('c', 'danger', 'src/b.ts', true),
  mk('d', 'verified', 'src/b.ts'),
];
const ids = (ms: Mark[]) => ms.map((m) => m.id);

describe('filterMarks', () => {
  it('keeps everything with an empty filter', () => {
    assert.deepEqual(ids(filterMarks(marks, {})), ['a', 'b', 'c', 'd']);
    assert.equal(isFilterActive({}), false);
  });

  it('filters by level', () => {
    assert.deepEqual(ids(filterMarks(marks, { levels: ['danger'] })), ['a', 'c']);
  });

  it('filters by file', () => {
    assert.deepEqual(ids(filterMarks(marks, { file: 'src/b.ts' })), ['c', 'd']);
  });

  it('filters stale only', () => {
    assert.deepEqual(ids(filterMarks(marks, { staleOnly: true })), ['b', 'c']);
  });

  it('combines criteria with AND', () => {
    const f = { levels: ['danger', 'note'] as Level[], file: 'src/a.ts', staleOnly: true };
    assert.deepEqual(ids(filterMarks(marks, f)), ['b']);
    assert.equal(matchesFilter(marks[0]!, f), false);
  });

  it('treats all levels selected as no level filter', () => {
    const f = { levels: ['danger', 'suspect', 'note', 'verified'] as Level[] };
    assert.equal(isFilterActive(f), false);
    assert.equal(describeFilter(f), undefined);
  });
});

describe('describeFilter', () => {
  it('lists levels in severity order, file base name and stale', () => {
    assert.equal(
      describeFilter({ levels: ['note', 'danger'], file: 'src/x/y.ts', staleOnly: true }),
      'Danger, Note · y.ts · changed only',
    );
  });
});

describe('normalizeFilter', () => {
  it('drops unknown values', () => {
    assert.deepEqual(normalizeFilter({ levels: ['danger', 'bogus'], file: 3, staleOnly: 'yes' }), {
      levels: ['danger'],
    });
    assert.deepEqual(normalizeFilter(null), {});
    assert.deepEqual(normalizeFilter({ file: 'a.ts', staleOnly: true }), {
      file: 'a.ts',
      staleOnly: true,
    });
  });
});
