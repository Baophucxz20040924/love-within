import { stockService } from '../stock.service.js';
import type { SchedulerJob } from '../scheduler.service.js';

/** Settles Sàn Ember sessions nobody watched and finishes slips a restart left half-done. */
export const stockJob: SchedulerJob = {
  name: 'cards.stock',
  everyMin: 1,
  async run(now) {
    return stockService.tick(now);
  },
};
