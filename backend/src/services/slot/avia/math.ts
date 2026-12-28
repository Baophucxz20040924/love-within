import { AVIA_V1, type AviaMathTable } from './mathV1.js';

/** Every Aviator Ember 2 table a stored flight may reference, by version. */
export const AVIA_TABLES: Readonly<Record<string, AviaMathTable>> = {
  [AVIA_V1.version]: AVIA_V1,
};

/** The table new flights use. */
export const CURRENT_AVIA: AviaMathTable = AVIA_V1;

export function aviaTable(version: string): AviaMathTable | null {
  return AVIA_TABLES[version] ?? null;
}
