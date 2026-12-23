import test from 'node:test';
import assert from 'node:assert/strict';
import {settings,principles,eligible,MODULES,SOURCE} from '../lib/settings.js';
import {interpret} from '../lib/intent.js';
import {readState,start,ingest} from '../lib/state.js';
import {inventory} from '../lib/evidence.js';
import {recommend} from '../lib/policy.js';
import {run,read,edit,write,bash,todo,tags,user,newHost} from './support.mjs';

const task='请先检查代码，再修复导出报错并验证。';
const body=m=>m?.content[0].text??'';
const has=(m,tag)=>assert.ok(tags(m).includes(tag),`Expected ${tag}, got ${body(m)}`);
const lacks=(m,tag)=>assert.ok(!tags(m).includes(tag),`Unexpected ${tag} in ${body(m)}`);
const state=h=>readState(new WeakMap(),h.session,h.payload().turn);

test('模型白名单、精确路由、侧会话与子代理过滤',()=>{
  const good=(m,c={},header={})=>eligible(settings(c),{session:{header},modelSelection:{model:m}});
  assert.ok(good('ocg/DeepSeek-V4.1-Flash'));assert.ok(!good('another'));assert.ok(!good('deepseek',{models:[]}));
  assert.ok(good('local',{models:['=local']}));assert.ok(!good('local-lite',{models:['=local']}));
  for(const h of [{origin:'side'},{origin:'subagent'},{delegationDepth:1}])assert.ok(!good('deepseek',{},h));
});
test('三档、阈值钳制与十二个独立开关，全部关闭不注册',()=>{
  const all=principles(settings());assert.equal(MODULES.length,12);
  for(const k of MODULES)assert.ok(principles(settings({modules:{[k]:false}})).length<all.length);
  assert.equal(newHost({modules:Object.fromEntries(MODULES.map(k=>[k,false]))}).section,null);
  assert.equal(settings({level:'unknown',maxNotices:90}).maxNotices,12);
  assert.ok(settings({level:'strict'}).turnChars>settings().turnChars);
  assert.ok(settings({level:'light'}).maxNotices<settings().maxNotices);
  assert.equal(newHost({maxNotices:0}).fn,null);
});
test('闲聊、简单修改、格式限定和安静模式零动态提醒',async()=>{
  for(const q of ['你好','把标题改成春天','2+2','只输出 JSON，先核对再输出','解释一下任务清单是什么','#安静 帮我开发一个插件']) {
    const h=run();assert.equal(await h.enter(q),undefined,q);assert.equal(h.host.warnings.length,0);
  }
});
test('只计划/只读不催实施，审阅与可改内容并存时逐项限定',async()=>{
  for(const q of ['这次先不要做，先告诉我准备怎么做','只读检查项目，不要改']) {
    const h=run();const m=await h.enter(q);has(m,'scope');lacks(m,'start');
    h.work([edit()]);has(await h.enter(),'overreach');
  }
  const h=run();const m=await h.enter('请实际办三件事：①通知只做审阅，②名额增加5人，③修好运费');
  has(m,'scope');has(m,'start');assert.match(body(m),/逐项区分/);
});
test('明确确认点、最小改动和完整交接优先，缺交互工具退化为对话',async()=>{
  const h=run({}, {tools:[]});const m=await h.enter('先检查再做最小改动，等我确认再实施，完整交接');
  has(m,'confirm');has(m,'detail');has(m,'minimal');assert.doesNotMatch(body(m),/ask_user_question|todo_write/);
});
test('已回答或跳过不被当作授权，不重复追问',async()=>{
  const h=run();const intro=await h.enter('帮我实现代码，部署前等我确认');assert.match(body(intro),/跳过不代表同意/);
  h.work([{name:'ask_user_question',output:'skipped'}]);assert.equal(await h.enter(),undefined);
  h.work([read(),read()]);lacks(await h.enter(),'decision');
});
test('只给结果、边做边说、禁止清单和禁止提问互不混淆',async()=>{
  const h=run();const m=await h.enter('只给结果，不要计划，不要问我，'+task);
  for(const tag of ['intro','start','ask'])lacks(m,tag);
  h.work([read()]);await h.enter();h.work([read()]);const q=await h.enter();
  for(const tag of ['report','missing','decision'])lacks(q,tag);
  const p=run();await p.enter('边做边说，'+task);p.work([read()]);has(await p.enter(),'report');
});
test('不同模块开关同时约束动态建议',async()=>{
  const h=run({modules:{plan:false,progress:false,ask:false,verify:false}});
  const intro=await h.enter(task);assert.doesNotMatch(body(intro),/todo_write|ask_user_question|可见文字|工程：/);
  h.work([read()]);await h.enter();h.work([edit()]);const m=await h.enter();
  for(const tag of ['verify','missing','decision','report'])lacks(m,tag);
});
test('并行多个工具只算一个工作步，公开文字重置静默，非公开块不计',async()=>{
  const h=run();await h.enter(task);h.work([bash('pwd'),bash('date'),bash('ls')],'',true);
  lacks(await h.enter(),'report');h.work([bash('ls')],'',true);has(await h.enter(),'report');
  h.work([read()],'已复现，接下来改动。');lacks(await h.enter(),'report');
  h.work([bash('pwd')]);lacks(await h.enter(),'report');
});
test('时间阈值只在下一步触发，不在等待时另起请求',()=>{
  const s=start(1,0);ingest(s,{type:'user/message',data:user(task)});
  ingest(s,{type:'assistant/message',data:{message:{content:[{type:'tool-call',name:'read'}]}}});
  ingest(s,{type:'tool/call',data:{name:'read',callId:'t1',arguments:'{}'}});
  assert.ok(!recommend(s,[],settings(),()=>true,1000));
  assert.ok(recommend(s,[],settings(),()=>true,46000).tags.includes('report'));
});
test('清单创建后不补建；阶段进度与临近收尾；已完成不再催',async()=>{
  const h=run();await h.enter(task);h.work([todo('in_progress','pending')]);lacks(await h.enter(),'missing');
  h.work([read()]);await h.enter();h.work([todo('completed','in_progress')]);has(await h.enter(),'report');
  h.work([edit()]);const m=await h.enter();has(m,'reconcile');has(m,'verify');
  h.work([todo('completed','completed')]);const p=await h.enter();lacks(p,'report');lacks(p,'reconcile');
});
test('Timeline 替代、他方待办通知与进展提示去重',async()=>{
  const h=run({},{tools:['timeline_tasks']});assert.match(body(await h.enter(task)),/timeline_tasks/);
  h.work(['timeline_tasks']);await h.enter();h.work([read()]);await h.enter();h.work([read()]);
  const m=await h.enter('',[{source:{kind:'progress-nudge'}}]);lacks(m,'missing');lacks(m,'report');
  const p=run();lacks(await p.enter(task,[{source:{kind:'todo-reminder'}}]),'start');
});
test('多余上下文不能触发任务，引用里的短语不改变模式',async()=>{
  const h=run();assert.equal(await h.enter('',[{...user(task),source:{kind:'runtime-context'}}]),undefined);
  assert.equal(interpret('请解释“请先不要做”这句话').scope,'advice');
});
test('连续失败按步骤计数，UI 描述变化不妨碍识别同一命令',async()=>{
  const h=run();await h.enter(task);
  const fail=i=>({name:'bash',args:{description:`测试${i}`,command:'node --test'},output:'failed\n[exit code: 1]'});
  h.work([fail(1),fail(2)]);const p=await h.enter();has(p,'failed');lacks(p,'retry');
  h.work([fail(3)]);const m=await h.enter();has(m,'retry');assert.match(body(m),/相同调用/);
  h.work([bash()]);const s=await state(h);assert.equal(s.evidence.failures,0);assert.ok(inventory(s.evidence).check);
});
test('补丁中断只记部分生效风险，不按成功落盘统计',async()=>{
  const h=run();await h.enter(task);h.work([{name:'apply_patch',args:{input:'*** Add File: a.tmp'},meta:{stopped:true}}]);
  const s=await state(h);assert.equal(s.evidence.writes,0);assert.equal(s.evidence.files.size,0);has(await h.enter(),'partial');
});
test('缺路径的成功读取不是失败；缺路径的成功写入只提示跟踪缺口',async()=>{
  const h=run();await h.enter(task);h.work(['read','read','read']);lacks(await h.enter(),'partial');
  h.work(['write']);const m=await h.enter();lacks(m,'partial');has(m,'cleanup');assert.equal((await state(h)).evidence.uncertain,false);
});
test('新建与旧临时文件区分，补丁新增仅为线索，不以扩展名归属',async()=>{
  const h=run();await h.enter(task);h.work([write('temp/a.js'),write('old.tmp','update'),{name:'apply_patch',args:{input:'*** Begin Patch\n*** Add File: b.tmp\n+demo\n*** End Patch'}}]);
  const s=await state(h);assert.deepEqual(inventory(s.evidence),{temp:3,own:1,open:3,jobs:0,check:false});
  const m=await h.enter();has(m,'cleanup');assert.match(body(m),/有创建标记 1/);
});
test('失败、孤立结果和并行逆序返回不得认错修改对象',async()=>{
  const s=start(1,0);const emit=(type,data)=>ingest(s,{type,data},'/work');
  emit('tool/call',{name:'write',callId:'a',arguments:'{"file_path":"out.tmp"}'});
  emit('tool/call',{name:'read',callId:'b',arguments:'{"file_path":"x"}'});
  emit('tool/result',{message:{toolCallId:'b'}});emit('tool/result',{message:{toolCallId:'z'}});
  emit('tool/result',{message:{toolCallId:'a',isError:true}});assert.equal(s.evidence.writes,0);assert.equal(s.pending.size,0);
});
test('回读仅覆盖对应路径；验证信号在再次写入时失效',async()=>{
  const h=run();await h.enter(task);h.work([edit(),edit('b.js')]);await h.enter();
  h.work([read('/work/demo.js'),bash()]);let inv=inventory((await state(h)).evidence);assert.equal(inv.open,1);assert.ok(inv.check);
  await h.enter();h.work([edit('b.js')]);inv=inventory((await state(h)).evidence);assert.equal(inv.open,1);assert.ok(!inv.check);
});
test('识别后台作业启动和收集，不把后台启动计为检查通过',async()=>{
  const h=run();await h.enter(task);h.work([bash('node --test',{output:'started background job work-1'})]);
  const inv=inventory((await state(h)).evidence);assert.equal(inv.jobs,1);assert.ok(!inv.check);
  has(await h.enter(),'cleanup');h.work([{name:'job_output',args:{job_id:'work-1'},output:'finished'}]);assert.equal(inventory((await state(h)).evidence).jobs,0);
});
test('仅有搜索候选时提示核对原文，不把片段当证据',async()=>{
  const h=run();await h.enter('帮我调研最新资料，核对来源');h.work(['web_search','advanced_search']);has(await h.enter(),'sources');
  h.work(['web_fetch']);assert.equal((await state(h)).evidence.sources,1);
});
test('八种场景按需选用',async()=>{
  for(const [domain,q] of Object.entries({plugin:'插件',code:'代码',research:'调研',data:'数据',document:'文档',batch:'批量',file:'文件',choice:'方案比较'})) {
    const h=run({maxChars:600});const m=await h.enter('#协作 '+q);has(m,domain);
  }
});
test('六步十一工具：第三步修改前合并清单、进度和取舍；新时间替换旧时间',async()=>{
  const h=run();const init='请实际办三件事：①通知只做审阅，②下午场改到 15:00，名额增加 5 人。③修好运费计算，验收脚本原样保留。';
  const a=await h.enter(init);has(a,'start');has(a,'scope');h.work([read('guide.md'),bash('pwd')]);
  const b=await h.enter();lacks(b,'missing');h.work(['read','read','read','read']);
  const c=await h.enter();for(const t of ['missing','report','decision'])has(c,t);lacks(c,'partial');
  const patch={name:'apply_patch',args:{input:'*** Begin Patch\n*** Update File: slots.md\n*** End Patch'}};
  h.work([patch]);const d=await h.enter('补充一处改动：下午场时间改为 16:00。其余要求不变。');has(d,'change');
  assert.match(body(d),/16:00/);assert.match(body(d),/\+5/);assert.doesNotMatch(body(d),/15:00|ask_user_question/);
  h.work([patch]);await h.enter();h.work([bash('node check.cjs',{output:'[exit code: 1]'}),read('slots.md'),read('fee.cjs')]);
  const last=await h.enter();has(last,'conflict');h.work([],'已按业务规则核验。');assert.equal((await state(h)).calls,11);
  assert.equal(h.host.warnings.length,0);assert.ok(h.notes.length<=5);assert.ok(h.notes.reduce((n,m)=>n+m.length,0)<=1050);
  console.log('six-step replay',h.notes.map(m=>[m.step,m.tags.join('+'),m.length]));
});
test('中断续接、冷加载和独立任务隔离',async()=>{
  const h=run();await h.enter('先检查下午场改到 15:00，名额增加 5 人，再核对');h.work([todo('completed','in_progress'),edit()]);
  h.finish('aborted');h.begin();h.reload();const m=await h.enter('继续');has(m,'resume');assert.match(body(m),/15:00.*\+5.*未完 1 项/);
  h.work([],'交付');h.finish();h.begin();assert.equal(await h.enter('你好'),undefined);
});
test('合成月报且不改原件是分开交付，不等于禁止产出',async()=>{
  const h=run();const m=await h.enter('把这 12 份月报合成全年表，不要改原件。');
  for(const k of ['scope','start','separate','batch'])has(m,k);
  assert.match(body(m),/单独的成品/);assert.doesNotMatch(body(m),/本次先给方案|按只读/);
  const q=run();const n=await q.enter('只检查脚本问题，先不要改。');has(n,'scope');assert.match(body(n),/只读/);
});
test('自然语言确认解除仅方案阶段；保留离线、不委派和原件限制',async()=>{
  const h=run();const m=await h.enter('先给方案，不联网，不再委派，保留原件。');has(m,'scope');lacks(m,'start');
  h.work([],'我的建议如下。');h.finish();h.begin();h.reload();
  const n=await h.enter('好，做');has(n,'resume');has(n,'start');assert.match(body(n),/离线/);assert.match(body(n),/不委派/);assert.match(body(n),/保护原件/);assert.doesNotMatch(body(n),/不实施/);
});
test('未明确实施时只说继续不会把只审查改成执行；变更避免复述冲突数字',async()=>{
  const h=run();await h.enter('先给方案，名额增加 5 人。');h.work([],'待确认');h.finish();h.begin();
  const n=await h.enter('继续');has(n,'scope');lacks(n,'start');
  h.work([read()]);const m=await h.enter('补充：取消增加名额，时间15:00和16:00二选一。');has(m,'change');assert.doesNotMatch(body(m),/\+5|15:00|16:00/);
});
test('工作目录路径兼容 Windows；不同文件和不同命令不虚报相同失败',async()=>{
  const h=run({},{header:{cwd:'C:\\work'}});await h.enter(task);h.work([edit('src\\demo.js')]);await h.enter();
  h.work([read('C:\\work\\src\\demo.js')]);assert.equal(inventory((await state(h)).evidence).open,0);
  await h.enter();h.work([bash('node --test a',{error:true})]);await h.enter();h.work([bash('node --test b',{error:true})]);
  const m=await h.enter();assert.match(body(m),/同一工具/);assert.doesNotMatch(body(m),/相同调用/);
});
test('冷加载重新折叠不重复补建或重复汇报',async()=>{
  const h=run();await h.enter(task);h.work([read()]);await h.enter();h.work([read()]);
  const m=await h.enter();has(m,'missing');has(m,'report');h.work([read()]);h.reload();
  const n=await h.enter();lacks(n,'missing');lacks(n,'report');assert.equal(h.host.warnings.length,0);
});
test('禁止删除时，临时项只提示归属与残留，不建议回收',async()=>{
  const h=run();await h.enter('不要删除任何文件，先生成测试文件再回读');h.work([write('temp/result.tmp')]);
  const n=await h.enter();has(n,'cleanup');assert.match(body(n),/别删除/);assert.doesNotMatch(body(n),/回收/);
});
test('离线调研不要求联网，新要求撤销旧提示而非代替授权',async()=>{
  const h=run();const intro=await h.enter('不联网，帮我调研已有材料并核实来源');assert.match(body(intro),/只依据现有材料/);
  h.work([read()]);const q=await h.enter('现在允许联网，其他不变。');has(q,'change');assert.doesNotMatch(body(q),/离线|已获准|已经授权/);
});
test('压缩后仅带回计数和受限线索，不回显命令、文件名或任意用户文本',async()=>{
  const h=run();await h.enter('#协作 请检查代码 SECRET_abc');h.work([edit('SECRET_file.tmp'),bash('echo SECRET_cmd')]);h.push('compaction/end');
  const m=await h.enter();has(m,'compact');assert.doesNotMatch(body(m),/SECRET/);
  const s=await state(h);assert.doesNotMatch(JSON.stringify(s,(_,v)=>v instanceof Map?[...v]:v),/SECRET/);
});
test('提示上限、整句裁剪及真实终止不再注入',async()=>{
  const h=run({maxNotices:3,turnChars:400,maxChars:160});await h.enter(task);
  for(let i=0;i<30;i++){h.work([edit(),bash('node --test',{output:'[exit code: 1]'})]);await h.enter();}
  assert.ok(h.notes.length<=3);assert.ok(h.notes.reduce((n,m)=>n+m.length,0)<=400);assert.ok(h.notes.every(m=>m.length<=160));
  const j=run();await j.enter(task);j.work([],'交付');assert.equal(await j.enter(),undefined);
});
test('取消/拒绝/下游错误/重复插件消息均原样传递，未提交不消耗预算',async()=>{
  const h=run();const a=h.payload(),f=h.host.fn;const d={kind:'enter',messages:[user(task)],startsRequestSeries:true,unknown:3};
  const deny={kind:'reject'};assert.equal(await f(a,async()=>deny),deny);assert.equal(await f({...a,signal:{aborted:true}},async()=>d),d);
  await assert.rejects(f(a,async()=>{throw Error('downstream');}),/downstream/);
  const first=await f(a,async()=>d), second=await f(a,async()=>d);assert.equal(body(first.messages[0]),body(second.messages[0]));
  assert.equal(first.messages.at(-1),d.messages[0]);assert.equal(first.unknown,3);assert.equal(first.startsRequestSeries,true);
  assert.equal(await f(a,async()=>first),first);assert.equal(first.messages[0].source.kind,SOURCE);
  assert.equal(h.ranges.length,1);
});
test('异步读期间取消和宿主读失败不影响原始步骤，告警限一次',async()=>{
  const h=run();const controller=new AbortController();h.session.readEvents=async()=>{controller.abort();return h.events;};
  const d=await h.propose([user(task)],{signal:controller.signal});assert.equal(d.messages.length,1);
  const j=run();j.session.readEvents=async()=>{throw Error('fixture');};for(let i=0;i<2;i++)assert.equal((await j.propose([user(task)])).messages.length,1);
  assert.equal(j.host.warnings.length,1);
});
test('冷启动只读本分支，读不到本轮起点宁可不猜',async()=>{
  const h=run();for(let i=0;i<1200;i++)h.push('fixture/ignored');assert.equal(await h.enter(task),undefined);
  assert.ok(h.ranges.reduce((n,[l,r])=>n+r-l,0)<=1024);
  const j=run();await j.enter(task);j.work([edit()]);j.finish();j.session.inheritedEventCount=j.events.length;j.begin();j.reload();
  const m=await j.enter('继续');assert.match(body(m),/不完整/);assert.ok(!body(m).includes('1 次文件'));
});
