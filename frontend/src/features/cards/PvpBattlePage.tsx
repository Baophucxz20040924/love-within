import { useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { Page, Skeleton } from '../../components/StatusViews';
import { useToast } from '../../components/Toast';
import { cardsApi } from './api';
import { CardArt } from './CardArt';
import { CardFace } from './CardFace';
import { useCatalog } from './useCardGame';
import type { Action, CardDef, FormationSnapshot, Minion, PvpMatchView } from './types';
import './cards.css';
import './formation.css';

export function PvpBattlePage() {
  const { matchId = '' } = useParams();
  const { catalog, byId, isLoading: catalogLoading } = useCatalog();
  const [view, setView] = useState<PvpMatchView | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    async function load() { try { const next = await cardsApi.pvpMatch(matchId); if (alive) setView(next); } catch (e) { if (alive) setError(e instanceof Error ? e.message : 'Không tải được trận PvP.'); } }
    void load(); const timer = window.setInterval(load, 3_000); return () => { alive = false; window.clearInterval(timer); };
  }, [matchId]);
  if (catalogLoading || !catalog) return <Page title="Ember Duel PvP" back="/friends/cards" bell={false}><Skeleton height={180} count={2} /></Page>;
  if (!view) return <Page title="Ember Duel PvP" back="/friends/cards" bell={false}><p role="alert" className="form-feedback">{error ?? 'Đang tải trận đấu…'}</p></Page>;
  return <PvpBoard initial={view} byId={byId} />;
}

