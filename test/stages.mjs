import test from 'node:test';
import assert from 'node:assert/strict';
import {run,write,read,todo,tags,user,newHost} from './support.mjs';
import {settings,eligible} from '../lib/settings.js';
import {interpret} from '../lib/intent.js';
import {ingest,start} from '../lib/state.js';
import {recommend} from '../lib/policy.js';

const task='创建可独立打开的 HTML 动画。不用外部图片，不复用本地文件，不需要运行测试。';
const code='先检查代码再修复报错并验证。';
const body=m=>m?.content[0].text??'';
const has=(m,t)=>assert.ok(tags(m).includes(t),`missing ${t}: ${body(m)}`);
const lacks=(m,...ts)=>assert.ok(ts.every(t=>!tags(m).includes(t)),`unexpected ${ts}: ${body(m)}`);

test('三档同一轻开场，最小单条上限也能容纳三项约束、沟通和粗计划',async()=>{
  for(const level of ['light','balanced','strict']){
    const h=run({level,maxChars:125});const m=await h.enter(task);
    assert.deepEqual(tags(m),['limits','intro','start']);assert.ok(body(m).length<=125);
    assert.match(body(m),/免运行测试.*不复用本地文件.*不用外部图片.*目标和下一步.*todo_write/);
    assert.doesNotMatch(body(m),/验收点|创作：|复测|技术方案|交互/);
  }
});

test('原生清单即使不算工作轮，下一步也细化当前项；冷加载不重复',async()=>{
  const h=run();await h.enter(task);h.work([todo('in_progress','pending')],'将交付独立页面，先画主体。');h.reload();
  const m=await h.enter();has(m,'focus');has(m,'visual');lacks(m,'start','intro','opening','report');
  h.work([todo('in_progress','pending')]);h.reload();assert.equal(await h.enter(),undefined);
  h.work([read()]);lacks(await h.enter(),'focus','visual','opening');
});

test('只有准备信号却没说过有效公开文字，补一次开场；不把空话当进度',async()=>{
  for(const a of [todo('in_progress','pending'),'timeline_tasks','skill']){
    const h=run();await h.enter(code);h.work([a],'收到。',true);const m=await h.enter();has(m,'opening');has(m,'code');
    h.work(['skill']);lacks(await h.enter(),'opening','focus','intro');
  }
  const j=run();await j.enter(code);j.work([{name:'skill',error:true}]);lacks(await j.enter(),'opening','code','focus');
});

test('实际勘查后给技术提示，不重列计划；直接写入后不倒退到设计阶段',async()=>{
  const h=run();lacks(await h.enter(code),'code');h.work([read()]);const n=await h.enter();has(n,'code');has(n,'opening');lacks(n,'start','focus');
  h.work([read()]);lacks(await h.enter(),'code');
  const p=run();await p.enter(task);p.work([write('view.html')]);const m=await p.enter();
  has(m,'scopeEnd');lacks(m,'opening','visual','start','verify');
});

test('仅审阅或仅提方案，不给实施场景建议；调用未返回不当成准备已完成',async()=>{
  for(const q of ['只读检查 HTML 和脚本，不要改。','先给方案，设计一个 HTML 页面，先不要做。']){
    const h=run();const a=await h.enter(q);has(a,'scope');lacks(a,'intro','start','code','visual');
    h.work([read()]);lacks(await h.enter(),'focus','code','visual','opening');
  }
  const p=run();await p.enter(code);p.work([{...read(),noResult:true}]);lacks(await p.enter(),'code','focus','opening');
});

test('一次长静默不应导致随后每个短工作步重复催报',()=>{
  const s=start(1,0);ingest(s,{type:'user/message',time:1,data:user(code)});
  const work=t=>{
    ingest(s,{type:'step/start',time:t});
    ingest(s,{type:'assistant/message',time:t+1,data:{message:{content:[{type:'tool-call',name:'read'}]}}});
    ingest(s,{type:'tool/call',time:t+2,data:{name:'read',callId:'t'+t,arguments:'{}'}});
  };
  work(100);const cfg=settings();const first=recommend(s,[],cfg,()=>true,46000);assert.ok(first.tags.includes('report'));
  ingest(s,{type:'user/message',time:46000,data:{source:{kind:'workstyle-v1'},content:[{type:'text',text:first.text}]}});
  work(47000);assert.ok(!recommend(s,[],cfg,()=>true,48000)?.tags.includes('report'));
  assert.ok(recommend(s,[],cfg,()=>true,92000)?.tags.includes('report'));
});

test('工作阶段不提前收尾，多项未完也不借免测催交付',async()=>{
  const h=run();await h.enter(task);h.work([todo('in_progress','pending','pending')],'将创建独立页面。');await h.enter();
  h.work([write('x.html')]);const m=await h.enter();has(m,'scopeEnd');has(m,'reconcile');lacks(m,'finish','verify');
  h.work([todo('completed','completed','in_progress')]);await h.enter();h.work(['present']);
  const end=await h.enter();assert.ok(h.notes.some(x=>x.tags.includes('finish')));lacks(end,'visual','report');
});

