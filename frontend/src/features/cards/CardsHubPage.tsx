import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Avatar } from '../../components/Avatar';
import { Icon } from '../../components/Icon';
import { useToast } from '../../components/Toast';
import { ErrorState, Page, Skeleton } from '../../components/StatusViews';
import { useAuth } from '../auth/AuthContext';
import { cardsApi } from './api';
import { FORMATION_PRESETS, formationPresetFor } from './formation';
import { DIFFICULTY_ICON, EMBER, canMerge, formatCountdown } from './presentation';
import { PackReveal } from './PackReveal';
import { PackSpinAudio } from './pack-spin-audio';
import { RandomPackSpin } from './RandomPackSpin';
import { PackWrapper } from './PackWrapper';
import type { CardDef, Catalog, Difficulty, FormationSnapshot, PackCard, PackDef, PlayerView, PvpChallenge } from './types';
import { useCardOps, useCardState, useCatalog } from './useCardGame';
import { CardsInboxBell, EmberDuelTicker } from './CardsInboxPage';
import { useCardInbox } from './useCardGame';
import { useModal } from '../../hooks/useModal';
import './cards.css';
import './formation.css';

export function EmberPill({ ember, big = false }: { ember: number; big?: boolean }) {
  return <span className={`ember-pill${big ? ' ember-pill--big' : ''}`} aria-label={`${ember} Ember`}><span aria-hidden="true">{EMBER}</span><strong>{ember.toLocaleString('vi-VN')}</strong><small>Ember</small></span>;
}

/** /friends/cards: the game's home. Onboarding, daily rewards, start/continue a match and links to the other screens. */
export function CardsHubPage() {
  const state = useCardState();
  const { catalog, byId, isLoading: catalogLoading, refetch: refetchCatalog } = useCatalog(state.data);
  const inbox = useCardInbox();
  const navigate = useNavigate();
  if (state.isLoading || (catalogLoading && !catalog)) return <Page title="Ember Duel" subtitle="Đấu bài · Dark Within" back="/friends/me" bell={false}><Skeleton height={140} count={3} /></Page>;
  if (state.isError || !state.data || !catalog) {
    return <Page title="Ember Duel" subtitle="Đấu bài · Dark Within" back="/friends/me" bell={false}><ErrorState onRetry={() => { void state.refetch(); void refetchCatalog(); }} /></Page>;
  }
  const p = state.data;
  const mergeable = catalog.cards.filter(c => !c.token && canMerge(catalog, c, p.collection[c.id], p.ember)).length;
  const unopened = Object.values(p.packs).reduce((s, x) => s + x, 0);
  return (
    <Page title="Ember Duel" subtitle="Đấu bài theo lượt" back="/friends/me" bell={false} className="cards-page cards-page--hub" actions={<div className="cards-hub-actions"><CardsInboxBell count={inbox.data?.unread ?? 0} />{p.onboarded && <EmberPill ember={p.ember} />}</div>}>
      <EmberDuelTicker items={inbox.data?.banner ?? []} />
      {!p.onboarded ? <Onboarding catalog={catalog} onDone={() => navigate('/friends/cards/packs')} /> : <>
        <div className="cards-home-grid">
          <BattleCard p={p} catalog={catalog} />
          {/* Inside the grid so phones can lift navigation right under the battle card; wide screens pin it below. */}
          <nav className="cards-tiles" aria-label="Các mục của game">
            <Link to="/friends/cards/collection" className="cards-tile">
              <span className="cards-tile__icon" aria-hidden="true">🗂️</span>
              <strong>Bộ sưu tập</strong>
              <span className="cards-tile__desc">{Object.values(p.collection).filter(e => e.copies > 0).length}/{catalog.cards.filter(c => !c.token).length} lá · xem từng lá và luật</span>
            </Link>
            <Link to="/friends/cards/upgrade" className="cards-tile cards-tile--gold" aria-label={mergeable > 0 ? `Ép thẻ, ${mergeable} lá ghép được ngay` : undefined}>
              <span className="cards-tile__icon" aria-hidden="true">⚒️</span>
              <strong>Ép thẻ</strong>
              {mergeable > 0 && <span className="cards-tile__badge" aria-hidden="true">{mergeable}</span>}
              <span className="cards-tile__desc">{mergeable > 0 ? `${mergeable} lá ghép được ngay` : 'thẻ chính + 1 thẻ +0 cùng tên'} · tới +{catalog.rules.maxLevel}</span>
            </Link>
            <Link to="/friends/cards/decks" className="cards-tile">
              <span className="cards-tile__icon" aria-hidden="true">🃏</span>
              <strong>Bộ bài</strong>
              <span className="cards-tile__desc">{p.decks.length} bộ · {p.decks.find(d => d.id === p.activeDeckId)?.name ?? 'chưa chọn bộ chính'}</span>
            </Link>
            <Link to="/friends/cards/packs" className="cards-tile cards-tile--ember" aria-label={unopened > 0 ? `Mở pack, ${unopened} pack chưa mở` : undefined}>
              <span className="cards-tile__icon" aria-hidden="true">🎁</span>
              <strong>Mở pack</strong>
              {unopened > 0 && <span className="cards-tile__badge" aria-hidden="true">{unopened}</span>}
              <span className="cards-tile__desc">{unopened > 0 ? `${unopened} pack chưa mở` : `${Math.floor(p.ember / (catalog.packs[0]?.price ?? 100))} pack mua được`} · từ {Math.min(...catalog.packs.map(x => x.price))} {EMBER}</span>
            </Link>
          </nav>
          <RandomPackLobby p={p} catalog={catalog} byId={byId} />
          <PvpLobby p={p} catalog={catalog} />
          <DailyCard p={p} catalog={catalog} />
        </div>
        <StatsRow p={p} />
        <Leaderboard />
      </>}
    </Page>
  );
}

