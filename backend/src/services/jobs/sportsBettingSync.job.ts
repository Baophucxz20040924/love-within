import { sportsBettingService } from '../sportsBetting.service.js';
import type { SchedulerJob } from '../scheduler.service.js';

/** Check the local kickoff schedule each minute; the feed checkpoints decide which dates need a request. */
export const sportsBettingSyncJob: SchedulerJob = {
  name: 'sports.epl-sync',
  everyMin: 1,
  async run(now) {
    return sportsBettingService.syncAndSettle(now);
  },
};
