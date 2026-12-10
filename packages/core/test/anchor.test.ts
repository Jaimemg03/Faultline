import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { applyEdits, LineIndex, lineRangeWithoutIndent, relocate, shiftRange } from '../src/anchor';

const mark = { start: 10, end: 20 };
const ins = (offset: number, newLength: number) => ({ offset, length: 0, newLength });
const del = (offset: number, length: number) => ({ offset, length, newLength: 0 });

describe('shiftRange', () => {
  it('shifts on insertion before', () => {
    assert.deepEqual(shiftRange(mark, ins(2, 5)), { start: 15, end: 25, touched: false });
  });

  it('shifts on deletion before', () => {
    assert.deepEqual(shiftRange(mark, del(2, 5)), { start: 5, end: 15, touched: false });
  });

  it('treats a deletion ending exactly at the start as before', () => {
    assert.deepEqual(shiftRange(mark, del(5, 5)), { start: 5, end: 15, touched: false });
  });

  it('treats an insertion exactly at the start as before', () => {
    assert.deepEqual(shiftRange(mark, ins(10, 3)), { start: 13, end: 23, touched: false });
  });

  it('ignores insertion after', () => {
    assert.deepEqual(shiftRange(mark, ins(25, 3)), { start: 10, end: 20, touched: false });
  });

  it('treats an insertion exactly at the end as after', () => {
    assert.deepEqual(shiftRange(mark, ins(20, 3)), { start: 10, end: 20, touched: false });
  });

  it('ignores a deletion starting exactly at the end', () => {
    assert.deepEqual(shiftRange(mark, del(20, 4)), { start: 10, end: 20, touched: false });
  });

  it('grows and touches on insertion inside', () => {
    assert.deepEqual(shiftRange(mark, ins(15, 4)), { start: 10, end: 24, touched: true });
  });

  it('shrinks and touches on deletion inside', () => {
    assert.deepEqual(shiftRange(mark, del(12, 3)), { start: 10, end: 17, touched: true });
  });

  it('touches on replacement inside', () => {
    assert.deepEqual(shiftRange(mark, { offset: 12, length: 2, newLength: 6 }), {
      start: 10,
      end: 24,
      touched: true,
    });
  });

  it('trims on partial overlap at the start', () => {
    // delete [5, 15): 5 chars before the mark and its first 5 chars
    assert.deepEqual(shiftRange(mark, del(5, 10)), { start: 5, end: 10, touched: true });
  });

  it('trims on partial overlap at the end', () => {
    // delete [15, 25)
    assert.deepEqual(shiftRange(mark, del(15, 10)), { start: 10, end: 15, touched: true });
  });

  it('extends to the replacement text on partial overlap', () => {
    // replace [15, 25) with 3 chars: the mark keeps [10,15) plus the 3 new chars
    assert.deepEqual(shiftRange(mark, { offset: 15, length: 10, newLength: 3 }), {
      start: 10,
      end: 18,
      touched: true,
    });
  });

  it('collapses when the whole mark is deleted', () => {
    assert.deepEqual(shiftRange(mark, del(8, 15)), { start: 8, end: 8, touched: true });
  });

  it('covers the replacement when the whole mark is replaced', () => {
    assert.deepEqual(shiftRange(mark, { offset: 10, length: 10, newLength: 4 }), {
      start: 10,
      end: 14,
      touched: true,
    });
  });

  describe('empty mark', () => {
    const empty = { start: 10, end: 10 };

    it('shifts on insertion at its position', () => {
      assert.deepEqual(shiftRange(empty, ins(10, 2)), { start: 12, end: 12, touched: false });
    });

    it('ignores edits after it', () => {
      assert.deepEqual(shiftRange(empty, del(10, 3)), { start: 10, end: 10, touched: false });
    });

    it('is touched when a deletion spans it', () => {
      assert.deepEqual(shiftRange(empty, del(8, 4)), { start: 8, end: 8, touched: true });
    });
  });
});

describe('applyEdits', () => {
  it('applies multi-cursor edits (last to first) in one event', () => {
    // Text: 20 chars; mark [10,20). Edits: insert 2 at 25, 2 at 15, 2 at 5 (VS Code order).
    const result = applyEdits({ start: 10, end: 20 }, [ins(25, 2), ins(15, 2), ins(5, 2)]);
    assert.deepEqual(result, { start: 12, end: 24, touched: true });
  });

  it('stays untouched when all edits are outside', () => {
    const result = applyEdits({ start: 10, end: 20 }, [del(30, 2), ins(0, 1)]);
    assert.deepEqual(result, { start: 11, end: 21, touched: false });
  });

  it('keeps touched once set', () => {
    const result = applyEdits({ start: 10, end: 20 }, [ins(12, 1), ins(0, 1)]);
    assert.equal(result.touched, true);
  });
});

