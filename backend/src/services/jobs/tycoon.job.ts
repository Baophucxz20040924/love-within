import { tycoonService } from '../tycoon.service.js';
import type { SchedulerJob } from '../scheduler.service.js';

/** Settles Tỷ Phú Ember rounds nobody looked at and finishes slips a restart left half-done. */
export const tycoonJob: SchedulerJob = {
  name: 'cards.tycoon',
  everyMin: 1,
  async run(now) {
    return tycoonService.tick(now);
  },
};