import { crazyService } from '../crazy.service.js';
import type { SchedulerJob } from '../scheduler.service.js';

/** Settles Crazy Ember rounds nobody looked at and finishes slips a restart left half-done. */
export const crazyJob: SchedulerJob = {
  name: 'cards.crazy',
  everyMin: 1,
  async run(now) {
    return crazyService.tick(now);
  },
};
