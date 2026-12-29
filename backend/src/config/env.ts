import dotenv from 'dotenv';

dotenv.config();

function required(name: string, fallback?: string): string {
  const value = process.env[name] ?? fallback;
  if (value === undefined || value === '') {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return value;
}

function optional(name: string, fallback: string): string {
  const value = process.env[name];
  return value === undefined || value === '' ? fallback : value;
}

function asInt(value: string, name: string, min = 1, max = 2_147_483_647): number {
  const text = value.trim();
  const n = Number(text);
  if (!/^\d+$/.test(text) || !Number.isSafeInteger(n) || n < min || n > max) {
    throw new Error(`Environment variable ${name} must be an integer between ${min} and ${max}`);
  }
  return n;
}

function asEnum<T extends string>(value: string, name: string, allowed: readonly T[]): T {
  if (!allowed.includes(value as T)) throw new Error(`Environment variable ${name} must be one of ${allowed.join(', ')}`);
  return value as T;
}

/** Decimal in [min, max], for ratios such as a margin. */
function asFraction(value: string, name: string, min: number, max: number): number {
  const n = Number(value.trim());
  if (!Number.isFinite(n) || n < min || n > max) throw new Error(`Environment variable ${name} must be a number between ${min} and ${max}`);
  return n;
}

/** Comma-separated names; entries are trimmed and empty ones dropped. */
function asNameList(value: string, name: string): readonly string[] {
  const items = value.split(',').map(part => part.trim()).filter(Boolean);
  if (!items.length) throw new Error(`Environment variable ${name} must list at least one name`);
  return items;
}

function asBool(value: string, name: string): boolean {
  const v = value.trim().toLowerCase();
  if (v === 'true' || v === '1') return true;
  if (v === 'false' || v === '0') return false;
  throw new Error(`Environment variable ${name} must be true or false`);
}

/** Comma-separated increasing integers, each within bounds and a multiple of `step`. */
function asIntList(value: string, name: string, min: number, max: number, step = 1): readonly number[] {
  const items = value.split(',').map(part => part.trim()).filter(Boolean);
  if (items.length === 0 || items.length > 12) throw new Error(`Environment variable ${name} must list 1 to 12 integers`);
  const numbers = items.map(item => asInt(item, name, min, max));
  for (let i = 0; i < numbers.length; i++) {
    if (numbers[i] % step !== 0) throw new Error(`Environment variable ${name}: ${numbers[i]} is not a multiple of ${step}`);
    if (i > 0 && numbers[i] <= numbers[i - 1]) throw new Error(`Environment variable ${name} must be strictly increasing`);
  }
  return numbers;
}

/** Chips on the betting tables, unless a table's own `*_CHIPS` says otherwise. */
const TABLE_CHIPS = '10,50,100,500,1000,5000,25000,100000,500000';

/**
 * Ember Slot bets have no maximum: above the configured levels the 1-2-5 series goes on for as long as whole numbers
 * stay exact (5 million billion), so the player's balance is the only limit.
 */
function withHigherLevels(levels: readonly number[], step: number): readonly number[] {
  const all = [...levels];
  for (let decade = 10; decade < 1e16; decade *= 10) {
    for (const level of [decade, 2 * decade, 5 * decade]) if (level > all[all.length - 1] && level % step === 0) all.push(level);
  }
  return all;
}

export const env = {
  nodeEnv: asEnum(optional('NODE_ENV', 'development'), 'NODE_ENV', ['development', 'test', 'production']),
  port: asInt(optional('PORT', '4000'), 'PORT', 1, 65535),
  corsOrigin: optional('CORS_ORIGIN', 'http://localhost:5173'),
  /** Number of reverse proxies in front of the API (Express "trust proxy"). 1 = one proxy, 2 = CloudFront + Caddy. */
  trustProxyHops: asInt(optional('TRUST_PROXY_HOPS', '1'), 'TRUST_PROXY_HOPS', 0, 10),

  mongoUri: required('MONGODB_URI'),

  jwt: {
    accessSecret: required('JWT_SECRET'),
    refreshSecret: required('JWT_REFRESH_SECRET'),
    accessTtl: optional('JWT_ACCESS_TTL', '15m'),
    refreshTtl: optional('JWT_REFRESH_TTL', '30d'),
  },

  beeknoee: {
    baseUrl: optional('BEEKNOEE_BASE_URL', 'https://platform.beeknoee.com'),
    apiKey: optional('BEEKNOEE_API_KEY', ''),
    /** Must be a vision-capable model on beeknoee. */
    model: optional('BEEKNOEE_MODEL', 'openai/gpt-4o-mini'),
    timeoutMs: asInt(optional('BEEKNOEE_TIMEOUT_MS', '20000'), 'BEEKNOEE_TIMEOUT_MS'),
    /** Text chat model for the finance assistant (plan/PROJECT_SUMMARY.md). Must be a chat model, not an embedding model. */
    chatModel: optional('BEEKNOEE_CHAT_MODEL', 'openai/gpt-5.4-mini'),
    chatTimeoutMs: asInt(optional('BEEKNOEE_CHAT_TIMEOUT_MS', '45000'), 'BEEKNOEE_CHAT_TIMEOUT_MS'),
  },

  /** 'beeknoee' (default) or 'mock' (dev only: returns a fixed ml value). */
  aiProvider: asEnum(optional('AI_PROVIDER', 'beeknoee'), 'AI_PROVIDER', ['beeknoee', 'mock']),
  /** Finance assistant chat: 'beeknoee' | 'mock' (dev only). Defaults to AI_PROVIDER. */
  aiChatProvider: asEnum(optional('AI_CHAT_PROVIDER', optional('AI_PROVIDER', 'beeknoee')), 'AI_CHAT_PROVIDER', ['beeknoee', 'mock']),
  /** 's3' (default) or 'memory' (dev only: in-process store + local upload endpoint). */
  storageProvider: asEnum(optional('STORAGE_PROVIDER', 's3'), 'STORAGE_PROVIDER', ['s3', 'memory']),

  s3: {
    region: optional('AWS_REGION', 'ap-southeast-1'),
    bucket: optional('S3_BUCKET', 'look-within-water'),
    accessKeyId: optional('AWS_ACCESS_KEY_ID', ''),
    secretAccessKey: optional('AWS_SECRET_ACCESS_KEY', ''),
    maxUploadBytes: asInt(optional('S3_MAX_UPLOAD_BYTES', '5242880'), 'S3_MAX_UPLOAD_BYTES'),
  },

  ops: {
    /** Explicit opt-in only. Empty disables production metrics; never trust forwarded loopback. */
    metricsToken: optional('OPS_METRICS_TOKEN', ''),
    /** Explicit opt-in only. Empty hides every /api/ops route: without a key they all answer 404. */
    opsApiKey: optional('OPS_API_KEY', ''),
    memWarnMb: asInt(optional('MEM_WARN_MB', '1500'), 'MEM_WARN_MB'),
  },

  /** Background jobs (plan/OPERATIONS.md, N2). PM2 instance 0 only; false = no timed jobs in this process. */
  scheduler: {
    enabled: asBool(optional('SCHEDULER_ENABLED', 'true'), 'SCHEDULER_ENABLED'),
  },

  /**
   * Web Push (plan/OPERATIONS.md, N4). 'webpush' (default) or 'mock' (dev only: records sends in RAM, /api/dev-push).
   * Keys: `npx web-push generate-vapid-keys`. Missing keys in webpush mode = push off (the app still runs, one WARN).
   */
  push: {
    provider: asEnum(optional('PUSH_PROVIDER', 'webpush'), 'PUSH_PROVIDER', ['webpush', 'mock']),
    vapidPublicKey: optional('VAPID_PUBLIC_KEY', ''),
    vapidPrivateKey: optional('VAPID_PRIVATE_KEY', ''),
    /** mailto: address (or https: URL) of the project owner; push services contact it about abuse. */
    vapidSubject: optional('VAPID_SUBJECT', ''),
  },

  /** Personal cash flow from linked bank accounts (plan/PROJECT_SUMMARY.md). Poll only, no webhook. */
  bank: {
    /** 'thueapibank' (default) or 'mock' (dev only: deterministic fake transactions). */
    provider: asEnum(optional('BANK_PROVIDER', 'thueapibank'), 'BANK_PROVIDER', ['thueapibank', 'mock']),
    thueapibankBaseUrl: optional('THUEAPIBANK_BASE_URL', 'https://thueapibank.vn'),
    timeoutMs: asInt(optional('THUEAPIBANK_TIMEOUT_MS', '15000'), 'THUEAPIBANK_TIMEOUT_MS'),
    pollIntervalSec: asInt(optional('BANK_POLL_INTERVAL_SEC', '120'), 'BANK_POLL_INTERVAL_SEC'),
    /** 32 random bytes, base64. Encrypts users' thueapibank tokens at rest. Required in production. */
    tokenEncKey: optional('BANK_TOKEN_ENC_KEY', ''),
  },

  /** Ember sports betting uses ESPN's public soccer scoreboard feeds for EPL and La Liga fixtures. */
  sports: {
    eplEnabled: asBool(optional('SPORTS_EPL_ENABLED', 'true'), 'SPORTS_EPL_ENABLED'),
    espnBaseUrl: optional('SPORTS_EPL_ESPN_URL', 'https://site.api.espn.com/apis/site/v2/sports/soccer/eng.1/scoreboard'),
    syncDaysAhead: asInt(optional('SPORTS_EPL_SYNC_DAYS_AHEAD', '7'), 'SPORTS_EPL_SYNC_DAYS_AHEAD', 0, 31),
    espnTimeoutMs: asInt(optional('SPORTS_EPL_ESPN_TIMEOUT_MS', '10000'), 'SPORTS_EPL_ESPN_TIMEOUT_MS', 1000, 120000),
    laligaEnabled: asBool(optional('SPORTS_LALIGA_ENABLED', 'true'), 'SPORTS_LALIGA_ENABLED'),
    laligaEspnBaseUrl: optional('SPORTS_LALIGA_ESPN_URL', 'https://site.api.espn.com/apis/site/v2/sports/soccer/esp.1/scoreboard'),
    laligaSyncDaysAhead: asInt(optional('SPORTS_LALIGA_SYNC_DAYS_AHEAD', optional('SPORTS_EPL_SYNC_DAYS_AHEAD', '7')), 'SPORTS_LALIGA_SYNC_DAYS_AHEAD', 0, 31),
    laligaEspnTimeoutMs: asInt(optional('SPORTS_LALIGA_ESPN_TIMEOUT_MS', optional('SPORTS_EPL_ESPN_TIMEOUT_MS', '10000')), 'SPORTS_LALIGA_ESPN_TIMEOUT_MS', 1000, 120000),
    /** Valorant uses Polymarket for fixtures, prices and results. Prices are free and need no key. */
    valorantEnabled: asBool(optional('SPORTS_VALORANT_ENABLED', 'true'), 'SPORTS_VALORANT_ENABLED'),
    valorantGammaUrl: optional('SPORTS_VALORANT_GAMMA_URL', 'https://gamma-api.polymarket.com'),
    valorantSeriesId: asInt(optional('SPORTS_VALORANT_SERIES_ID', '10369'), 'SPORTS_VALORANT_SERIES_ID'),
    valorantTimeoutMs: asInt(optional('SPORTS_VALORANT_TIMEOUT_MS', '10000'), 'SPORTS_VALORANT_TIMEOUT_MS', 1000, 120000),
    /** Minutes between Polymarket reads while no match starts within two hours (five minutes near a start, one minute in play). */
    valorantIdleMinutes: asInt(optional('SPORTS_VALORANT_IDLE_MINUTES', '30'), 'SPORTS_VALORANT_IDLE_MINUTES', 5, 120),
    /** Margin on total maps and map handicap priced from the series winner when Polymarket has no book for them. */
    valorantModelMargin: asFraction(optional('SPORTS_VALORANT_MODEL_MARGIN', '0.06'), 'SPORTS_VALORANT_MODEL_MARGIN', 0, 0.3),
    /** Books up to this wide (ask − bid) are offered at their edge prices; tighter than 0.10 uses the midpoint. 0 turns it off. */
    valorantWideSpread: asFraction(optional('SPORTS_VALORANT_WIDE_SPREAD', '0.2'), 'SPORTS_VALORANT_WIDE_SPREAD', 0, 0.5),
    /** Take tickets on in-play prices; each one is re-checked against Polymarket at placement. */
    valorantLiveBetting: asBool(optional('SPORTS_VALORANT_LIVE_BETTING', 'true'), 'SPORTS_VALORANT_LIVE_BETTING'),
    /** vlrggapi host for the round score of each map. Empty turns it off. */
    valorantVlrUrl: optional('SPORTS_VALORANT_VLR_URL', 'https://vlrggapi.vercel.app'),
    /** House margin taken from every Valorant market. 0.04 means 4%. */
    valorantMargin: asFraction(optional('SPORTS_VALORANT_MARGIN', '0.04'), 'SPORTS_VALORANT_MARGIN', 0, 0.3),
    /** Competitions shown to players, matched by name. Use * for every competition Polymarket lists. */
    valorantLeagues: asNameList(optional('SPORTS_VALORANT_LEAGUES', 'VCT,VCL,Esports World Cup,China National Tournament,Asia Pacific Predator League,Project Blender,Gwangju Esports Series'), 'SPORTS_VALORANT_LEAGUES'),
  },

  /**
   * Ember Duel crash rounds. Ember remains an internal game currency and is never linked to the couple wallet. Bets
   * from `minBet` up with no maximum (the balance is the only limit), and no payout cap.
   */
  aviator: {
    enabled: asBool(optional('AVIATOR_ENABLED', 'true'), 'AVIATOR_ENABLED'),
    waitingMs: asInt(optional('AVIATOR_WAITING_MS', '10000'), 'AVIATOR_WAITING_MS', 1000, 60000),
    cooldownMs: asInt(optional('AVIATOR_COOLDOWN_MS', '3000'), 'AVIATOR_COOLDOWN_MS', 1000, 60000),
    houseEdgeBps: asInt(optional('AVIATOR_HOUSE_EDGE_BPS', '100'), 'AVIATOR_HOUSE_EDGE_BPS', 0, 5000),
    minBet: asInt(optional('AVIATOR_MIN_BET', '1'), 'AVIATOR_MIN_BET', 1, 1_000_000),
    maxMultiplierCents: asInt(optional('AVIATOR_MAX_MULTIPLIER_CENTS', '10000000'), 'AVIATOR_MAX_MULTIPLIER_CENTS', 100, 2_147_483_647),
  },

  /**
   * Derby Lửa (plan/EMBER_DERBY.md): one card each for Nhà and Khách, shared rounds. Betting, a short lock, then the
   * reveal; the next round may open `showMs` after the reveal. Bets from `minBet` up with no maximum (the balance is
   * the only limit).
   */
  derby: {
    enabled: asBool(optional('DERBY_ENABLED', 'true'), 'DERBY_ENABLED'),
    bettingMs: asInt(optional('DERBY_BETTING_MS', '12000'), 'DERBY_BETTING_MS', 2000, 60000),
    lockMs: asInt(optional('DERBY_LOCK_MS', '1000'), 'DERBY_LOCK_MS', 0, 10000),
    showMs: asInt(optional('DERBY_SHOW_MS', '7000'), 'DERBY_SHOW_MS', 4000, 30000),
    minBet: asInt(optional('DERBY_MIN_BET', '10'), 'DERBY_MIN_BET', 1, 1_000_000),
    chips: asIntList(optional('DERBY_CHIPS', TABLE_CHIPS), 'DERBY_CHIPS', 1, 1_000_000_000),
  },

  /**
   * Crazy Ember (plan/EMBER_WHEEL.md): the 54-segment wheel with four bonus games, shared rounds. Bets from `minBet`
   * up with no maximum (the balance is the only limit), and no payout cap.
   * `forceOutcomes` (test runs only, ignored elsewhere) makes successive rounds stop on the listed kinds of segment.
   */
  crazy: {
    enabled: asBool(optional('CRAZY_ENABLED', 'true'), 'CRAZY_ENABLED'),
    bettingMs: asInt(optional('CRAZY_BETTING_MS', '15000'), 'CRAZY_BETTING_MS', 3000, 60000),
    pickMs: asInt(optional('CRAZY_PICK_MS', '10000'), 'CRAZY_PICK_MS', 3000, 30000),
    minBet: asInt(optional('CRAZY_MIN_BET', '10'), 'CRAZY_MIN_BET', 1, 1_000_000),
    chips: asIntList(optional('CRAZY_CHIPS', TABLE_CHIPS), 'CRAZY_CHIPS', 1, 1_000_000_000),
    forceOutcomes: (optional('NODE_ENV', 'development') === 'test' ? optional('CRAZY_TEST_FORCE', '') : '')
      .split(',').map(item => item.trim()).filter(item => ['1', '2', '5', '10', 'coin', 'chests', 'pachinko', 'crazy'].includes(item)),
  },

  /**
   * Ember Blackjack (plan/EMBER_BLACKJACK.md): shared tables of `tableSeats` boxes; a player sits at one table and
   * takes up to `seatsPerPlayer` boxes. Players go to the lowest-numbered table with a free box; a new table opens
   * when every table is full. Each round's betting clock runs from its opening and starts over while nobody has bet
   * ("Chia luôn" deals sooner once everyone seated has bet and pressed it), then insurance and a clock per decision. A player not seen for `awayMs`, or seated
   * through `missedRounds` dealt rounds without a bet, loses their boxes. Bets from `minBet` up, no maximum and no
   * payout cap. `testShoe` (test runs only, ignored elsewhere): each "|"-separated list of ranks ("A,K,9") leads the
   * shoe of one new round, in turn ("*" leaves that round's shoe plain), then shoes are plain again.
   */
  blackjack: {
    enabled: asBool(optional('BLACKJACK_ENABLED', 'true'), 'BLACKJACK_ENABLED'),
    bettingMs: asInt(optional('BLACKJACK_BETTING_MS', '15000'), 'BLACKJACK_BETTING_MS', 3000, 60000),
    insuranceMs: asInt(optional('BLACKJACK_INSURANCE_MS', '8000'), 'BLACKJACK_INSURANCE_MS', 2000, 30000),
    turnMs: asInt(optional('BLACKJACK_TURN_MS', '12000'), 'BLACKJACK_TURN_MS', 3000, 60000),
    showMs: asInt(optional('BLACKJACK_SHOW_MS', '4000'), 'BLACKJACK_SHOW_MS', 1000, 30000),
    minBet: asInt(optional('BLACKJACK_MIN_BET', '10'), 'BLACKJACK_MIN_BET', 2, 1_000_000),
    chips: asIntList(optional('BLACKJACK_CHIPS', TABLE_CHIPS), 'BLACKJACK_CHIPS', 1, 1_000_000_000),
    tableSeats: asInt(optional('BLACKJACK_TABLE_SEATS', '6'), 'BLACKJACK_TABLE_SEATS', 2, 7),
    seatsPerPlayer: asInt(optional('BLACKJACK_SEATS_PER_PLAYER', '3'), 'BLACKJACK_SEATS_PER_PLAYER', 1, 7),
    awayMs: asInt(optional('BLACKJACK_AWAY_MS', '30000'), 'BLACKJACK_AWAY_MS', 10000, 3_600_000),
    missedRounds: asInt(optional('BLACKJACK_MISSED_ROUNDS', '3'), 'BLACKJACK_MISSED_ROUNDS', 1, 100),
    testShoe: (optional('NODE_ENV', 'development') === 'test' ? optional('BLACKJACK_TEST_SHOE', '') : '')
      .split('|').map(list => list.trim()).filter(Boolean)
      .map(list => (list === '*' ? [] : list.split(',').map(item => item.trim().toUpperCase()).filter(Boolean)
        .map(item => ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'].indexOf(item === 'T' ? '10' : item))))
      .filter(list => list.every(rank => rank >= 0)),
  },

  /**
   * Sicbo Ember (plan/EMBER_SICBO.md): three dice, 52 spots, lightning on a few spots each round, shared rounds. Bets
   * from `minBet` up with no maximum (the balance is the only limit), and no payout cap. `force` (test runs only,
   * ignored elsewhere): each "|"-separated item steers one new round in turn, "1-1-1" for the dice, a spot name
   * ("triple1") for a strike at its top level, or both ("1-1-1/triple1"); "*" leaves that round plain.
   */
  sicbo: {
    enabled: asBool(optional('SICBO_ENABLED', 'true'), 'SICBO_ENABLED'),
    bettingMs: asInt(optional('SICBO_BETTING_MS', '15000'), 'SICBO_BETTING_MS', 3000, 60000),
    /** After the shaking, how long players may lift the bowl themselves before it opens by itself. */
    peekMs: asInt(optional('SICBO_PEEK_MS', '15000'), 'SICBO_PEEK_MS', 3000, 60000),
    minBet: asInt(optional('SICBO_MIN_BET', '10'), 'SICBO_MIN_BET', 1, 1_000_000),
    chips: asIntList(optional('SICBO_CHIPS', TABLE_CHIPS), 'SICBO_CHIPS', 1, 1_000_000_000),
    force: (optional('NODE_ENV', 'development') === 'test' ? optional('SICBO_TEST_FORCE', '') : '')
      .split('|').map(item => item.trim()).filter(Boolean),
  },

  /**
   * Sàn Ember (plan/EMBER_STOCK.md): Lên or Xuống on a pretend stock, shared rounds of betting, an opening bell, a
   * trading session and the close. Bets from `minBet` up with no maximum (the balance is the only limit); each side
   * pays between nothing and twice its stake. `force` (test runs only, ignored elsewhere): each "|"-separated item
   * sets the close of one new round in turn, in percent from the open ("+25", "-100", "0"); "*" leaves it plain.
   */
  stock: {
    enabled: asBool(optional('STOCK_ENABLED', 'true'), 'STOCK_ENABLED'),
    bettingMs: asInt(optional('STOCK_BETTING_MS', '12000'), 'STOCK_BETTING_MS', 3000, 60000),
    /** The trading session: its 200 price points are spread evenly over it. */
    sessionMs: asInt(optional('STOCK_SESSION_MS', '20000'), 'STOCK_SESSION_MS', 2000, 120000),
    minBet: asInt(optional('STOCK_MIN_BET', '10'), 'STOCK_MIN_BET', 1, 1_000_000),
    chips: asIntList(optional('STOCK_CHIPS', TABLE_CHIPS), 'STOCK_CHIPS', 1, 1_000_000_000),
    force: (optional('NODE_ENV', 'development') === 'test' ? optional('STOCK_TEST_FORCE', '') : '')
      .split('|').map(item => item.trim()).filter(Boolean),
  },

  /**
   * Funky Ember (plan/EMBER_FUNKY.md): the 64-segment disco wheel with twelve letters, stage lights and four bonus
   * games, shared rounds. Bets from `minBet` up with no maximum (the balance is the only limit), and no payout cap.
   * `force` (test runs only, ignored elsewhere): each "|"-separated item steers one new round in turn: a spot ("1",
   * "F", "bar", "disco", "ladder", "vip") or "letter", optionally with a stage light on the stop ("bar/x5"); "*"
   * leaves that round plain.
   */
  funky: {
    enabled: asBool(optional('FUNKY_ENABLED', 'true'), 'FUNKY_ENABLED'),
    bettingMs: asInt(optional('FUNKY_BETTING_MS', '20000'), 'FUNKY_BETTING_MS', 3000, 60000),
    /** Quầy Lửa and Leo Thang: how long players have to choose a glass or a ladder. */
    pickMs: asInt(optional('FUNKY_PICK_MS', '10000'), 'FUNKY_PICK_MS', 3000, 30000),
    minBet: asInt(optional('FUNKY_MIN_BET', '10'), 'FUNKY_MIN_BET', 1, 1_000_000),
    chips: asIntList(optional('FUNKY_CHIPS', TABLE_CHIPS), 'FUNKY_CHIPS', 1, 1_000_000_000),
    force: (optional('NODE_ENV', 'development') === 'test' ? optional('FUNKY_TEST_FORCE', '') : '')
      .split('|').map(item => item.trim()).filter(Boolean),
  },

  /**
   * Câu Cá Băng (plan/EMBER_ICEFISH.md): the 53-segment speed wheel of two leaves and three fish, boosts and the
   * fishing game, shared rounds. Bets from `minBet` up with no maximum (the balance is the only limit), and no payout
   * cap. `force` (test runs only, ignored elsewhere): each "|"-separated item steers one new round in turn: a spot
   * ("leaf1", "leaf2", "blue", "orange", "red") or "leaf", optionally with a boost on the stop ("red/x5",
   * "leaf/x10"); "*" leaves that round plain.
   */
  icefish: {
    enabled: asBool(optional('ICEFISH_ENABLED', 'true'), 'ICEFISH_ENABLED'),
    bettingMs: asInt(optional('ICEFISH_BETTING_MS', '12000'), 'ICEFISH_BETTING_MS', 3000, 60000),
    minBet: asInt(optional('ICEFISH_MIN_BET', '10'), 'ICEFISH_MIN_BET', 1, 1_000_000),
    chips: asIntList(optional('ICEFISH_CHIPS', TABLE_CHIPS), 'ICEFISH_CHIPS', 1, 1_000_000_000),
    force: (optional('NODE_ENV', 'development') === 'test' ? optional('ICEFISH_TEST_FORCE', '') : '')
      .split('|').map(item => item.trim()).filter(Boolean),
  },

  /**
   * Tỷ Phú Ember (plan/EMBER_TYCOON.md): the 54-segment wheel of 1, 2, 5, 10, Cơ Hội and the 2 Lượt / 4 Lượt board
   * games, shared rounds. Bets from `minBet` up with no maximum (the balance is the only limit), and no payout cap.
   * `force` (test runs only, ignored elsewhere): each "|"-separated item steers one new round in turn: the first stop
   * ("1", "10", "roll2", "roll4", "number", "chance"), for "chance" a card ("cash3", "x5") and after a multiplier the
   * respin's stop ("chance/x5/roll4"); "*" leaves that round plain.
   */
  tycoon: {
    enabled: asBool(optional('TYCOON_ENABLED', 'true'), 'TYCOON_ENABLED'),
    bettingMs: asInt(optional('TYCOON_BETTING_MS', '15000'), 'TYCOON_BETTING_MS', 3000, 60000),
    minBet: asInt(optional('TYCOON_MIN_BET', '10'), 'TYCOON_MIN_BET', 1, 1_000_000),
    chips: asIntList(optional('TYCOON_CHIPS', TABLE_CHIPS), 'TYCOON_CHIPS', 1, 1_000_000_000),
    force: (optional('NODE_ENV', 'development') === 'test' ? optional('TYCOON_TEST_FORCE', '') : '')
      .split('|').map(item => item.trim()).filter(Boolean),
  },

  baccarat: {
    enabled: asBool(optional('BACCARAT_ENABLED', 'true'), 'BACCARAT_ENABLED'),
    bettingMs: asInt(optional('BACCARAT_BETTING_MS', '15000'), 'BACCARAT_BETTING_MS', 3000, 60000),
    minBet: asInt(optional('BACCARAT_MIN_BET', '10'), 'BACCARAT_MIN_BET', 1, 1000000),
    chips: asIntList(optional('BACCARAT_CHIPS', TABLE_CHIPS), 'BACCARAT_CHIPS', 1, 1000000000),
  },

  /**
   * Ember Slot (plan/EMBER_SLOT.md). Bet levels are multiples of 10 so every payout of the 0.1x paytable is an
   * integer; the lists below are the first levels, `withHigherLevels` goes on from there. The current math tables have
   * no win cap. `maxPayout` (Ember) and `maxWinMultiplier` (× bet) are
   * optional operator stops on one spin's credit; 0, the default, means off.
   */
  slot: {
    enabled: asBool(optional('SLOT_ENABLED', 'true'), 'SLOT_ENABLED'),
    betLevels: withHigherLevels(asIntList(optional('SLOT_BET_LEVELS', '10,20,50,100,200,500,1000,2000'), 'SLOT_BET_LEVELS', 10, 1_000_000, 10), 10),
    maxPayout: asInt(optional('SLOT_MAX_PAYOUT', '0'), 'SLOT_MAX_PAYOUT', 0, Number.MAX_SAFE_INTEGER),
    maxWinMultiplier: asInt(optional('SLOT_MAX_WIN_MULTIPLIER', '0'), 'SLOT_MAX_WIN_MULTIPLIER', 0, 10_000_000),
    /**
     * Sương Đen (plan/EMBER_GATES.md). Bet levels are multiples of 20 so every payout of its 0.25x paytable, the
     * 1.25x Ante stake and the 100x buy are integers. SLOT_ENABLED=false also stops this game.
     */
    mist: {
      enabled: asBool(optional('SLOT_MIST_ENABLED', 'true'), 'SLOT_MIST_ENABLED'),
      betLevels: withHigherLevels(asIntList(optional('SLOT_MIST_BET_LEVELS', '20,40,100,200,500,1000,2000'), 'SLOT_MIST_BET_LEVELS', 20, 1_000_000, 20), 20),
    },
    /** Aviator Ember 2 (plan/EMBER_AVIA.md), listed in the Casino lobby. SLOT_ENABLED=false also stops it. */
    avia: {
      enabled: asBool(optional('SLOT_AVIA_ENABLED', 'true'), 'SLOT_AVIA_ENABLED'),
      betLevels: withHigherLevels(asIntList(optional('SLOT_AVIA_BET_LEVELS', '10,20,50,100,200,500,1000,2000'), 'SLOT_AVIA_BET_LEVELS', 10, 1_000_000, 10), 10),
    },
  },
} as const;

export const isProd = env.nodeEnv === 'production';

/**
 * Refuse to boot in production with placeholder, short or shared JWT secrets:
 * anyone who can guess the secret can forge a token for any account.
 * Generate one with: node -e "console.log(require('crypto').randomBytes(48).toString('base64'))"
 */
function assertJwtSecrets(): void {
  if (!isProd) return;
  const secrets = { JWT_SECRET: env.jwt.accessSecret, JWT_REFRESH_SECRET: env.jwt.refreshSecret };
  for (const [name, value] of Object.entries(secrets)) {
    if (value.length < 32 || /change-?me/i.test(value)) {
      throw new Error(`${name} must be a random value of at least 32 characters in production`);
    }
  }
  if (secrets.JWT_SECRET === secrets.JWT_REFRESH_SECRET) {
    throw new Error('JWT_SECRET and JWT_REFRESH_SECRET must be different');
  }
}
assertJwtSecrets();
if (env.ops.metricsToken && (env.ops.metricsToken.length < 32 || env.ops.metricsToken.length > 512 || /\s/.test(env.ops.metricsToken))) {
  throw new Error('OPS_METRICS_TOKEN must be an explicitly configured 32–512 character token without whitespace');
}
if (env.ops.opsApiKey && (env.ops.opsApiKey.length > 512 || /\s/.test(env.ops.opsApiKey))) {
  throw new Error('OPS_API_KEY must be a token of at most 512 characters without whitespace');
}
/** The key hands out Ember and wipes card collections for any account, so a short one is only safe off the internet. */
if (isProd && env.ops.opsApiKey && env.ops.opsApiKey.length < 32) {
  console.warn('[WARN] OPS_API_KEY is shorter than 32 characters; the /api/ops tools are guessable in production');
}