interface RandomPackOutcome {
  pack: PackDef;
  owned: number;
  emberSpent: number;
}

/** Entry point for the random pack draw. The tile only opens the preview, while the modal CTA starts the server draw. */
function RandomPackLobby({ p, catalog, byId }: { p: PlayerView; catalog: Catalog; byId: Map<string, CardDef> }) {
  const { run } = useCardOps();
  const [lobbyOpen, setLobbyOpen] = useState(false);
  const [spinOpen, setSpinOpen] = useState(false);
  const [outcome, setOutcome] = useState<RandomPackOutcome | null>(null);
  const [busy, setBusy] = useState<'spin' | 'open' | null>(null);
  const [reveal, setReveal] = useState<{ pack: PackDef; cards: PackCard[]; remaining: number; count: number } | null>(null);
  const audioRef = useRef<PackSpinAudio | null>(null);
  const spinCost = p.daily.freeSpinUsed ? catalog.randomPackPrice : 0;
  const possiblePacks = useMemo(() => [...catalog.packs, ...(catalog.randomPack ? [catalog.randomPack] : [])]
    .filter((pack, index, packs) => packs.findIndex(item => item.id === pack.id) === index), [catalog.packs, catalog.randomPack]);
  const { dialogRef, overlayRef, requestClose } = useModal({ open: lobbyOpen, onClose: () => setLobbyOpen(false), busy: busy !== null });

  useEffect(() => {
    const audio = new PackSpinAudio();
    audioRef.current = audio;
    audio.preload();
    const onVisibility = () => { if (document.hidden) audio.pause(); else audio.recover(); };
    document.addEventListener('visibilitychange', onVisibility);
    return () => { document.removeEventListener('visibilitychange', onVisibility); audio.dispose(); audioRef.current = null; };
  }, []);

  async function spin() {
    if (busy !== null) return;
    audioRef.current?.unlock();
    setLobbyOpen(false);
    setSpinOpen(true);
    setOutcome(null);
    setBusy('spin');
    try {
      const result = await run(op => cardsApi.spinRandom(op));
      if (!result) {
        setSpinOpen(false);
        return;
      }
      const pack = possiblePacks.find(item => item.id === result.result.packId);
      if (!pack) throw new Error('Không tìm thấy loại pack vừa nhận.');
      setOutcome({ pack, owned: result.result.owned, emberSpent: result.result.emberSpent });
    } catch {
      setSpinOpen(false);
    } finally {
      setBusy(null);
    }
  }

  async function openPack(pack: PackDef, count = 1, restoreSpinOnError = false) {
    if (busy !== null) return;
    setBusy('open');
    try {
      const result = await run(op => cardsApi.openPack(op, pack.id, count));
      if (result) setReveal({ pack, cards: result.result.cards, remaining: result.result.remaining, count: result.result.count });
      setSpinOpen(false);
      if (restoreSpinOnError) setOutcome(null);
    } catch {
      // Keep the result reel available when opening fails so the player can retry.
      if (restoreSpinOnError && outcome) setSpinOpen(true);
    } finally {
      setBusy(null);
    }
  }

  const freeSpin = spinCost === 0;
  return <>
    <a href="#random-pack" className="cards-random-entry cards-tile--random" aria-haspopup="dialog" onClick={event => { event.preventDefault(); setLobbyOpen(true); }}>
      <span className="cards-tile__icon" aria-hidden="true">🎲</span>
      <strong>Quay pack</strong>
      <span className="cards-tile__desc">{freeSpin ? '1 lượt miễn phí hôm nay' : `Quay tiếp · ${catalog.randomPackPrice} ${EMBER}`}</span>
    </a>
    {lobbyOpen && <div ref={overlayRef} className="cards-overlay cards-random-lobby" onClick={event => { if (event.target === event.currentTarget) requestClose(); }}>
      <div ref={dialogRef} className="cards-overlay__panel cards-random-lobby__panel" role="dialog" aria-modal="true" aria-label="Quay pack ngẫu nhiên" tabIndex={-1}>
        <header className="cards-overlay__head">
          <div><p className="cards-eyebrow">Vòng quay may mắn</p><h2 id="cards-random-lobby-title">Chọn một pack bất ngờ</h2></div>
          <button type="button" className="btn btn-outline btn-sm" onClick={requestClose}>Đóng</button>
        </header>
        <p className="text-sm text-muted cards-random-lobby__intro">Máy chủ sẽ chọn một trong các loại pack dưới đây cho lượt quay của bạn.</p>
        <ul className="cards-random-lobby__packs" aria-label="Các loại pack có thể nhận">
          {possiblePacks.map(pack => <li key={pack.id}><PackWrapper pack={pack} size="sm" /><span><strong>{pack.name}</strong><small>{pack.tagline}</small></span></li>)}
        </ul>
        <div className="cards-random-lobby__footer">
          <span className="text-sm text-muted">{freeSpin ? 'Lượt đầu mỗi ngày miễn phí.' : `Lượt này giá ${catalog.randomPackPrice} Ember.`}</span>
          <button type="button" className="btn btn-primary btn-lg" disabled={p.ember < spinCost || busy !== null} onClick={() => void spin()}>
            {busy === 'spin' && <span className="spinner" aria-hidden="true" />}{freeSpin ? 'Quay miễn phí' : `Quay 1 pack · ${catalog.randomPackPrice} ${EMBER}`}
          </button>
        </div>
        {p.ember < spinCost && <p className="form-feedback">Bạn cần thêm Ember để quay pack này.</p>}
      </div>
    </div>}
    {spinOpen && <RandomPackSpin
      packs={possiblePacks}
      winner={outcome?.pack ?? null}
      owned={outcome?.owned ?? null}
      emberSpent={outcome?.emberSpent ?? null}
      audio={audioRef.current}
      opening={busy === 'open'}
      onOpenPack={() => { if (outcome) void openPack(outcome.pack, 1, true); }}
      onClose={() => { if (busy === null) { setSpinOpen(false); setOutcome(null); } }}
    />}
    <PackReveal
      pack={reveal?.pack ?? null}
      cards={reveal?.cards ?? null}
      byId={byId}
      remaining={reveal?.remaining ?? 0}
      count={reveal?.count ?? 1}
      busy={busy !== null}
      onOpenNext={() => { if (reveal) void openPack(reveal.pack, Math.min(10, reveal.remaining)); }}
      onClose={() => setReveal(null)}
    />
  </>;
}

