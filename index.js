import {randomUUID} from 'node:crypto';
import {SOURCE,eligible,settings,principles} from './lib/settings.js';
import {readState} from './lib/state.js';
import {recommend} from './lib/policy.js';

export const name=SOURCE;
export const inject=['systemPrompt','tools'];

function message(hint) {
  const source=Object.freeze({kind:SOURCE,form:'notice',summary:hint.summary});
  const content=Object.freeze([Object.freeze({type:'text',text:hint.text})]);
  return Object.freeze({id:randomUUID(),role:'user',source,content});
}

export function apply(ctx,config={}) {
  const cfg=settings(config), base=principles(cfg), cache=new WeakMap();
  let warned=false;
  if(!base) return;
  ctx.systemPrompt.section({name:'workstyle-v1.defaults',order:550,interpolate:false,
    text:env=>eligible(cfg,env)?base:''});
  if(!cfg.maxNotices || !cfg.turnChars) return;
  ctx.on('agent/pre-step',async (event,next)=>{
    const decision=await next();
    if (decision.kind!=='enter' || !eligible(cfg,event)) return decision;
    const {agent,turn,signal}=event;
    try {
      if (decision.messages.some(m=>m.source?.kind===SOURCE)) return decision;
      const s=await readState(cache,agent.session,turn,signal);
      if (!s || signal?.aborted) return decision;
      const hint=recommend(s,decision.messages,cfg,t=>!!ctx.tools.get(t,agent),Date.now());
      if (!hint) return decision;
      // Preserve the original user text last, all unknown fields and request-series markers.
      return {...decision,messages:[message(hint),...decision.messages]};
    } catch {
      if(!warned) {warned=true;ctx.logger?.warn?.('Workstyle: skipped an unavailable advisory.');}
      return decision;
    }
  },{prepend:true});
}