describe('relocate', () => {
  const doc = 'alpha\nbeta\ngamma\nbeta\ndelta\n';

  it('keeps a mark whose text is still in place', () => {
    const at = doc.indexOf('gamma');
    assert.deepEqual(relocate(doc, { start: at, end: at + 5 }, 'gamma'), {
      start: at,
      end: at + 5,
      found: true,
      moved: false,
    });
  });

  it('moves to the text when lines were inserted before', () => {
    const moved = 'new line\n' + doc;
    const at = doc.indexOf('gamma');
    const result = relocate(moved, { start: at, end: at + 5 }, 'gamma');
    assert.equal(moved.slice(result.start, result.end), 'gamma');
    assert.equal(result.found, true);
    assert.equal(result.moved, true);
  });

  it('picks the occurrence nearest to the stored position with duplicated text', () => {
    const second = doc.lastIndexOf('beta');
    const shifted = 'x' + doc; // both occurrences move by one
    const result = relocate(shifted, { start: second, end: second + 4 }, 'beta');
    assert.equal(result.start, second + 1);
    const first = doc.indexOf('beta');
    const result2 = relocate(shifted, { start: first, end: first + 4 }, 'beta');
    assert.equal(result2.start, first + 1);
  });

  it('keeps the position and reports not found when the text is gone', () => {
    const at = doc.indexOf('gamma');
    const changed = doc.replace('gamma', 'GAMMA');
    assert.deepEqual(relocate(changed, { start: at, end: at + 5 }, 'gamma'), {
      start: at,
      end: at + 5,
      found: false,
      moved: false,
    });
  });

  it('clamps to a shortened document', () => {
    const result = relocate('short', { start: 20, end: 30 }, 'missing');
    assert.deepEqual(result, { start: 5, end: 5, found: false, moved: true });
  });

  it('finds the text in a shortened document', () => {
    const result = relocate('beta', { start: 20, end: 24 }, 'beta');
    assert.deepEqual(result, { start: 0, end: 4, found: true, moved: true });
  });

  it('keeps an empty mark', () => {
    assert.deepEqual(relocate(doc, { start: 3, end: 3 }, ''), {
      start: 3,
      end: 3,
      found: true,
      moved: false,
    });
  });
});

describe('LineIndex', () => {
  it('round-trips positions with LF', () => {
    const idx = new LineIndex('ab\ncd\n\nef');
    assert.equal(idx.lineCount, 4);
    assert.deepEqual(idx.positionAt(4), { line: 1, character: 1 });
    assert.equal(idx.offsetAt({ line: 3, character: 1 }), 8);
    for (let o = 0; o <= idx.text.length; o++) assert.equal(idx.offsetAt(idx.positionAt(o)), o);
  });

  it('handles CRLF line breaks', () => {
    const idx = new LineIndex('ab\r\ncd');
    assert.equal(idx.lineCount, 2);
    assert.equal(idx.offsetAt({ line: 1, character: 0 }), 4);
    assert.deepEqual(idx.positionAt(3), { line: 0, character: 2 });
  });

  it('clamps out-of-range positions', () => {
    const idx = new LineIndex('ab\ncd');
    assert.equal(idx.offsetAt({ line: 0, character: 99 }), 2);
    assert.equal(idx.offsetAt({ line: 9, character: 0 }), 5);
    assert.deepEqual(idx.positionAt(99), { line: 1, character: 2 });
  });

  it('converts spans and normalises reversed ones', () => {
    const idx = new LineIndex('ab\ncd');
    const range = idx.spanToRange({
      start: { line: 1, character: 1 },
      end: { line: 0, character: 1 },
    });
    assert.deepEqual(range, { start: 1, end: 4 });
    assert.deepEqual(idx.rangeToSpan(range), {
      start: { line: 0, character: 1 },
      end: { line: 1, character: 1 },
    });
  });
});

describe('lineRangeWithoutIndent', () => {
  it('excludes leading indentation and trailing whitespace', () => {
    const idx = new LineIndex('a\n    if (x) {  \nb');
    const r = lineRangeWithoutIndent(idx, 1);
    assert.equal(idx.text.slice(r.start, r.end), 'if (x) {');
  });

  it('returns an empty range for a blank line', () => {
    const idx = new LineIndex('a\n   \nb');
    const r = lineRangeWithoutIndent(idx, 1);
    assert.equal(r.start, r.end);
  });
});
