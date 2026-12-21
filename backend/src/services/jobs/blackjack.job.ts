import { blackjackService } from '../blackjack.service.js';
import type { SchedulerJob } from '../scheduler.service.js';

/** Moves on Ember Blackjack rounds nobody is watching, finishes bets a restart left half-done, closes forgotten tables. */
export const blackjackJob: SchedulerJob = {
  name: 'cards.blackjack',
  everyMin: 1,
  async run(now) {
    return blackjackService.tick(now);
  },
};
