import { baccaratService } from '../baccarat.service.js';
import type { SchedulerJob } from '../scheduler.service.js';
export const baccaratJob: SchedulerJob = { name: 'cards.baccarat', everyMin: 1, async run(now) { return baccaratService.tick(now); } };
