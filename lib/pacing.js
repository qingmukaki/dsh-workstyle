// Finite per-turn ceilings with gradual release. Time is checked only on an
// already admitted step. A very long first model call can't unlock a whole turn.
const lanes={
  light:    {start:2,every:16,seconds:240,tail:1},
  balanced: {start:3,every:10,seconds:150,tail:1},
  strict:   {start:4,every:8,seconds:105,tail:1},
};
const critical=new Set(['anomaly','change','overreach','confirm','boundary','risk','retry','conflict','failed','compact','scopeEnd','late']);
const final=new Set(['anomaly','change','overreach','confirm']);

export function allowance(s,cfg,list,now) {
  const lane=lanes[cfg.level], cap=cfg.maxNotices;
  const urgent=list.some(r=>critical.has(r.key));
  const closing=list.some(r=>final.has(r.key)) || s.plan==='done' || s.evidence.delivery;
  const elapsed=Math.max(0,now-s.began)/1000;
  const periods=Math.floor(s.rounds/lane.every);
  const byTime=Math.min(Math.floor(elapsed/lane.seconds),Math.floor(s.rounds/6),periods+1);
  // Splitting the old opening over two admissions must not crowd out the
  // first verification. Both pieces still count toward all user hard caps.
  const base=lane.start+Math.max(periods,byTime)+(s.guided?1:0);
  // The last slot and a short line are for changed scope, delivery or a newly
  // contradictory result. Explicit small user limits are still hard ceilings.
  const reserve=cap>=5&&!closing ? lane.tail : 0;
  const available=Math.min(cap-reserve,base+(urgent?2:0)+(closing?1:0));
  if(s.notices>=available) return 0;
  const left=cfg.turnChars-s.chars;
  const headroom=reserve && cfg.turnChars>=650 ? Math.min(200,Math.floor(cfg.turnChars/5)) : 0;
  const budget=Math.min(cfg.maxChars,left-headroom);
  if(closing || s.notices===0) return budget;
  if(s.notices<=2 && s.rounds<=3 && cfg.level!=='light') return Math.min(200,budget);
  // Maintain a small allowance per future slot, not just a reserve for the last one.
  const slots=Math.max(1,cap-reserve-s.notices);
  const fair=Math.floor((left-headroom)/slots);
  const typical=cfg.level==='light'?95:cfg.level==='strict'?145:116;
  return Math.min(budget,Math.max(typical,Math.min(fair,typical+20))+(urgent?50:0));
}

export function repeats(s,tag) {
  const item=s.seen.get(tag);
  return item?.planRev===s.planRev?item.count:0;
}

export function stall(s) {
  const w=s.evidence, r=s.rounds;
  if(w.deviceRound===r && (w.deviceErrors.filter(i=>r-i<=8).length>=2 ||
    (w.deviceRun>=6 && w.writes && s.domains.has('visual')))) return 'device';
  const last=w.recent.at(-1);
  if(last?.round===r && w.recent.filter(v=>v.sig===last.sig && r-v.round<=6).length>=3) return 'repeat';
  return '';
}
