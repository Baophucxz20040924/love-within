import { lazy, type ComponentType } from 'react';

/**
 * The friends space has its own chunks, kept out of the couple app's prefetch list
 * (app/lazyPages.ts): couple sessions never download them.
 */
const loaders = {
  layout: () => import('./FriendsLayout'),
  feed: () => import('../../pages/FriendsFeedPage'),
  people: () => import('../../pages/FriendsPeoplePage'),
  post: () => import('../../pages/FriendPostPage'),
  me: () => import('../../pages/FriendsMePage'),
  notifications: () => import('../../pages/FriendsNotificationsPage'),
  profile: () => import('../../pages/FriendProfilePage'),
  blocked: () => import('../../pages/FriendsBlockedPage'),
  invites: () => import('../../pages/FriendsInvitesPage'),
  notificationSettings: () => import('../../pages/FriendsNotificationSettingsPage'),
  events: () => import('../../pages/FriendEventsPage'),
  event: () => import('../../pages/FriendEventPage'),
  outings: () => import('../../pages/FriendOutingsPage'),
  outing: () => import('../../pages/FriendOutingPage'),
  scam: () => import('../scam/ScamGamePage'),
  cardsHub: () => import('../cards/CardsHubPage'),
  cardsInbox: () => import('../cards/CardsInboxPage'),
  cardsCollection: () => import('../cards/CollectionPage'),
  cardsDecks: () => import('../cards/DecksPage'),
  cardsDeckBuilder: () => import('../cards/DeckBuilderPage'),
  cardsPacks: () => import('../cards/PacksPage'),
  cardsUpgrade: () => import('../cards/UpgradePage'),
  cardsShrine: () => import('../cards/ShrinePage'),
  cardsBattle: () => import('../cards/BattlePage'),
  cardsPvpBattle: () => import('../cards/PvpBattlePage'),
  sports: () => import('../sports/SportsBettingPage'),
  esportLobby: () => import('../esport/EsportLobbyPage'),
  valorant: () => import('../esport/ValorantPage'),
  aviator: () => import('../cards/AviatorPage'),
  derby: () => import('../cards/DerbyPage'),
  crazy: () => import('../cards/CrazyPage'),
  casino: () => import('../cards/CasinoLobbyPage'),
  blackjackTable: () => import('../cards/BlackjackTable'),
  sicbo: () => import('../cards/SicboPage'),
  baccarat: () => import('../cards/BaccaratPage'),
  stock: () => import('../cards/StockPage'),
  funky: () => import('../cards/FunkyPage'),
  icefish: () => import('../cards/IcefishPage'),
  tycoon: () => import('../cards/TycoonPage'),
  slot: () => import('../cards/SlotPage'),
  slotLobby: () => import('../cards/SlotLobbyPage'),
  mist: () => import('../cards/MistPage'),
  avia: () => import('../cards/AviaPage'),
};

function page<K extends string, M extends Record<K, ComponentType>>(load: () => Promise<M>, name: K) {
  return lazy(async () => ({ default: (await load())[name] }));
}

export const FriendsLayout = page(loaders.layout, 'FriendsLayout');
export const FriendsFeedPage = page(loaders.feed, 'FriendsFeedPage');
export const FriendsPeoplePage = page(loaders.people, 'FriendsPeoplePage');
export const FriendPostPage = page(loaders.post, 'FriendPostPage');
export const FriendsMePage = page(loaders.me, 'FriendsMePage');
export const FriendsNotificationsPage = page(loaders.notifications, 'FriendsNotificationsPage');
export const FriendProfilePage = page(loaders.profile, 'FriendProfilePage');
export const FriendsBlockedPage = page(loaders.blocked, 'FriendsBlockedPage');
export const FriendsInvitesPage = page(loaders.invites, 'FriendsInvitesPage');
export const FriendsNotificationSettingsPage = page(loaders.notificationSettings, 'FriendsNotificationSettingsPage');
export const FriendEventsPage = page(loaders.events, 'FriendEventsPage');
export const FriendEventPage = page(loaders.event, 'FriendEventPage');
export const FriendOutingsPage = page(loaders.outings, 'FriendOutingsPage');
export const FriendOutingPage = page(loaders.outing, 'FriendOutingPage');
export const ScamGamePage = page(loaders.scam, 'ScamGamePage');
/** Ember Duel (card game): feature chunks load only when the player opens them. */
export const CardsHubPage = page(loaders.cardsHub, 'CardsHubPage');
export const CardsInboxPage = page(loaders.cardsInbox, 'CardsInboxPage');
export const CollectionPage = page(loaders.cardsCollection, 'CollectionPage');
export const DecksPage = page(loaders.cardsDecks, 'DecksPage');
export const DeckBuilderPage = page(loaders.cardsDeckBuilder, 'DeckBuilderPage');
export const PacksPage = page(loaders.cardsPacks, 'PacksPage');
export const UpgradePage = page(loaders.cardsUpgrade, 'UpgradePage');
export const ShrinePage = page(loaders.cardsShrine, 'ShrinePage');
export const BattlePage = page(loaders.cardsBattle, 'BattlePage');
export const PvpBattlePage = page(loaders.cardsPvpBattle, 'PvpBattlePage');
export const SportsBettingPage = page(loaders.sports, 'SportsBettingPage');
export const EsportLobbyPage = page(loaders.esportLobby, 'EsportLobbyPage');
export const ValorantPage = page(loaders.valorant, 'ValorantPage');
export const AviatorPage = page(loaders.aviator, 'AviatorPage');
export const DerbyPage = page(loaders.derby, 'DerbyPage');
export const CrazyPage = page(loaders.crazy, 'CrazyPage');
export const CasinoLobbyPage = page(loaders.casino, 'CasinoLobbyPage');
export const BlackjackTablePage = page(loaders.blackjackTable, 'BlackjackTablePage');
export const SicboPage = page(loaders.sicbo, 'SicboPage');
export const BaccaratPage = page(loaders.baccarat, 'BaccaratPage');
export const StockPage = page(loaders.stock, 'StockPage');
export const FunkyPage = page(loaders.funky, 'FunkyPage');
export const IcefishPage = page(loaders.icefish, 'IcefishPage');
export const TycoonPage = page(loaders.tycoon, 'TycoonPage');
export const SlotPage = page(loaders.slot, 'SlotPage');
export const SlotLobbyPage = page(loaders.slotLobby, 'SlotLobbyPage');
export const MistPage = page(loaders.mist, 'MistPage');
export const AviaPage = page(loaders.avia, 'AviaPage');
/** Public landing of /j/<code>: loaded on its own (not prefetched with the space). */
export const InviteLandingPage = page(() => import('../../pages/InviteLandingPage'), 'InviteLandingPage');

/** The entire speculative budget for one friends shell activation. */
export const friendsPrefetchCandidates = [
  { path: '/friends/people', load: loaders.people },
  { path: '/friends/events', load: loaders.events },
] as const;
