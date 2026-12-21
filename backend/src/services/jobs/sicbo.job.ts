import { sicboService } from '../sicbo.service.js';
import type { SchedulerJob } from '../scheduler.service.js';

/** Settles Sicbo Ember rounds nobody looked at and finishes slips a restart left half-done. */
export const sicboJob: SchedulerJob = {
  name: 'cards.sicbo',
  everyMin: 1,
  async run(now) {
    return sicboService.tick(now);
  },
};
