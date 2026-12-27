import { icefishService } from '../icefish.service.js';
import type { SchedulerJob } from '../scheduler.service.js';

/** Settles Câu Cá Băng rounds nobody looked at and finishes slips a restart left half-done. */
export const icefishJob: SchedulerJob = {
  name: 'cards.icefish',
  everyMin: 1,
  async run(now) {
    return icefishService.tick(now);
  },
};