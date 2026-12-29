import type { AdminIdentity } from './admin.service.js';
import { credentialService } from './credential.service.js';
import { STEER_ROUNDS, listFunkySteers, setFunkySteer, stopFunkySteer } from './opsFunkySteer.service.js';

/** The Funky Ember steer on the admin page. Every call answers with the whole list as it is stored now. */
export const adminFunkySteerService = {
  async list(actor: AdminIdentity) {
    await credentialService.assertAdmin(actor.userId, actor.credentialVersion);
    return { limits: STEER_ROUNDS, steers: await listFunkySteers() };
  },

  async set(actor: AdminIdentity, input: { email: string; rounds?: number }) {
    await credentialService.assertAdmin(actor.userId, actor.credentialVersion);
    await setFunkySteer(input.email, input.rounds, actor.userId);
    return adminFunkySteerService.list(actor);
  },

  async stop(actor: AdminIdentity, input: { email: string }) {
    await credentialService.assertAdmin(actor.userId, actor.credentialVersion);
    await stopFunkySteer(input.email, actor.userId);
    return adminFunkySteerService.list(actor);
  },
};
