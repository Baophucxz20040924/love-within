import { funkyService } from '../funky.service.js';
import type { SchedulerJob } from '../scheduler.service.js';

/** Settles Funky Ember rounds nobody looked at and finishes slips a restart left half-done. */
export const funkyJob: SchedulerJob = {
  name: 'cards.funky',
  everyMin: 1,
  async run(now) {
    return funkyService.tick(now);
  },
};
