import {apply} from '../index.js';
import {SOURCE} from '../lib/settings.js';

export const text=t=>({type:'text',text:t});
export const user=t=>({source:{kind:'user'},role:'user',content:[text(t)]});
export const read=(path='demo.js')=>({name:'read',args:{file_path:path}});
export const edit=(path='demo.js')=>({name:'edit',args:{file_path:path,old_string:'1',new_string:'2'}});
export const write=(path,op='create')=>({name:'write',args:{file_path:path,content:'demo'},meta:{operation:op,path}});
export const bash=(command='node --test',extra={})=>({name:'bash',args:{command},...extra});
export const todo=(...statuses)=>({name:'todo_write',statuses});
export const tags=m=>m?.content?.[0]?.text.match(/^\[Workstyle:([a-zA-Z,]+)\]/)?.[1].split(',')??[];
export const nativeTools=['todo_write','ask_user_question','bash','read','edit','apply_patch','write'];
export function newHost(config={},tools=nativeTools) {
  const host={warnings:[],section:null,fn:null};
  apply({systemPrompt:{section(s){host.section=s;}},tools:{get:n=>tools.includes(n)?{name:n}:undefined},
    logger:{warn:t=>host.warnings.push(t)},on:(name,fn)=>{
      if(name==='agent/pre-step')host.fn=fn;
      if(name==='tools/pre-execute')host.gate=fn;
    }},config);
  return host;
}
export function run(config={},opts={}) {
  let host=newHost(config,opts.tools);
  const events=[],notes=[],ranges=[];
  const session={get seq(){return events.length;},inheritedEventCount:0,header:{cwd:'/work',...opts.header},
    async readEvents(lo,hi){ranges.push([lo,hi]);return events.slice(lo,hi);}};
  const agent={session},modelSelection={model:opts.model??'deepseek-v4.1-flash',provider:'ocg'};
  let turn=0,step=0,now=Date.now()-500;
  const push=(type,data={})=>events.push({type,data,time:++now,seq:events.length});
  const begin=()=>push('turn/start',{turn:++turn});
  const finish=(kind='completed')=>push('turn/end',{turn,reason:{kind}});
  begin();
  const payload=()=>({agent,turn,step:step+1,modelSelection,signal:new AbortController().signal});
  async function propose(messages=[],options={}) {
    const d={kind:'enter',messages,startsRequestSeries:true};
    return host.fn?host.fn({...payload(),...options},async()=>d):d;
  }
  async function enter(input='',extras=[]) {
    const d=await propose([...(input?[user(input)]:[]),...extras]);
    push('step/start',{turn,step:++step});
    let notice;
    for(const m of d.messages) {
      push('user/message',m);
      if(m.source?.kind===SOURCE) {notice=m;notes.push({turn,step,tags:tags(m),length:m.content[0].text.length});}
    }
    return notice;
  }
  function work(actions=[],words='',hidden=false) {
    const ops=actions.map(a=>typeof a==='string'?{name:a}:a);
    const calls=ops.map(({name,args},i)=>({type:'tool-call',id:`${step}-${i}`,name,arguments:JSON.stringify(args??{})}));
    const content=[...(hidden?[{type:'reasoning',text:'模拟非公开块'}]:[]),...(words?[text(words)]:[]),...calls];
    push('assistant/message',{step,turn,message:{content}});
    for(const [i,c] of calls.entries()) {
      const a=ops[i];
      push('tool/call',{step,turn,callId:c.id,name:c.name,arguments:c.arguments});
      if(a.statuses) push('todo/write',{todos:a.statuses.map((status,j)=>({status,content:`样例${j}`}))});
      if(!a.noResult) push('tool/result',{step,turn,meta:a.meta,message:{toolCallId:c.id,isError:!!a.error,source:{kind:'tool',callId:c.id},content:[text(a.output??'ok')]}});
    }
    push('step/end',{step,turn});
  }
  return {session,events,notes,ranges,begin,finish,enter,propose,work,push,payload,modelSelection,
    get host(){return host;},reload(){host=newHost(config,opts.tools);}};
}
