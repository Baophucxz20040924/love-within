import { aviatorService } from '../aviator.service.js';
import type { SchedulerJob } from '../scheduler.service.js';

/** Advances the server-authoritative round and settles auto-cashouts after restarts. */
export const aviatorJob: SchedulerJob = {
  name: 'cards.aviator',
  everyMin: 1,
  async run(now) {
    return aviatorService.tick(now);
  },
};
