import type { Difficulty } from './rules.js';

const pairs = (ids: string[]): string[] => ids.flatMap(id => [id, id]);
const singles = (ids: string[]): string[] => ids;

/** Granted once at onboarding. Nine commons twice plus two copies of the simplest trap, so new players meet every rule early. */
export const STARTER_DECK_CARDS: readonly string[] = pairs(['c001', 'c002', 'c003', 'c004', 'c005', 'c007', 'c009', 'c013', 'c018', 'c111']);
export const STARTER_DECK_NAME = 'Bộ khởi đầu';

export interface AiDeck { name: string; theme: string; cards: readonly string[] }
/**
 * Several decks per difficulty; one is drawn at random when a match starts so consecutive games feel different.
 * `level` is the card level the AI plays at. Decks follow the player's limits (20 cards, 2 copies, 1 legendary).
 */
export const AI_DECKS: Record<Difficulty, { level: number; decks: readonly AiDeck[] }> = {
  easy: {
    level: 0,
    decks: [
      { name: 'Người gác bến', theme: 'harbor', cards: STARTER_DECK_CARDS },
      // Easy decks deliberately contain low-stat bodies and simple effects so the starter deck can learn and win.
      { name: 'Bầy chuột hẻm', theme: 'alley', cards: pairs(['c001', 'c003', 'c008', 'c011', 'c013', 'c015', 'c021', 'c054', 'c059', 'c073']) },
      { name: 'Đèn lồng nhỏ', theme: 'lantern', cards: pairs(['c002', 'c007', 'c009', 'c014', 'c019', 'c060', 'c061', 'c063', 'c065', 'c113']) },
    ],
  },
  normal: {
    level: 0,
    decks: [
      { name: 'Bóng ma cầu tàu', theme: 'harbor', cards: pairs(['c002', 'c003', 'c008', 'c009', 'c013', 'c025', 'c029', 'c073', 'c077', 'c112']) },
      { name: 'Lửa than', theme: 'ember', cards: pairs(['c004', 'c017', 'c024', 'c030', 'c060', 'c067', 'c069', 'c071', 'c089', 'c114']) },
      { name: 'Sương đêm', theme: 'mist', cards: pairs(['c006', 'c012', 'c020', 'c023', 'c026', 'c040', 'c042', 'c076', 'c094', 'c115']) },
    ],
  },
  hard: {
    level: 0,
    decks: [
      { name: 'Thuyền trưởng đêm', theme: 'harbor', cards: [...pairs(['c002', 'c004', 'c008', 'c026', 'c028', 'c029', 'c030', 'c033', 'c034']), ...singles(['c039', 'c116'])] },
      { name: 'Hạm đội bến đêm', theme: 'harbor', cards: [...pairs(['c009', 'c018', 'c036', 'c049', 'c051', 'c077', 'c119']), ...singles(['c041', 'c043', 'c046', 'c080', 'c095', 'c122'])] },
      { name: 'Nghi lễ đèn lồng', theme: 'lantern', cards: [...pairs(['c002', 'c033', 'c062', 'c085', 'c086', 'c087', 'c118']), ...singles(['c037', 'c039', 'c047', 'c099', 'c100', 'c108'])] },
    ],
  },
};