function PvpLobby({ p, catalog }: { p: PlayerView; catalog: Catalog }) {
  const navigate = useNavigate();
  const toast = useToast();
  const [target, setTarget] = useState('');
  const ready = p.decks.filter(d => d.problems.length === 0);
  const [deckId, setDeckId] = useState(() => (ready.find(d => d.id === p.activeDeckId) ?? ready[0])?.id ?? '');
  const deck = ready.find(d => d.id === deckId) ?? ready[0];
  const [formation, setFormation] = useState<FormationSnapshot>(() => formationPresetFor(deck?.formation).formation);
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 30_000); return () => clearInterval(t); }, []);
  const challenges = useQuery({ queryKey: ['friends', 'cards', 'pvp-challenges'], queryFn: ({ signal }) => cardsApi.pvpChallenges(signal), staleTime: 5_000, refetchInterval: 8_000 });
  function pickDeck(id: string) {
    setDeckId(id);
    setFormation(formationPresetFor(ready.find(d => d.id === id)?.formation).formation);
  }
  async function challenge() {
    if (!target || !deck) return;
    setBusy(true);
    try { await cardsApi.pvpChallenge({ operationId: crypto.randomUUID(), expectedRevision: p.revision }, target, deck.id, formation); setTarget(''); await challenges.refetch(); }
    catch (error) { toast.error(error instanceof Error ? error.message : 'Không gửi được lời thách đấu.'); }
    finally { setBusy(false); }
  }
  async function answer(item: PvpChallenge, accept: boolean) {
    setBusy(true);
    try {
      const op = { operationId: crypto.randomUUID(), expectedRevision: item.revision };
      if (accept) { const result = await cardsApi.pvpAccept(item.id, op, deck?.id, formation); navigate(`/friends/cards/pvp/${result.matchId}`); }
      else await cardsApi.pvpDecline(item.id, op);
      await challenges.refetch();
    } catch (error) { toast.error(error instanceof Error ? error.message : 'Không xử lý được lời thách đấu.'); }
    finally { setBusy(false); }
  }
  return <section className="card cards-pvp" aria-label="Đấu với bạn bè">
    <header className="cards-daily__head"><div><p className="cards-eyebrow">Dark Within</p><h2>Đấu với bạn bè</h2></div><span className="chip chip--brand">PvP</span></header>
    <p className="text-sm text-muted">Bộ bài và đội hình được chốt ngay khi gửi lời mời. Mỗi lượt có {Math.round(catalog.rules.idleTimeoutMs / 60_000)} phút, hết giờ thì bên đang giữ lượt bị xử thua.</p>
    {deck ? <>
      {ready.length > 1 && <label className="cards-pvp__formation"><strong>Bộ bài mang vào trận</strong><select className="input" value={deck.id} onChange={event => pickDeck(event.target.value)}>{ready.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>}
      <div className="cards-pvp__formation"><strong>Đội hình gửi kèm</strong><div className="cards-pvp__presets">{FORMATION_PRESETS.map(preset => <button key={preset.id} type="button" className={`chip${formationPresetFor(formation).id === preset.id ? ' chip--brand' : ''}`} aria-pressed={formationPresetFor(formation).id === preset.id} onClick={() => setFormation(preset.formation)}>{preset.label}</button>)}</div></div>
      <div className="cards-pvp__challenge"><select className="input" aria-label="Chọn bạn để thách đấu" value={target} onChange={event => setTarget(event.target.value)}><option value="">Chọn một người bạn</option>{(challenges.data?.friends ?? []).map(item => <option key={item.id} value={item.id}>{item.displayName}</option>)}</select><button type="button" className="btn btn-primary" disabled={!target || busy} onClick={() => void challenge()}>Thách đấu</button></div>
    </> : <p className="text-sm text-muted">Hãy hoàn thiện một bộ bài trước khi đấu PvP.</p>}
    {challenges.data?.challenges.length ? <ul className="cards-pvp__list">{challenges.data.challenges.map(item => <li key={item.id}><div><strong>{item.role === 'received' ? `${item.opponent.displayName} thách đấu bạn` : `Đã gửi tới ${item.opponent.displayName}`}</strong><span className="text-sm text-muted">{item.active ? 'Trận đang diễn ra' : `Đang chờ phản hồi · hết hạn sau ${formatCountdown(Date.parse(item.expiresAt) - now)}`}</span></div>{item.role === 'received' && item.status === 'pending' ? <span className="btn-row"><button type="button" className="btn btn-sm btn-primary" disabled={busy} onClick={() => void answer(item, true)}>Chấp nhận</button><button type="button" className="btn btn-sm btn-ghost" disabled={busy} onClick={() => void answer(item, false)}>Từ chối</button></span> : item.matchId ? <button type="button" className="btn btn-sm btn-primary" onClick={() => navigate(`/friends/cards/pvp/${item.matchId}`)}>Vào trận</button> : <span className="chip">Đã gửi</span>}</li>)}</ul> : <p className="text-sm text-muted">Chưa có lời thách đấu nào.</p>}
  </section>;
}

