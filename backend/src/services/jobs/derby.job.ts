import { derbyService } from '../derby.service.js';
import type { SchedulerJob } from '../scheduler.service.js';

/** Settles Derby Lửa rounds nobody looked at and finishes slips a restart left half-done. */
export const derbyJob: SchedulerJob = {
  name: 'cards.derby',
  everyMin: 1,
  async run(now) {
    return derbyService.tick(now);
  },
};
