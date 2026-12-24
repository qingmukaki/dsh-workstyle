import {SOURCE} from './settings.js';
import {humanText,interpret} from './intent.js';
import {callInfo,finishCall,workspace,digest} from './evidence.js';

// One state per session, rebuilt from durable events. No text, todo descriptions, or paths retained.
export function start(turn,now,prior=null) {
  return {turn,prior,began:now,clock:now,human:false,active:false,muted:false,exact:false,
    scope:'unknown',minimal:false,skipPlan:false,updates:'default',ask:'auto',handover:false,
    domains:new Set(),limits:new Set(),time:null,delta:null,changes:0,changed:false,choice:false,conflict:false,
    continuing:false,recovered:false,compacted:false,advanced:false,answered:false,
    steps:0,rounds:0,calls:0,silent:0,lastWords:now,hadTools:false,lastSpoke:false,prepared:false,guided:false,
    plan:'none',planMark:null,planRev:0,unresolved:0,done:0,stale:0,stage:false,waiting:false,lastQuestion:-1,
    evidence:workspace(),pending:new Map(),seen:new Map(),notices:0,chars:0,lastNotice:-100,
    interrupted:false,otherTodo:false,foreignProgress:false,otherCoach:false};
}
function inherit(s,p) {
  s.continuing=true;
  if (!p?.human) return;
  s.recovered=true;
  for(const k of ['time','delta','scope','minimal','skipPlan','updates','handover','ask','active']) s[k]=p[k];
  s.domains=new Set(p.domains);
  s.limits=new Set(p.limits);
  s.evidence=structuredClone(p.evidence);
  s.evidence.stepErrors=0;
  // Counters below refer to work steps of one turn, not the inherited evidence.
  Object.assign(s.evidence,{recent:[],deviceRun:0,deviceErrors:[],lastWrite:-1,deviceRound:-1,
    visualRound:-1,installRound:-1,paidRound:-1,settingRound:-1,checkErrorStep:-1,uncertainStep:-1,warningRound:-1});
  if (p.pending.size || p.interrupted) s.evidence.uncertain=true;
  s.unresolved=p.unresolved;
  s.plan=p.plan==='open'?'resume':'none'; // native todo list is per turn
}
export function receive(s,m) {
  const text=humanText(m);
  if (!text) return;
  const p=interpret(text);
  if (!s.human && (p.resume||p.change||p.explicitAct)) inherit(s,s.prior);
  const changed=s.human || p.change;
  s.prior=null;
  if (changed) {s.changed=true;s.changes++;}
  s.human=true;
  if (p.force) s.muted=false;
  if (p.mute) s.muted=true;
  if (p.exact) s.exact=true;
  if (p.update) s.updates='often';
  if (p.noUpdates) s.updates='off';
  if (p.noAsk) s.ask='off';
  if (p.needsAsk) s.ask='required';
  if (p.skipPlan) s.skipPlan=true;
  if (p.handover) s.handover=true;
  if (p.minimal) s.minimal=true;
  if (p.explicitAct) {s.scope='work';s.active=true;}
  if (p.scope!=='unknown' && (p.scope!=='work' || !['review','proposal','mixed'].includes(s.scope))) s.scope=p.scope;
  if (p.resetTime) s.time=p.time;
  if (p.resetDelta) s.delta=p.delta;
  s.choice=p.needsAsk;
  s.conflict=p.conflict;
  s.active ||= p.complex || p.needsAsk || p.handover || p.force || p.resume || (p.change && s.recovered);
  for(const d of p.labels) s.domains.add(d);
  for(const limit of p.changedLimits) s.limits.delete(limit);
  for(const limit of p.limits) s.limits.add(limit);
}
export function preview(s,messages) {
  // A proposed step may be rejected upstream: never mutate the committed cursor.
  const v={...s,domains:new Set(s.domains),limits:new Set(s.limits)};
  for(const m of messages) {
    if (m.source?.kind==='user') receive(v,m);
    else other(v,m.source?.kind);
  }
  return v;
}
function other(s,kind='') {
  if(['todo-reminder','todo-nag','timeline-reminder'].includes(kind)) s.otherTodo=true;
  if(['progress-nudge','progress-reporter'].includes(kind)) s.foreignProgress=true;
  if(kind==='workstyle-coach') s.otherCoach=true;
}
function remember(s,m) {
  const text=m.content?.[0]?.text??'';
  const tags=/^\[Workstyle:([a-zA-Z,]+)\]/.exec(text)?.[1].split(',')??[];
  if(tags.includes('report')) s.stage=false;
  if(s.steps===2 && s.notices===1 && tags.length && tags.every(tag=>['opening','focus','visual','plugin','code','data','document','file','choice','baseline'].includes(tag))) s.guided=true;
  for(const tag of tags) {
    const old=s.seen.get(tag);
    s.seen.set(tag,{round:s.rounds,step:s.steps,rev:s.evidence.revision,at:s.clock,
      planRev:s.planRev,count:old?.planRev===s.planRev?old.count+1:1});
  }
  s.lastNotice=s.rounds;s.notices++;s.chars+=text.length;
}
function assistant(s,d,now) {
  s.changed=false;s.choice=false;s.advanced=false;s.compacted=false;s.otherTodo=false;
  s.foreignProgress=false;s.otherCoach=false;s.conflict=false;
  const blocks=d.message?.content??[];
  const calls=blocks.filter(b=>b.type==='tool-call');
  const words=blocks.filter(b=>b.type==='text' && typeof b.text==='string').map(b=>b.text.slice(0,1800)).join('')
    .replace(/<think(?:ing)?>[\s\S]*?(?:<\/think(?:ing)?>|$)/gi,'').trim()
    .replace(/^(?:你好|好的?|收到|明白了?|继续|我在处理|正在处理(?:中)?|请稍候|稍等|ok(?:ay)?|working on it|please wait)[。.!！…\s]*$/i,'');
  // Calls in one message are not evidence that a check ran after a sibling edit.
  s.evidence.parallelCheck=calls.length>1 && calls.some(c=>['write','apply_patch','edit','phone_fs'].includes(c.name));
  s.hadTools=!!calls.length && !d.interrupted;
  s.interrupted=!!d.interrupted;
  s.lastSpoke=!!words;
  s.waiting=calls.some(b=>b.name==='ask_user_question');
  if (s.waiting) s.lastQuestion=s.rounds;
  if (words || s.waiting) {
    s.silent=0;s.stage=false;
    // Text may end minutes before a large tool call is committed. Use the last
    // actual text chunk when its timing is valid, not the later tool timestamp.
    const run=Array.isArray(d.stream)?d.stream.findLast(c=>c.type==='text-chunks'):null;
    let last=run?.time0;
    if(!s.waiting && Number.isSafeInteger(last) && Array.isArray(run.dt) && run.dt.every(n=>Number.isSafeInteger(n)&&n>=0)) {
      for(const gap of run.dt) last+=gap;
      s.lastWords=last>=s.lastWords && last<=now?last:now;
    } else s.lastWords=now;
  }
  if (words && !s.waiting) s.conflict=/两种方案|无法判断|不确定|矛盾|冲突|不一致|歧义|需要.{0,3}确认|conflicting|unclear which/i.test(words);
}

