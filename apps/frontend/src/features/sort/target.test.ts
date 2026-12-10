import { describe, expect, it } from 'bun:test';

import { dropIndex } from './target';

/** Centers of five rows of different heights, as measured in the page. */
const CENTERS = [20, 60, 120, 170, 220];

describe('dropIndex', () => {
  it('stays in place while the row is near its slot', () => {
    expect(dropIndex(120, CENTERS, 2)).toBe(2);
    expect(dropIndex(95, CENTERS, 2)).toBe(2);
    expect(dropIndex(140, CENTERS, 2)).toBe(2);
  });

  it('moves down past a row once its center is crossed', () => {
    expect(dropIndex(171, CENTERS, 2)).toBe(3);
    expect(dropIndex(221, CENTERS, 2)).toBe(4);
    expect(dropIndex(500, CENTERS, 2)).toBe(4);
  });

  it('moves up past a row once its center is crossed', () => {
    // Just under its own slot the row stays: the row above has its center at 60.
    expect(dropIndex(119, CENTERS, 2)).toBe(2);
    expect(dropIndex(59, CENTERS, 2)).toBe(1);
    expect(dropIndex(19, CENTERS, 2)).toBe(0);
    expect(dropIndex(-100, CENTERS, 2)).toBe(0);
  });

  it('counts rows, not pixels: uneven row heights give the same result', () => {
    // The first gap is 40 px, the others 50–60 px: only the crossing of a center matters.
    expect(dropIndex(61, CENTERS, 0)).toBe(1);
    expect(dropIndex(130, CENTERS, 4)).toBe(3);
    expect(dropIndex(131, CENTERS, 4)).toBe(3);
  });

  it('handles a single row and an empty list', () => {
    expect(dropIndex(10, [10], 0)).toBe(0);
    expect(dropIndex(10, [], -1)).toBe(0);
  });
});
