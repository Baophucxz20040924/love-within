import { MATH_V1 } from './mathV1.js';
import { MATH_V2 } from './mathV2.js';
import { MATH_V3 } from './mathV3.js';
import { MATH_V4 } from './mathV4.js';
import { describeTable, type HashedMathTable } from './table.js';

/** Every table a stored spin may reference, by version. */
export const MATH_TABLES: Readonly<Record<string, HashedMathTable>> = {
  [MATH_V1.version]: MATH_V1,
  [MATH_V2.version]: MATH_V2,
  [MATH_V3.version]: MATH_V3,
  [MATH_V4.version]: MATH_V4,
};

/** The table new spins use. */
export const CURRENT_MATH: HashedMathTable = MATH_V4;

export function mathTable(version: string): HashedMathTable | null {
  return MATH_TABLES[version] ?? null;
}

export function describeCurrentMath() {
  return describeTable(CURRENT_MATH);
}

export { describeTable };
export type { HashedMathTable };