function Onboarding({ catalog, onDone }: { catalog: Catalog; onDone: () => void }) {
  const { run } = useCardOps();
  const [busy, setBusy] = useState(false);
  async function start() {
    setBusy(true);
    try { const r = await run(op => cardsApi.onboard(op)); if (r) onDone(); }
    catch { /* toasted */ }
    finally { setBusy(false); }
  }
  return (
    <section className="card cards-onboard">
      <div className="cards-onboard__cast" aria-hidden="true"><span>🛡️</span><span>🔥</span><span>⛵</span></div>
      <h2>Trò chơi đấu bài của Dark Within</h2>
      <p>Thu thập lá bài, dựng bộ 20 lá rồi đấu theo lượt với AI. Thắng để nhận Ember, mua pack, nâng cấp lá bài. Không có nạp tiền.</p>
      <ol className="cards-howto">
        <li><span className="cards-howto__n">1</span><strong>Đấu theo đội hình</strong>Hạ tướng địch từ {catalog.rules.heroHp} máu về 0. Hàng thủ bảo vệ hàng công và tướng. Sinh vật có Xông được đánh thẳng tướng ngay lượt vào sân, còn Lao đánh được cả hai hàng và đánh thẳng tướng khi hàng thủ trống.</li>
        <li><span className="cards-howto__n">2</span><strong>Nhận Ember</strong>Thắng, điểm danh và nhiệm vụ ngày đều cho {EMBER}. Từ {Math.min(...catalog.packs.map(x => x.price))} {EMBER} một pack 5 lá, có pack riêng cho từng phe và pack chỉ gồm phép, bẫy.</li>
        <li><span className="cards-howto__n">3</span><strong>Ép thẻ kiểu FIFA</strong>Ghép thẻ chính với 1 thẻ +0 cùng tên để lên 1 cấp, tới +{catalog.rules.maxLevel}. Lá càng hiếm, mỗi cấp càng mạnh thêm. Hụt thì mất thẻ +0 và thẻ chính có thể rớt cấp; tỉ lệ không công khai.</li>
      </ol>
      <div className="cards-onboard__gift">
        <strong>Quà tân thủ</strong>
        <span>Bộ khởi đầu 20 lá · {catalog.rewards.onboardingEmber} {EMBER} · {catalog.rewards.onboardingPacks} pack (mở ở mục Mở pack)</span>
      </div>
      <button type="button" className="btn btn-primary btn-lg btn-block" disabled={busy} onClick={start}>
        {busy && <span className="spinner" aria-hidden="true" />}Nhận bộ khởi đầu
      </button>
    </section>
  );
}