// Mutation is internal to the per-session cursor. Each result must pair with an actual call.
export function ingest(s,e,cwd) {
  const d=e.data??{}, now=e.time??s.clock;
  s.clock=now;
  const w=s.evidence;
  switch(e.type) {
    case 'turn/end': s.interrupted=d.reason?.kind!=='completed'; break;
    case 'step/start': s.steps++;s.advanced=false;s.answered=false;w.stepErrors=0;w.parallelCheck=false;break;
    case 'user/message':
      if (d.source?.kind===SOURCE) remember(s,d);
      else if (d.source?.kind==='user') receive(s,d);
      else other(s,d.source?.kind);
      break;
    case 'assistant/message':assistant(s,d,now);break;
    case 'tool/call': {
      if (!d.callId || s.pending.has(d.callId)) break;
      const c=callInfo(d,cwd);
      if (s.pending.size<128) s.pending.set(d.callId,c); else w.overflow=true;
      if (c.work) {
        s.calls++;
        if (!s.advanced) {
          s.rounds++;s.stale++;s.advanced=true;
          if (!s.lastSpoke && !s.waiting) s.silent++;
        }
      }
      break;
    }
    case 'tool/result': {
      const id=d.message?.toolCallId??d.message?.source?.callId;
      const c=s.pending.get(id);
      if (!c) break;
      s.pending.delete(id);
      if (c.name==='ask_user_question') {
        s.answered=true;s.lastWords=now;s.silent=0;
        // Answer or skip: never infer consent from a successful tool result.
        s.ask='auto';
      }
      const errors=w.stepErrors;
      finishCall(s,c,d,cwd);
      if(c.name==='skill' && errors===w.stepErrors) s.prepared=true;
      break;
    }
    case 'todo/write': {
      if (!Array.isArray(d.todos)) break;
      // A duplicate list, even with cosmetically rewritten labels, isn't progress.
      const mark=digest(d.todos.map(t=>t.status).join('|'));
      if(mark===s.planMark) break;
      s.planMark=mark;s.planRev++;
      const done=d.todos.filter(i=>i.status==='completed').length;
      s.unresolved=d.todos.length-done;
      s.plan=!d.todos.length?'cleared':s.unresolved?'open':'done';
      s.stage=done>s.done && s.unresolved>0 && !s.lastSpoke;
      s.done=done;s.stale=0;s.active=true;break;
    }
    case 'step/end':
      if (w.stepErrors) w.failures++;
      else if(s.advanced || s.answered) {w.lastFail=null;w.similar=0;w.duplicates=0;w.failures=0;}
      break;
    case 'compaction/end': s.compacted=true;break;
    case 'system/message': if (d.message?.source?.reset && s.rounds) s.compacted=true;break;
  }
}

