import { MIST_V1, type MistMathTable } from './mathV1.js';
import { MIST_V2 } from './mathV2.js';

/** Every Sương Đen table a stored spin may reference, by version. */
export const MIST_TABLES: Readonly<Record<string, MistMathTable>> = {
  [MIST_V1.version]: MIST_V1,
  [MIST_V2.version]: MIST_V2,
};

/** The table new spins use. */
export const CURRENT_MIST: MistMathTable = MIST_V2;

export function mistTable(version: string): MistMathTable | null {
  return MIST_TABLES[version] ?? null;
}