function BattleCard({ p, catalog }: { p: PlayerView; catalog: Catalog }) {
  const navigate = useNavigate();
  const { run } = useCardOps();
  const [difficulty, setDifficulty] = useState<Difficulty>(() => (localStorage.getItem('lw.cards.difficulty') as Difficulty) || 'normal');
  const [busy, setBusy] = useState(false);
  const active = p.match?.status === 'active' ? p.match : null;
  const deck = p.decks.find(d => d.id === p.activeDeckId) ?? null;
  const [formation, setFormation] = useState<FormationSnapshot>(() => formationPresetFor(deck?.formation).formation);
  const deckOk = Boolean(deck && deck.problems.length === 0);
  useEffect(() => { localStorage.setItem('lw.cards.difficulty', difficulty); }, [difficulty]);
  async function start() {
    setBusy(true);
    try { const r = await run(op => cardsApi.startMatch(op, difficulty, deck?.id, formation)); if (r) navigate('/friends/cards/battle', { state: { events: r.result.events } }); }
    catch { /* toasted */ }
    finally { setBusy(false); }
  }
  const info = catalog.difficulties[difficulty];
  return (
    <section className="card cards-battle">
      {active ? <>
        <p className="cards-eyebrow">Trận đang diễn ra</p>
        <h2>Bạn vs {active.ai.deckName} · {catalog.difficulties[active.difficulty].label}</h2>
        <p className="text-sm text-muted">Lượt {active.player.turns}/{active.turnsPerSide} · Bạn {active.player.hp} máu · AI {active.ai.hp} máu · trận hết hạn nếu bỏ quá 30 phút.</p>
        <Link to="/friends/cards/battle" className="btn btn-primary btn-lg btn-block">Tiếp tục trận</Link>
      </> : <>
        <p className="cards-eyebrow">Đấu với AI</p>
        <div className="segmented cards-difficulty" role="radiogroup" aria-label="Độ khó">
          {(Object.keys(catalog.difficulties) as Difficulty[]).map(d => (
            <button key={d} type="button" role="radio" aria-checked={difficulty === d} className={`segmented__item${difficulty === d ? ' is-active' : ''}`} onClick={() => setDifficulty(d)}>
              <span aria-hidden="true">{DIFFICULTY_ICON[d]}</span> {catalog.difficulties[d].label}
              {p.stats.firstWin[d] && <Icon name="check" size={14} className="cards-difficulty__won" />}
            </button>
          ))}
        </div>
        <p className="text-sm text-muted cards-difficulty__desc">{info.description}</p>
        <p className="text-sm text-muted cards-difficulty__decks">Bộ bài AI có thể gặp: {(catalog.aiDecks[difficulty] ?? []).map(d => d.name).join(' · ')}.</p>
        <section className="match-formation" aria-label="Đội hình trước trận">
          <header><div><p className="cards-eyebrow">Chiến thuật</p><h3>Đội hình trước trận</h3></div><span className="match-formation__summary">{formation.slots.filter(slot => slot.lane === 'frontline').length} trước · {formation.slots.filter(slot => slot.lane === 'backline').length} sau</span></header>
          <div className="match-formation__presets">{FORMATION_PRESETS.map(preset => {
            const active = preset.frontline === formation.slots.filter(slot => slot.lane === 'frontline').length;
            return <button key={preset.id} type="button" className={`match-formation__preset${active ? ' is-active' : ''}`} aria-pressed={active} onClick={() => setFormation(preset.formation)}><strong>{preset.label.split(' · ')[0]}</strong><small>{preset.frontline} trước · {preset.backline} sau</small><span>{preset.description}</span></button>;
          })}</div>
          <p className="text-sm text-muted match-formation__note">Chỉ áp dụng cho trận này, đội hình đã lưu của bộ bài giữ nguyên.</p>
        </section>
        <dl className="cards-kv">
          <div><dt>Thắng</dt><dd>+{Math.round(catalog.rewards.winBase * info.rewardMultiplier)} {EMBER}{!p.stats.firstWin[difficulty] && <> · lần đầu +{catalog.rewards.firstWinPerDifficulty}</>}</dd></div>
          <div><dt>Thua / hòa</dt><dd>+{catalog.rewards.loss} {EMBER}</dd></div>
          <div><dt>Bộ bài</dt><dd>{deck ? <>{deck.name} {deckOk ? <span className="chip chip--success">Sẵn sàng</span> : <Link to={`/friends/cards/decks/${deck.id}`} className="chip chip--warning">Cần sửa</Link>}</> : <Link to="/friends/cards/decks">Chọn bộ bài</Link>}</dd></div>
        </dl>
        <button type="button" className="btn btn-primary btn-lg btn-block" disabled={busy || !deckOk} onClick={start}>
          {busy && <span className="spinner" aria-hidden="true" />}Bắt đầu trận {info.label.toLowerCase()}
        </button>
      </>}
    </section>
  );
}