test('只给结果默认不催建单和开场，但保留必要确认与最终复核',async()=>{
  const h=run();const m=await h.enter('只给结果，'+task);has(m,'limits');lacks(m,'intro','start');
  h.work([write('x.html')]);const n=await h.enter();has(n,'finish');lacks(n,'report','missing','verify');
  const p=run();const ask=await p.enter('只给结果，实施前先让我确认，'+code);has(ask,'confirm');lacks(ask,'intro','start');
  const q=run();const list=await q.enter('请列清单，其他只给结果，'+code);has(list,'start');lacks(list,'intro');
});

test('否定确认、独立确认点和明确禁止建单互不覆盖',async()=>{
  for(const prefix of ['禁止列清单','不得建任务清单','不要写计划','禁止使用todo']){
    const h=run();lacks(await h.enter(prefix+'，'+code),'start');h.work([read()]);await h.enter();h.work([read()]);lacks(await h.enter(),'missing');
  }
  assert.ok(!interpret('不用等我确认').needsAsk);assert.ok(interpret('不用等我确认，但发布前先问我').needsAsk);
  assert.ok(interpret('操作前先让我确认').needsAsk);assert.ok(!interpret("don't ask me before editing").needsAsk);
});

test('明确范围与保护原件先于实施；简报与清单模块可独立关闭',async()=>{
  const h=run();const m=await h.enter('合并 12 份月报，保留原件，不联网，禁止删除。');
  for(const tag of ['scope','separate','limits','batch'])has(m,tag);assert.match(body(m),/离线.*不删除/);
  const small=await run({maxChars:125}).enter('合并 12 份月报，不动原件，不删除，不运行测试，先让我确认。');
  assert.match(body(small),/跳过不代表同意.*保护原件.*不删除.*免运行测试/);
  const p=run({modules:{progress:false}});const a=await p.enter(task);has(a,'start');lacks(a,'intro');p.work([todo('in_progress')]);lacks(await p.enter(),'opening','report');
  const j=run({modules:{plan:false}});const b=await j.enter(task);has(b,'intro');lacks(b,'start');j.work([todo('in_progress')]);lacks(await j.enter(),'focus');
});

test('先有短文字再长时间生成工具参数，按最后一段公开文字结束时间判静默',()=>{
  const s=start(1,0);ingest(s,{type:'user/message',time:1,data:user(code)});
  ingest(s,{type:'step/start',time:2});
  const message={content:[{type:'text',text:'下一步先查代码。'},{type:'tool-call',name:'read'}]};
  const stream=[{type:'text-chunks',index:0,time0:500,dt:[100,400]},{type:'tool-call-chunks',time0:1200,dt:[44000]}];
  ingest(s,{type:'assistant/message',time:45500,data:{message,stream}});
  ingest(s,{type:'tool/call',time:45501,data:{name:'read',callId:'a',arguments:'{}'}});
  assert.equal(s.lastWords,1000);
  assert.ok(!recommend(s,[],settings(),()=>true,45999)?.tags.includes('report'));
  assert.ok(recommend(s,[],settings(),()=>true,46000)?.tags.includes('report'));
  for(const dt of [undefined,[-1],[500000],['bad']]){
    ingest(s,{type:'assistant/message',time:46000,data:{message,stream:[{type:'text-chunks',time0:45500,dt}]}});
    assert.equal(s.lastWords,46000);
  }
});

test('补充要求、询问后等待、任务中断与上游拒绝都不会偷跑第二阶段',async()=>{
  const h=run();await h.enter(task);h.work([todo('in_progress')]);const changed=await h.enter('补充：改成只读检查，不要修改。');
  has(changed,'change');has(changed,'scope');lacks(changed,'focus','visual','opening','start');
  const j=run();await j.enter(code);j.work(['ask_user_question']);assert.equal(await j.enter(),undefined);
  const k=run();await k.enter(code);k.work([todo('in_progress')]);k.finish('aborted');assert.equal(await k.enter(),undefined);
  const p=run();await p.enter(code);p.work([todo('in_progress')]);const no={kind:'reject'};
  assert.equal(await p.host.fn(p.payload(),async()=>no),no);const pending=(await p.propose()).messages[0];has(pending,'focus');assert.equal(body(await p.enter()),body(pending));
});

test('首步合并与二阶段仍遵守微小总预算，不绕过模型过滤',async()=>{
  const h=run({maxNotices:1});await h.enter(task);h.work([todo('in_progress')]);assert.equal(await h.enter(),undefined);
  const j=run({turnChars:150});await j.enter(task);j.work([todo('in_progress')]);await j.enter();assert.ok(j.notes.reduce((n,x)=>n+x.length,0)<=150);
  const model='gpt-6.3-astra',alt=run({},{model});assert.equal(await alt.enter(task),undefined);
  assert.equal(newHost().section.text(alt.payload()),'');assert.ok(eligible(settings({models:['='+model]}),alt.payload()));
});
