import { useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { Page, Skeleton } from '../../components/StatusViews';
import { useToast } from '../../components/Toast';
import { cardsApi } from './api';
import { CardArt } from './CardArt';
import { CardFace } from './CardFace';
import { cardCost } from './presentation';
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
  if (catalogLoading || !catalog) return <Page title="Ember Duel PvP" back="/friends/cards" bell={false} className="cards-page cards-page--battle"><Skeleton height={180} count={2} /></Page>;
  if (!view) return <Page title="Ember Duel PvP" back="/friends/cards" bell={false} className="cards-page cards-page--battle"><p role="alert" className="form-feedback">{error ?? 'Đang tải trận đấu…'}</p></Page>;
  return <PvpBoard initial={view} byId={byId} />;
}

function PvpBoard({ initial, byId }: { initial: PvpMatchView; byId: Map<string, CardDef> }) {
  const [view, setView] = useState(initial);
  const [selected, setSelected] = useState<number | null>(null);
  const [selectedIid, setSelectedIid] = useState<number | null>(null);
  const [summonSlot, setSummonSlot] = useState<string | null>(null);
  const [attackMotion, setAttackMotion] = useState<{ attackerIid: number; targetIid?: number }>({ attackerIid: -1 });
  const [flash, setFlash] = useState<{ iids: number[]; hero?: 'player' | 'ai'; amount?: number; kind: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const toast = useToast();
  useEffect(() => { setView(current => initial.revision >= current.revision ? initial : current); }, [initial]);
  const myTurn = view.status === 'active' && view.whoseTurn === 'player';
  const selectedCard = selected === null ? null : view.player.hand[selected];
  const selectedDef = selectedCard ? byId.get(selectedCard.cardId) : undefined;
  const targetForCard = selected === null ? undefined : view.legal.targets[selected];
  const selectedMinion = selectedIid === null ? null : view.player.board.find(minion => minion.iid === selectedIid) ?? null;
  const selectedMinionDef = selectedMinion ? byId.get(selectedMinion.cardId) : undefined;
  const selectedMinionRefund = selectedMinionDef && selectedMinion ? Math.floor(cardCost(selectedMinionDef, selectedMinion.level) / 2) : 0;
  useEffect(() => { if (attackMotion.attackerIid < 0) return; const timer = window.setTimeout(() => setAttackMotion({ attackerIid: -1 }), 1050); return () => window.clearTimeout(timer); }, [attackMotion]);
  useEffect(() => { if (!flash) return; const timer = window.setTimeout(() => setFlash(null), 1400); return () => window.clearTimeout(timer); }, [flash]);
  async function send(action: Action) {
    if ((action.type !== 'concede' && !myTurn) || busy) return;
    setBusy(true); setError(null);
    try {
      if (action.type === 'attack') setAttackMotion({ attackerIid: action.attackerIid, targetIid: action.targetId.startsWith('m:') ? Number(action.targetId.slice(2)) : undefined });
      const result = await cardsApi.pvpAction(view.id, { operationId: crypto.randomUUID(), expectedRevision: view.revision, matchId: view.id }, action);
      const events = result.events ?? [];
      const attack = [...events].reverse().find(event => event.t === 'attack');
      if (attack?.iids?.[0] !== undefined) setAttackMotion({ attackerIid: attack.iids[0], targetIid: attack.iids[1] });
      const damage = [...events].reverse().find(event => (event.t === 'damage' || event.t === 'heal' || event.t === 'fatigue') && (event.iids?.length || event.hero));
      if (damage) setFlash({ iids: damage.iids ?? [], hero: damage.hero, amount: damage.amount, kind: damage.t });
      setView(result); setSelected(null); setSummonSlot(null); setSelectedIid(null);
    }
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
  return <Page title="Ember Duel PvP" subtitle={`${view.opponent.displayName} · ${myTurn ? 'Lượt của bạn' : view.status === 'active' ? 'Đối thủ đang đi' : 'Trận đã kết thúc'}`} back="/friends/cards" bell={false} className="cards-page cards-page--battle">
    <section className="battle battle--one-screen pvp-battle" aria-busy={busy}>
      <header className="battle__top"><Link to="/friends/cards" className="battle__leave">← <span>Rời</span></Link><div className="battle__turn"><strong>{view.status === 'active' ? (myTurn ? 'Lượt của bạn' : 'Đối thủ đang đi') : 'Trận đã kết thúc'}</strong><span>{view.player.hp} máu · {view.ai.hp} máu · revision {view.revision}</span></div><span className="chip chip--brand">PvP</span></header>
      <PvpHero name={view.opponent.displayName} hp={view.ai.hp} maxHp={view.ai.maxHp} flash={flash?.hero === 'ai' ? flash : null} />
      <PvpLaneBoard minions={view.ai.board} formation={view.ai.formation} byId={byId} flash={flash} attackMotion={attackMotion} targetable={id => Boolean((selected !== null && targetForCard?.includes(id)) || (selectedIid !== null && view.legal.attackers[selectedIid]?.includes(id)))} onTarget={target} />
      <p className="battle__lane-phase"><strong>Main Phase</strong> - {myTurn ? 'Luot cua ban' : 'Cho doi thu'}</p>
      <BattleLegend />
      {flash?.amount ? <CombatFeedback flash={flash} /> : null}
      {error && <p className="battle__error" role="alert">{error}</p>}
      <PvpLaneBoard minions={view.player.board} formation={view.player.formation} byId={byId} own selectedIid={selectedIid} flash={flash} attackMotion={attackMotion} onOwnMinion={tapOwnMinion} targetable={id => Boolean(selected !== null && targetForCard?.includes(id))} onTarget={target} />
      <PvpHero name="Bạn" hp={view.player.hp} maxHp={view.player.maxHp} flash={flash?.hero === 'player' ? flash : null} />
      <div className="battle__dock">
      <div className="battle__hand pvp-battle__hand">{view.player.hand.map((card, index) => { const def = byId.get(card.cardId); return def ? <button key={`${card.iid}-${index}`} type="button" className={`battle__card${view.legal.playable.includes(index) ? ' is-highlight' : ''}`} onClick={() => play(index)}><CardFace def={def} level={card.level} size="sm" /><span className="text-sm">{def.name}</span></button> : null; })}</div>
      {selected !== null && selectedDef && <div className="battle__selected"><strong>{selectedDef.name}</strong>{selectedDef.type === 'minion' && !(targetForCard ?? []).length ? <><span>Chọn hàng, hệ thống tự xếp từ trái qua phải</span><div className="battle__slot-buttons">{(['frontline', 'backline'] as const).map(lane => { const slotId = view.player.formation.slots.find(slot => slot.lane === lane && view.legal.slots.includes(slot.id))?.id; return slotId ? <button key={lane} type="button" className={`chip${summonSlot === slotId ? ' chip--brand' : ''}`} aria-pressed={summonSlot === slotId} onClick={() => chooseSlot(slotId)}>{lane === 'frontline' ? 'Hàng thủ' : 'Hàng công'}</button> : null; })}</div></> : <><span>Chọn mục tiêu trên sân</span><div className="pvp-battle__targets">{(targetForCard ?? []).map(id => <button key={id} type="button" className="btn btn-sm btn-secondary" onClick={() => target(id)}>{id.startsWith('m:') ? (view.player.board.find(minion => `m:${minion.iid}` === id) ?? view.ai.board.find(minion => `m:${minion.iid}` === id) ? 'Sinh vật' : id) : id === 'h:ai' ? 'Tướng đối thủ' : 'Tướng của bạn'}</button>)}<button type="button" className="btn btn-sm btn-ghost" onClick={() => { setSelected(null); setSummonSlot(null); }}>Hủy</button></div></>}{selectedDef.type === 'minion' && view.legal.slots.length === 0 && <span className="chip chip--warning">Không còn ô trống</span>}</div>}
      {selectedMinion && <div className="battle__selected"><strong>{selectedMinionDef?.name}</strong><span>{selectedMinion.attack}/{selectedMinion.health} - {selectedMinion.position === 'attack' ? 'Cong' : 'Thu'}</span><button type="button" className="btn btn-outline battle__sell" disabled={busy || !myTurn || !view.legal.sellable.includes(selectedMinion.iid)} onClick={() => void send({ type: 'sell', iid: selectedMinion.iid })}>Ban - +{selectedMinionRefund} mana</button></div>}
      <div className="pvp-battle__actions"><button type="button" className="btn btn-primary btn-lg" disabled={!myTurn || busy} onClick={() => void send({ type: 'endTurn' })}>Ket thuc luot</button>{view.status === 'active' && <button type="button" className="btn btn-danger" disabled={busy} onClick={() => void send({ type: 'concede' })}>Bo cuoc</button>}</div>
      </div>
    </section>
  </Page>;
}

function PvpHero({ name, hp, maxHp, flash }: { name: string; hp: number; maxHp: number; flash: { amount?: number; kind: string } | null }) { return <div className={`duel-hero pvp-battle__hero${flash ? ` is-flash is-flash--${flash.kind}` : ''}`}><strong>{name}</strong><span>{hp}/{maxHp} HP</span>{flash?.amount ? <span className="duel-hero__float" aria-hidden="true">{flash.kind === 'heal' ? `+${flash.amount}` : `−${flash.amount}`}</span> : null}</div>; }

function BattleLegend() {
  return <div className="battle__legend" aria-label="Chú thích màu chỉ số và thế đứng">
    <span><i className="battle__legend-swatch battle__legend-swatch--attack" />Công</span>
    <span><i className="battle__legend-swatch battle__legend-swatch--health" />Máu</span>
    <span><i className="battle__legend-swatch battle__legend-swatch--defense" />Thế thủ</span>
  </div>;
}

function CombatFeedback({ flash }: { flash: { amount?: number; kind: string } }) {
  const healing = flash.kind === 'heal';
  return <div className={`battle__impact battle__impact--${healing ? 'heal' : 'damage'}`} role="status" aria-live="assertive"><strong>{healing ? `+${flash.amount}` : `−${flash.amount}`}</strong><span>{healing ? 'Hồi máu' : 'Sát thương'}</span></div>;
}

function PvpLaneBoard({ minions, formation, byId, own = false, selectedIid, flash, attackMotion, onOwnMinion, targetable, onTarget }: { minions: Minion[]; formation: FormationSnapshot; byId: Map<string, CardDef>; own?: boolean; selectedIid?: number | null; flash: { iids: number[]; amount?: number; kind: string } | null; attackMotion: { attackerIid: number; targetIid?: number }; onOwnMinion?: (minion: Minion) => void; targetable?: (id: string) => boolean; onTarget?: (id: string) => void }) {
  const lanes = useMemo(() => (['frontline', 'backline'] as const).map(lane => ({ lane, slots: formation.slots.filter(slot => slot.lane === lane) })), [formation]);
  const ordered = own ? lanes : [...lanes].reverse();
  return <div className={`battle-lane-wrap battle-lane-wrap--${own ? 'player' : 'ai'}`}>{ordered.map(({ lane, slots }) => <div key={lane}><span className="battle-lane__label">{lane === 'frontline' ? 'Hàng thủ' : 'Hàng công'}</span><div className={`battle-lane battle-lane--${lane} battle-lane--slots-${slots.length}`}>{slots.map(slot => { const minion = minions.find(item => item.slotId === slot.id); const def = minion ? byId.get(minion.cardId) : undefined; const hit = minion && flash?.iids.includes(minion.iid) ? flash : null; const highlighted = minion ? Boolean(targetable?.(`m:${minion.iid}`)) : false; const motion = minion && attackMotion.attackerIid === minion.iid ? ' is-attacking' : minion && attackMotion.targetIid === minion.iid ? ' is-colliding' : ''; return minion && def ? <button key={slot.id} type="button" className={`minion minion--${minion.position}${selectedIid === minion.iid ? ' is-selected' : ''}${highlighted ? ' is-targetable' : ''}${hit ? ` is-flash is-flash--${hit.kind}` : ''}${motion}`} onClick={() => own ? onOwnMinion?.(minion) : onTarget?.(`m:${minion.iid}`)}><span className="minion__inner"><CardArt def={def} size="xs" className="minion__art" /><span className="minion__name">{def.name}</span><span className={`minion__pos minion__pos--${minion.position}`}>{minion.position === 'attack' ? 'Công' : 'Thủ'}</span><span className="minion__stats"><b className="minion__atk">{minion.attack}</b><b className="minion__hp">{minion.health}</b></span>{hit?.amount ? <span className={`minion__float minion__float--${hit.kind}`} aria-hidden="true">{hit.kind === 'heal' ? `+${hit.amount}` : `−${hit.amount}`}</span> : null}</span></button> : <span key={slot.id} className="formation-slot">Ô trống</span>; })}</div></div>)}</div>;
}