function DailyCard({ p, catalog }: { p: PlayerView; catalog: Catalog }) {
  const { run } = useCardOps();
  const [busy, setBusy] = useState<string | null>(null);
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 60_000); return () => clearInterval(t); }, []);
  async function act(id: string, fn: Parameters<typeof run>[0]) {
    setBusy(id);
    try { await run(fn); } catch { /* toasted */ } finally { setBusy(null); }
  }
  const questText = (id: string) => catalog.quests.find(q => q.id === id)?.text ?? id;
  return (
    <section className="card cards-daily">
      <header className="cards-daily__head">
        <div><p className="cards-eyebrow">Hôm nay</p><h2>Thưởng ngày</h2></div>
        <span className="text-sm text-muted">Làm mới sau {formatCountdown(p.daily.resetsAt - now)}</span>
      </header>
      <ul className="cards-quests">
        <li className={p.daily.loginClaimed ? 'is-done' : ''}>
          <div className="cards-quest__body"><strong>Điểm danh</strong><span>Mỗi ngày một lần</span></div>
          <button type="button" className="btn btn-sm btn-primary" disabled={p.daily.loginClaimed || busy !== null} onClick={() => act('login', op => cardsApi.claimLogin(op))}>
            {p.daily.loginClaimed ? 'Đã nhận' : `+${catalog.rewards.dailyLogin} ${EMBER}`}
          </button>
        </li>
        {p.daily.quests.map(q => (
          <li key={q.id} className={q.claimed ? 'is-done' : ''}>
            <div className="cards-quest__body">
              <strong>{questText(q.id)}</strong>
              <span className="progress cards-quest__bar" aria-label={`${q.progress}/${q.target}`}><span className="progress__fill" style={{ width: `${Math.min(100, (q.progress / q.target) * 100)}%` }} /></span>
              <span>{Math.min(q.progress, q.target)}/{q.target}</span>
            </div>
            <button type="button" className="btn btn-sm btn-primary" disabled={q.claimed || q.progress < q.target || busy !== null} onClick={() => act(q.id, op => cardsApi.claimQuest(op, q.id))}>
              {q.claimed ? 'Đã nhận' : `+${catalog.rewards.quest} ${EMBER}`}
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

function StatsRow({ p }: { p: PlayerView }) {
  const total = p.stats.wins + p.stats.losses + p.stats.draws;
  return (
    <ul className="cards-stats" aria-label="Thống kê">
      <li><strong>{p.stats.wins}</strong><span>thắng</span></li>
      <li><strong>{total ? Math.round((p.stats.wins / total) * 100) : 0}%</strong><span>tỉ lệ thắng</span></li>
      <li><strong>{p.stats.packsOpened}</strong><span>pack đã mở</span></li>
      <li><strong>{p.stats.upgradesOk}</strong><span>nâng cấp</span></li>
    </ul>
  );
}

function Leaderboard() {
  const { me } = useAuth();
  const [open, setOpen] = useState(false);
  const board = useQuery({ queryKey: ['friends', 'cards', 'board'], queryFn: ({ signal }) => cardsApi.board(undefined, signal), enabled: open, staleTime: 60_000 });
  return (
    <section className="card cards-board">
      <button type="button" className="cards-board__toggle" aria-expanded={open} onClick={() => setOpen(o => !o)}>
        <span><p className="cards-eyebrow">Bạn bè</p><h2>Bảng xếp hạng số trận thắng</h2></span>
        <Icon name={open ? 'chevronLeft' : 'chevronRight'} className="text-muted" />
      </button>
      {open && (board.isLoading ? <Skeleton height={48} count={3} /> : board.isError || !board.data ? <ErrorState onRetry={() => void board.refetch()} /> : board.data.items.length === 0 ? <p className="text-sm text-muted">Chưa có bạn bè nào chơi. Mời bạn vào hội để cùng so tài.</p> : (
        <ol className="cards-board__list">
          {board.data.items.map(item => (
            <li key={item.player.id} className={item.player.id === me?.user.id ? 'is-me' : ''}>
              <span className="cards-board__rank">#{item.rank}</span>
              <Avatar name={item.player.displayName} src={item.player.avatarUrl} size={32} />
              <span className="cards-board__name">{item.player.displayName}{item.player.id === me?.user.id ? ' (bạn)' : ''}</span>
              <strong>{item.wins} thắng</strong>
            </li>
          ))}
        </ol>
      ))}
    </section>
  );
}
