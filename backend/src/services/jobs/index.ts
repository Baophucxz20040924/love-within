import { registerJob } from '../scheduler.service.js';
import { dailyRewardsJob } from './dailyRewards.job.js';
import { coupleEventsRemindJob } from './coupleEventsRemind.job.js';
import { duoMomentPromptJob } from './duoMomentPrompt.job.js';
import { friendEventsRemindJob } from './friendEventsRemind.job.js';
import { lettersReadyJob } from './lettersReady.job.js';
import { pollsClosedJob } from './pollsClosed.job.js';
import { sportsBettingSyncJob } from './sportsBettingSync.job.js';
import { aviatorJob } from './aviator.job.js';
import { derbyJob } from './derby.job.js';
import { crazyJob } from './crazy.job.js';
import { blackjackJob } from './blackjack.job.js';
import { sicboJob } from './sicbo.job.js';
import { baccaratJob } from './baccarat.job.js';
import { stockJob } from './stock.job.js';
import { funkyJob } from './funky.job.js';
import { icefishJob } from './icefish.job.js';
import { tycoonJob } from './tycoon.job.js';

/**
 * Register every background job (plan/OPERATIONS.md, N2). Called once at app startup (createApp), so the loop and the
 * dev endpoint see the same jobs. A new feature adds its job here.
 */
export function registerAllJobs(): void {
  registerJob(lettersReadyJob);
  registerJob(coupleEventsRemindJob);
  registerJob(pollsClosedJob);
  registerJob(friendEventsRemindJob);
  registerJob(duoMomentPromptJob);
  registerJob(dailyRewardsJob);
  registerJob(sportsBettingSyncJob);
  registerJob(aviatorJob);
  registerJob(derbyJob);
  registerJob(crazyJob);
  registerJob(blackjackJob);
  registerJob(sicboJob);
  registerJob(baccaratJob);
  registerJob(stockJob);
  registerJob(funkyJob);
  registerJob(icefishJob);
  registerJob(tycoonJob);
}
