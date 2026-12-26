import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Page } from '../../components/StatusViews';
import { Dialog, ChipRail } from './DerbyParts';
import { cardsApi } from './api';
import type { BaccaratSpot, BaccaratStakes } from './baccaratTypes';
import './cards.css';
import './baccarat.css';
const key = ['friends','cards','baccarat'] as const;
const names: Record<BaccaratSpot,string> = { player:'Player', banker:'Banker', tie:'Tie', playerPair:'Đôi Player', bankerPair:'Đôi Banker' };
const rank = (card:number) => ['A','2','3','4','5','6','7','8','9','10','J','Q','K'][Math.floor(card/4)] ?? '?';
const total = (cards:number[]|null) => cards ? cards.reduce((sum, card) => sum + Math.min(Math.floor(card/4)+1,10), 0) % 10 : null;
const money = (n:number) => n.toLocaleString('vi-VN');
export function BaccaratPage() {
  const qc = useQueryClient(); const query = useQuery({queryKey:key,queryFn:({signal})=>cardsApi.baccaratState(signal),refetchInterval:2000,staleTime:0});
  const data=query.data; const round=data?.round; const [chip,setChip]=useState(100); const [now,setNow]=useState(Date.now()); const [help,setHelp]=useState(false); const [busy,setBusy]=useState(false); const [error,setError]=useState<string|null>(null);
  useEffect(()=>{const t=window.setInterval(()=>setNow(Date.now()),100);return()=>window.clearInterval(t)},[]);
  const betting=round?.phase==='betting' && Date.parse(round.lockAt)>now; const seconds=round?Math.max(0,Math.ceil((Date.parse(round.lockAt)-now)/1000)):0;
  const placed=(data?.bets??[]).reduce<BaccaratStakes>((out,bet)=>{for(const [s,v] of Object.entries(bet.stakes))out[s as BaccaratSpot]=(out[s as BaccaratSpot]??0)+(v??0);return out},{}); const staked=Object.values(placed).reduce((a,b)=>a+(b??0),0);
  async function place(spot:BaccaratSpot){if(!data||!round||!betting||busy)return;if(chip>data.balance){setError('Số dư Ember không đủ.');return;}setBusy(true);setError(null);try{await cardsApi.baccaratBet({operationId:crypto.randomUUID(),expectedRevision:data.revision},round.id,{[spot]:chip});await qc.invalidateQueries({queryKey:key});}catch(e){setError(e instanceof Error?e.message:'Không thể đặt cược.');}finally{setBusy(false)}}
  const phase=round?.phase==='betting'?`Còn ${seconds}s để đặt cược`:round?.phase==='result'?`Kết quả: ${round.winner??''}`:'Đang chia bài…';
  const cards=(values:number[]|null)=>values?.map((c,i)=><span className="bc-card" key={i}>{rank(c)}</span>)??<span className="bc-back"/>;
  return <Page title="Baccarat Lightning Ember" back="/friends/cards/casino" bell={false} width="wide" className="baccarat-page"><div className="bc-shell"><section className="bc-table"><header className="bc-header"><strong>{phase}</strong><span>Số dư {money(data?.balance??0)} Ember <button type="button" className="bc-help" onClick={()=>setHelp(true)}>Luật</button></span></header><div className="bc-felt"><div className="bc-hand"><h2>Player <b>{total(round?.player??null)??'—'}</b></h2><div className="bc-cards">{cards(round?.player??null)}</div></div><div className="bc-lightning">⚡<small>LIGHTNING</small>{round?.lightning?.map((x,i)=><em key={i}>{rank(x.card)} ×{x.multiplier}</em>)}</div><div className="bc-hand"><h2>Banker <b>{total(round?.banker??null)??'—'}</b></h2><div className="bc-cards">{cards(round?.banker??null)}</div></div></div><div className="bc-bets">{(['player','banker','tie','playerPair','bankerPair'] as BaccaratSpot[]).map(s=><button type="button" key={s} disabled={!betting||busy} className={`bc-spot bc-spot--${s}`} onClick={()=>void place(s)}><strong>{names[s]}</strong><small>{s==='banker'?'0.95:1':s==='tie'?'8:1':s.endsWith('Pair')?'11:1':'1:1'}</small><span>{money(placed[s]??0)}</span></button>)}</div><div className="bc-controls"><ChipRail chips={data?.config.chips??[10,50,100,500,1000]} value={chip} onChange={setChip} disabledAbove={data?.balance??0}/><span>Đã đặt {money(staked)} Ember</span></div>{error&&<p className="bc-error" role="alert">{error}</p>}</section><aside className="bc-side"><h2>Luật nhanh</h2><p>Player và Banker nhận bài theo luật Baccarat. Lightning chọn các lá ngẫu nhiên và nhân thưởng cho cửa thắng có lá đó.</p><h3>Seed vòng</h3><code>{round?.fairness.seedCommit?.slice(-16)??'—'}</code></aside></div><Dialog open={help} title="Cách chơi Baccarat Lightning" onClose={()=>setHelp(false)}><p>Đặt cược trong thời gian đếm ngược. Banker thắng trả 0,95:1, Tie trả 8:1 và Đôi trả 11:1.</p></Dialog></Page>;
}