// Incremental read; on a cold start replay only the last turn and its predecessor.
// Limit the cold tail to avoid hanging a phone on histories with long streams.
export async function readState(cache,session,turn,signal) {
  const end=session.seq, cut=session.inheritedEventCount??0;
  if (!Number.isSafeInteger(end)||end<=cut||typeof session.readEvents!=='function') return;
  const cached=cache.get(session);
  let cursor=cached?.cursor, state=cached?.state;
  const cold=!state || cursor>end || cursor<cut || turn<state.turn;
  if (cold) {
    state=null;cursor=end;
    let starts=0;
    const chunks=[];
    while (cursor>Math.max(cut,end-1024) && starts<2) {
      if (signal?.aborted) return;
      const from=Math.max(cut,end-1024,cursor-64);
      const part=await session.readEvents(from,cursor);
      chunks.unshift(part);cursor=from;
      starts+=part.filter(e=>e.type==='turn/start').length;
    }
    const events=chunks.flat();
    let i=events.length, left=2;
    while (i && left) {i--;if(events[i].type==='turn/start') left--;}
    for(;i<events.length;i++) state=fold(state,events[i],session.header.cwd);
  } else if (cursor<end) {
    // Drop the cursor on failure so a partially folded batch is never reused.
    const batch=await session.readEvents(cursor,end);
    cache.delete(session);
    for(const e of batch) state=fold(state,e,session.header.cwd);
  }
  if (!state || state.turn!==turn) return;
  cache.set(session,{cursor:end,state});
  return state;
}
function fold(s,e,cwd) {
  if(e.type==='turn/start') {
    if(s) s.prior=null;
    return start(e.data.turn,e.time,s);
  }
  if(s) ingest(s,e,cwd);
  return s;
}
