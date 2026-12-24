// Optional DSH integration: real, detached Cordis services; a fake tool lookup.
// No provider, workspace, tool executor, live profile, network or model is opened.
import {createRequire} from 'node:module';
import {resolve} from 'node:path';
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import * as plugin from '../index.js';
import {MODULES,principles,settings} from '../lib/settings.js';
import {tags} from './support.mjs';

const root=process.env.DSH_INSTALL_DIR;
assert.ok(root,'Set DSH_INSTALL_DIR to your offline DSH installation.');
const req=createRequire(resolve(root,'package.json'));
const {Context}=req('@deepseek-ai/cordis');
const {SystemPrompt,renderPrompt}=req('@deepseek-ai/dsh-system-prompt');
const {SessionProjectionRegistry}=req('@deepseek-ai/dsh-session-projection');
const {SessionDataService,ArraySessionData}=req('@deepseek-ai/dsh-session-data');
const {Session}=req('@deepseek-ai/dsh-session-store');
const core=req('@deepseek-ai/dsh-session'), llm=req('@deepseek-ai/dsh-llm');
const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
const pkg=JSON.parse(read('package.json'));
const row=req('yaml').parse(read(pkg.dsh.bundle.patch))[0].insert[0];
assert.equal(row.name,pkg.name);assert.equal(row.id,plugin.name);
assert.deepEqual(Object.keys(row.config.modules),MODULES);
assert.equal((await import(pkg.name)).apply,plugin.apply);
for(const lang of ['zh','en']) {
  const meta=JSON.parse(readFileSync(new URL(import.meta.resolve(pkg.name+'/locale/'+lang+'.json')),'utf8')).meta;
  assert.ok(meta.title && meta.description);
}
const svg=readFileSync(new URL(import.meta.resolve(pkg.name+'/icon')),'utf8');
assert.ok(Buffer.byteLength(svg)<256*1024);
const parser=new (req('saxes').SaxesParser)({xmlns:true});let svgRoot;
parser.on('opentag',v=>{svgRoot??=v;assert.ok(['svg','path'].includes(v.name));});parser.write(svg).close();
assert.equal(svgRoot.uri,'http://www.w3.org/2000/svg');assert.equal(svgRoot.attributes.viewBox.value,'0 0 36 36');
const hostVersion=JSON.parse(readFileSync(resolve(root,'package.json'),'utf8')).version;
assert.ok(req('semver').satisfies(hostVersion,pkg.engines.dsh));
console.log('Manifest, module exports, YAML, languages and XML valid. DSH',hostVersion);
const ctx=new Context();
ctx.provide('tools',{get:n=>['todo_write','ask_user_question'].includes(n)?{name:n}:undefined});
const fibers=[];
const modelSelection={provider:'offline',model:'deepseek-v4.1-flash'};
const append={surfaceOp:'append'};
const notes=[];let step=0,turn=1;
try {
  for(const p of [SessionDataService,SessionProjectionRegistry,SystemPrompt]) fibers.push(await ctx.plugin(p,{}));
  fibers.push(await ctx.plugin(plugin,{...row.config,confirmActions:true}));
  const h=core.buildSessionHeader('offline-workstyle-v1');
  const session=Session.fromData(new ArraySessionData(core.checkSessionLog(h.id,h,[],undefined,'snapshot'),ctx.sessionData),{mode:'create'});
  const agent={session},signal=new AbortController().signal;
  const approval=()=>ctx.waterfall('tools/pre-execute',{agent,signal,toolStep:{},name:'model_health_check',arguments:{}},async()=>({kind:'allow'}));
  const base=principles(settings(row.config));
  const assembly=async(model=modelSelection.model)=>ctx.systemPrompt.assemble({session,agent,signal,modelSelection:{...modelSelection,model}});
  assert.ok(!renderPrompt(await assembly('other-route')).includes(base));
  assert.ok(renderPrompt(await assembly()).includes(base));
  const user=text=>llm.createUserMessage({source:{kind:'user'},content:[{type:'text',text}]});
  async function play(input='',actions=[],words='',todo=[]) {
    const proposed={agent,signal,turn,step:++step,modelSelection};
    const a=await assembly();
    const original={kind:'enter',messages:input?[user(input)]:[],startsRequestSeries:true};
    const decision=await ctx.waterfall('agent/pre-step',proposed,async()=>original);
    assert.equal(decision.startsRequestSeries,true);
    if(input)assert.equal(decision.messages.at(-1),original.messages[0]);
    session.append('step/start',{turn,step});
    for(const {message,intent} of a.systemUpdates(false))session.append('system/message',{turn,step,message},intent);
    for(const m of decision.messages){
      session.append('user/message',m,append);
      if(m.source.kind===plugin.name) {assert.equal(m.source.form,'notice');notes.push([step,tags(m)]);}
    }
    const calls=actions.map((name,i)=>({type:'tool-call',id:`${step}-${i}`,name,
      arguments:JSON.stringify(name==='bash'?{command:'node --test'}:{file_path:'example.js'})}));
    const content=words?[{type:'text',text:words},...calls]:calls;
    const message=llm.createAssistantMessage({source:modelSelection,content});
    session.append('assistant/message',{turn,step,message,stream:[]},append);
    for(const c of calls) {
      session.append('tool/call',{turn,step,callId:c.id,name:c.name,arguments:c.arguments});
      if(c.name==='todo_write')session.append('todo/write',{todos:todo.map((status,i)=>({status,content:`任务${i}`}))});
      const result=llm.createToolResultMessage({callId:c.id,isError:false,content:[{type:'text',text:'fixture'}]});
      session.append('tool/result',{turn,step,message:result},append);
    }
    session.append('step/end',{turn,step});
  }
  session.append('turn/start',{turn});
  await play('请先复现再修复脚本并验证',['todo_write'],'先检查脚本。',['in_progress','pending']);
  assert.equal((await approval()).kind,'ask');
  await play('',['read']);await play('',['read']);await play('',['edit'],'找到原因，正在修正。');
  await play('',['read','bash']);await play('',['todo_write'],'',['completed','completed']);await play('',[],'已核对。');
  session.append('turn/end',{turn,reason:{kind:'completed'}});
  session.append('turn/start',{turn:++turn});await play('你好',[],'你好。');
  session.append('turn/end',{turn,reason:{kind:'completed'}});
  const events=await session.readEvents(0,session.seq);
  core.checkSessionLog(h.id,h,events,undefined,'snapshot');
  const sys=events.filter(e=>e.type==='system/message' && e.data.message.content.some(b=>b.text?.includes(base)));
  assert.equal(sys.length,1);assert.equal(events.filter(e=>e.type==='todo/write').length,2);
  assert.deepEqual(notes.find(([i])=>i===1)?.[1],['intro','start']);
  assert.deepEqual(notes.find(([i])=>i===2)?.[1],['focus','code']);
  assert.ok(notes.some(([i,v])=>i===4&&v.includes('report')));
  assert.ok(notes.some(([i,v])=>i===5&&v.includes('verify')));
  assert.ok(notes.every(([i])=>i<8));
  await fibers.pop().dispose();
  assert.equal((await approval()).kind,'allow');
  assert.ok(!renderPrompt(await assembly()).includes(base));
  const prev={kind:'enter',messages:[user('#协作 先检查再修复')]};
  assert.equal(await ctx.waterfall('agent/pre-step',{agent,modelSelection,turn,step,signal},async()=>prev),prev);
  console.log('DSH memory log:',events.length,'events;',sys.length,'base prompt admission;',JSON.stringify(notes));
  console.log('Detached plugin disposal: listener and prompt inactive.');
} finally {
  for(const f of fibers.reverse())await f.dispose();
}