function PvpBoard({ initial, byId }: { initial: PvpMatchView; byId: Map<string, CardDef> }) {
  const [view, setView] = useState(initial);
  const [selected, setSelected] = useState<number | null>(null);
  const [selectedIid, setSelectedIid] = useState<number | null>(null);
  const [summonSlot, setSummonSlot] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const toast = useToast();
  useEffect(() => { setView(current => initial.revision >= current.revision ? initial : current); }, [initial]);
  const myTurn = view.status === 'active' && view.whoseTurn === 'player';
  const selectedCard = selected === null ? null : view.player.hand[selected];
  const selectedDef = selectedCard ? byId.get(selectedCard.cardId) : undefined;
  const targetForCard = selected === null ? undefined : view.legal.targets[selected];
  async function send(action: Action) {
    if ((action.type !== 'concede' && !myTurn) || busy) return;
    setBusy(true); setError(null);
    try { const result = await cardsApi.pvpAction(view.id, { operationId: crypto.randomUUID(), expectedRevision: view.revision, matchId: view.id }, action); setView(result); setSelected(null); setSummonSlot(null); setSelectedIid(null); }
    catch (e) { const message = e instanceof Error ? e.message : 'Không gửi được thao tác.'; setError(message); toast.error(message); }
    finally { setBusy(false); }
  }
  function play(index: number) {
    const card = view.player.hand[index]; const def = card ? byId.get(card.cardId) : undefined;
    if (!def || !view.legal.playable.includes(index)) return;
    const targets = view.legal.targets[index] ?? [];
    if (targets.length) { setSelected(index); return; }
    if (def.type === 'minion') { setSelected(index); return; }
    void send({ type: 'play', handIndex: index });
  }
  function target(id: string) {
    if (selected !== null) { void send({ type: 'play', handIndex: selected, targetId: id, ...(selectedDef?.type === 'minion' && view.legal.slots[0] ? { slotId: view.legal.slots[0] } : {}) }); return; }
    if (selectedIid !== null && view.legal.attackers[selectedIid]?.includes(id)) { void send({ type: 'attack', attackerIid: selectedIid, targetId: id }); }
  }
  function tapOwnMinion(minion: Minion) {
    if (!myTurn) return;
    if (selected !== null && targetForCard?.includes(`m:${minion.iid}`)) { target(`m:${minion.iid}`); return; }
    setSelected(null); setSummonSlot(null); setSelectedIid(current => current === minion.iid ? null : minion.iid);
  }
  function chooseSlot(slotId: string) {
    setSummonSlot(slotId);
    if (selected !== null && selectedDef?.type === 'minion' && !(view.legal.targets[selected] ?? []).length) {
      void send({ type: 'play', handIndex: selected, slotId });
    }
  }
  return <Page title="Ember Duel PvP" subtitle={`${view.opponent.displayName} · ${myTurn ? 'Lượt của bạn' : view.status === 'active' ? 'Đối thủ đang đi' : 'Trận đã kết thúc'}`} back="/friends/cards" bell={false} className="cards-page">
    <section className="battle pvp-battle" aria-busy={busy}>
      <header className="battle__top"><Link to="/friends/cards" className="battle__leave">← <span>Rời</span></Link><div className="battle__turn"><strong>{view.status === 'active' ? (myTurn ? 'Lượt của bạn' : 'Đối thủ đang đi') : 'Trận đã kết thúc'}</strong><span>{view.player.hp} máu · {view.ai.hp} máu · revision {view.revision}</span></div><span className="chip chip--brand">PvP</span></header>
      <PvpHero name={view.opponent.displayName} hp={view.ai.hp} maxHp={view.ai.maxHp} />
      <PvpLaneBoard minions={view.ai.board} formation={view.ai.formation} byId={byId} targetable={id => Boolean((selected !== null && targetForCard?.includes(id)) || (selectedIid !== null && view.legal.attackers[selectedIid]?.includes(id)))} onTarget={target} />
      <p className="battle__lane-phase">{view.player.phase === 'formation' ? 'Formation Phase' : 'Main Phase'} · {myTurn ? 'Bạn có thể thao tác' : 'Chờ đối thủ'}</p>
      <BattleLegend />
      {error && <p className="battle__error" role="alert">{error}</p>}
      <PvpLaneBoard minions={view.player.board} formation={view.player.formation} byId={byId} own selectedIid={selectedIid} onOwnMinion={tapOwnMinion} targetable={id => Boolean(selected !== null && targetForCard?.includes(id))} onTarget={target} />
      <PvpHero name="Bạn" hp={view.player.hp} maxHp={view.player.maxHp} />
      <div className="battle__dock">
      <div className="battle__hand pvp-battle__hand">{view.player.hand.map((card, index) => { const def = byId.get(card.cardId); return def ? <button key={`${card.iid}-${index}`} type="button" className={`battle__card${view.legal.playable.includes(index) ? ' is-highlight' : ''}`} onClick={() => play(index)}><CardFace def={def} level={card.level} size="sm" /><span className="text-sm">{def.name}</span></button> : null; })}</div>
      {selected !== null && selectedDef && <div className="battle__selected"><strong>{selectedDef.name}</strong>{selectedDef.type === 'minion' && !(targetForCard ?? []).length ? <><span>Chọn ô triệu hồi</span><div className="battle__slot-buttons">{view.legal.slots.map(slotId => { const slot = view.player.formation.slots.find(item => item.id === slotId); return <button key={slotId} type="button" className={`chip${summonSlot === slotId ? ' chip--brand' : ''}`} aria-pressed={summonSlot === slotId} onClick={() => chooseSlot(slotId)}>{slot?.lane === 'frontline' ? 'Frontline' : 'Backline'} · {slotId}</button>; })}</div></> : <><span>Chọn mục tiêu trên sân</span><div className="pvp-battle__targets">{(targetForCard ?? []).map(id => <button key={id} type="button" className="btn btn-sm btn-secondary" onClick={() => target(id)}>{id.startsWith('m:') ? (view.player.board.find(minion => `m:${minion.iid}` === id) ?? view.ai.board.find(minion => `m:${minion.iid}` === id) ? 'Sinh vật' : id) : id === 'h:ai' ? 'Tướng đối thủ' : 'Tướng của bạn'}</button>)}<button type="button" className="btn btn-sm btn-ghost" onClick={() => { setSelected(null); setSummonSlot(null); }}>Hủy</button></div></>}{selectedDef.type === 'minion' && view.legal.slots.length === 0 && <span className="chip chip--warning">Không còn ô trống</span>}</div>}
      {selectedIid !== null && view.player.phase === 'formation' && <div className="pvp-battle__targets">{view.legal.moves.filter(move => move.iid === selectedIid).map(move => <button key={move.slotId} type="button" className="btn btn-sm btn-secondary" onClick={() => void send({ type: 'move', iid: selectedIid, slotId: move.slotId })}>Move · {move.slotId}</button>)}{view.legal.swaps.filter(pair => pair.firstIid === selectedIid || pair.secondIid === selectedIid).map(pair => <button key={`${pair.firstIid}-${pair.secondIid}`} type="button" className="btn btn-sm btn-secondary" onClick={() => void send({ type: 'swap', firstIid: pair.firstIid, secondIid: pair.secondIid })}>Swap</button>)}</div>}
      <div className="pvp-battle__actions"><button type="button" className="btn btn-primary btn-lg" disabled={!myTurn || busy} onClick={() => void send({ type: view.player.phase === 'formation' ? 'mainPhase' : 'endTurn' })}>{view.player.phase === 'formation' ? 'Vào Main Phase' : 'Kết thúc lượt'}</button>{view.status === 'active' && <button type="button" className="btn btn-danger" disabled={busy} onClick={() => void send({ type: 'concede' })}>Bỏ cuộc</button>}</div>
      </div>
    </section>
  </Page>;
}

function PvpHero({ name, hp, maxHp }: { name: string; hp: number; maxHp: number }) { return <div className="duel-hero pvp-battle__hero"><strong>{name}</strong><span>{hp}/{maxHp} HP</span></div>; }

function BattleLegend() {
  return <div className="battle__legend" aria-label="Chú thích màu chỉ số và thế đứng">
    <span><i className="battle__legend-swatch battle__legend-swatch--attack" />Công</span>
    <span><i className="battle__legend-swatch battle__legend-swatch--health" />Máu</span>
    <span><i className="battle__legend-swatch battle__legend-swatch--defense" />Thế thủ</span>
  </div>;
}

function PvpLaneBoard({ minions, formation, byId, own = false, selectedIid, onOwnMinion, targetable, onTarget }: { minions: Minion[]; formation: FormationSnapshot; byId: Map<string, CardDef>; own?: boolean; selectedIid?: number | null; onOwnMinion?: (minion: Minion) => void; targetable?: (id: string) => boolean; onTarget?: (id: string) => void }) {
  const lanes = useMemo(() => (['frontline', 'backline'] as const).map(lane => ({ lane, slots: formation.slots.filter(slot => slot.lane === lane) })), [formation]);
  return <div className={`battle-lane-wrap battle-lane-wrap--${own ? 'player' : 'ai'}`}>{lanes.map(({ lane, slots }) => <div key={lane}><span className="battle-lane__label">{lane === 'frontline' ? 'Frontline' : 'Backline'}</span><div className={`battle-lane battle-lane--${lane} battle-lane--slots-${slots.length}`}>{slots.map(slot => { const minion = minions.find(item => item.slotId === slot.id); const def = minion ? byId.get(minion.cardId) : undefined; const highlighted = minion ? Boolean(targetable?.(`m:${minion.iid}`)) : false; return minion && def ? <button key={slot.id} type="button" className={`minion minion--${minion.position}${selectedIid === minion.iid ? ' is-selected' : ''}${highlighted ? ' is-targetable' : ''}`} onClick={() => own ? onOwnMinion?.(minion) : onTarget?.(`m:${minion.iid}`)}><span className="minion__inner"><CardArt def={def} size="xs" className="minion__art" /><span className="minion__name">{def.name}</span><span className={`minion__pos minion__pos--${minion.position}`}>{minion.position === 'attack' ? 'Công' : 'Thủ'}</span><span className="minion__stats"><b className="minion__atk">{minion.attack}</b><b className="minion__hp">{minion.health}</b></span></span></button> : <span key={slot.id} className="formation-slot">Ô trống</span>; })}</div></div>)}</div>;
}
