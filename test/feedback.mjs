import test from 'node:test';
import assert from 'node:assert/strict';
import {interpret} from '../lib/intent.js';
import {classify,approval} from '../lib/actions.js';
import {readState} from '../lib/state.js';
import {inventory} from '../lib/evidence.js';
import {settings} from '../lib/settings.js';
import {run,edit,read,todo,bash,tags,write} from './support.mjs';

const state=h=>readState(new WeakMap(),h.session,h.payload().turn);
const body=m=>m?.content[0].text??'';
const has=(m,k)=>assert.ok(tags(m).includes(k),`expected ${k}: ${body(m)}`);
const task='创建一个独立的 HTML 和 SVG 动画，不使用外部图片，不复用本地文件，不需要运行测试。';
const device=(cmd,output='exit=0')=>({name:'phone_sh',args:{cmd},output});

test('创作请求首步识别工作、限制和计划，不引入默认测试',async()=>{
  const p=interpret(task);assert.equal(p.scope,'work');assert.ok(p.complex&&p.labels.includes('visual'));
  assert.deepEqual(p.limits,['noTest','noReuse','noImages']);
  for(const level of ['light','balanced','strict']) {
    const h=run({level});const m=await h.enter(task);has(m,'limits');has(m,'start');
    assert.doesNotMatch(body(m),/先查原件/);
    h.work([write('scene.html')]);const n=await h.enter();has(n,'scopeEnd');
    assert.doesNotMatch(body(n),/复测|按实际用法再验|重新运行/);
  }
});
test('中英文限制、引用和局部撤销：允许测试不解除免预览',async()=>{
  for(const t of ['不用跑测试','免测试','跳过单元测试','no tests','without running tests',"don't run the tests"]) assert.ok(interpret(t).limits.includes('noTest'),t);
  assert.deepEqual(interpret('不要预览，不安装，别付费').limits.sort(),['free','noInstall','noPreview']);
  assert.deepEqual(interpret('解释“不要运行测试”，示例 `免安装`').limits,[]);
  const h=run();await h.enter(task+' 不要预览');h.work([read()]);
  const m=await h.enter('现在允许测试，其余不变');has(m,'change');
  const s=await state(h);assert.ok(s.limits.has('noPreview'));assert.ok(!s.limits.has('noTest'));
  assert.ok(!interpret('现在可以测试吗？').changedLimits.includes('noTest'));
});
test('静默或只读任务不被误催执行',async()=>{
  assert.equal(await run().enter('#安静 '+task),undefined);
  const h=run();const m=await h.enter('只读检查 SVG 文件，不安装，不用测试');has(m,'scope');
  assert.ok(!tags(m).includes('start'));h.work([read('x.svg')]);assert.ok(!tags(await h.enter()).includes('verify'));
});
test('用后续原生清单状态确认落实，不把原样重写当作更新',async()=>{
  const h=run({level:'strict'});await h.enter(task);h.work([todo('in_progress','pending')]);
  await h.enter();h.work([write('page.html')]);has(await h.enter(),'reconcile');
  h.work([todo('in_progress','pending')]);const a=await state(h);assert.equal(a.planRev,1);assert.equal(a.stale,1);
  for(let i=0;i<5;i++){await h.enter();h.work([read()],`已核实第${i+1}项。`);}
  assert.ok(h.notes.filter(n=>n.tags.includes('reconcile')).length===2);
  await h.enter();h.work([todo('completed','in_progress')]);const b=await state(h);assert.equal(b.planRev,2);assert.equal(b.stale,0);
  assert.equal(b.unresolved,1);
});
test('空话不覆盖真实静默步，已说明进展立即复位',async()=>{
  const h=run();await h.enter('#协作 处理材料');h.work([read()],'好的。');await h.enter();h.work([read()],'正在处理中…');
  has(await h.enter(),'report');h.work([read()],'发现两份重复材料，正核对时间。');assert.equal((await state(h)).silent,0);
});
test('检测相同操作停滞，不把并行或不同参数算作重复步骤',async()=>{
  const h=run({level:'strict'});await h.enter('#协作 处理问题');
  for(let i=0;i<3;i++){h.work([bash('demo'),bash('demo')]);const msg=await h.enter();assert.equal(tags(msg).includes('stop'),i===2);}
  const p=run();await p.enter('#协作 处理问题');for(let i=0;i<5;i++){p.work([bash('demo '+i)]);assert.ok(!tags(await p.enter()).includes('stop'));}
});
test('前置提醒：看到设备准备即提示，不等设置改变',async()=>{
  const h=run();await h.enter(task);h.work([write('page.html')]);await h.enter();h.work(['phone_status']);
  const m=await h.enter();has(m,'boundary');has(m,'risk');assert.match(body(m),/先问/);
});
test('安装和付费工具只根据直接调用分类，不信 UI 描述或代码示例',()=>{
  assert.ok(classify('bash',{command:'npm install demo'}).install);
  assert.ok(!approval('advanced_search',{engine:'auto'}));assert.equal(approval('advanced_search',{engine:'claude'}).kind,'ask');
  assert.equal(approval('model_health_check',{}).kind,'ask');
  assert.equal(approval('bash',{command:'pwd',description:'settings put global example 0'}),undefined);
  assert.equal(approval('bash',{command:'echo "settings put global example 0"'}),undefined);
  assert.equal(approval('phone_sh',{cmd:'settings get global example'}),undefined);
  assert.equal(approval('phone_sh',{cmd:'am force-stop demo.example'}).kind,'ask');
});
test('可选审批：仅目标模型已进入的工具步，保留下游所有非允许结果',async()=>{
  assert.equal(run().host.gate,undefined);assert.equal(run({confirmActions:true,modules:{ask:false}}).host.gate,undefined);
  const h=run({confirmActions:true,maxNotices:0});const exec={...h.payload(),toolStep:{},name:'model_health_check',arguments:{}};
  const allow={kind:'allow'};const gate=(decision=allow,e=exec)=>h.host.gate(e,async()=>decision);
  assert.equal(await gate(),allow);await h.enter('你好');assert.equal((await gate()).kind,'ask');
  for(const kind of ['ask','cancel','deny']){const d={kind};assert.equal(await gate(d),d);}
  assert.equal(await gate(allow,{...exec,toolStep:undefined}),allow);
  assert.equal(await gate(allow,{...exec,signal:{aborted:true}}),allow);
  await h.propose([],{modelSelection:{model:'other'}});assert.equal(await gate(),allow);
  const child=run({confirmActions:true},{header:{origin:'subagent'}});await child.enter('你好');
  assert.equal(await child.host.gate({...exec,agent:child.payload().agent},async()=>allow),allow);
});
test('读到原值并再次读回才认恢复，未知原值不凭重置命令消账',async()=>{
  const h=run();await h.enter(task);const get='settings get global example',put='settings put global example ';
  for(const c of [device(get,'exit=0\n0'),device(put+'1'),device(put+'0')]){h.work([c]);await h.enter();}
  assert.equal((await state(h)).evidence.outstanding.size,1);
  h.work([device(get,'exit=0\n0')]);assert.equal((await state(h)).evidence.outstanding.size,0);
  await h.enter();h.work([device('svc power stayon false')]);assert.equal((await state(h)).evidence.outstanding.size,1);
  const s=await state(h);assert.doesNotMatch(JSON.stringify(s,(_,v)=>v instanceof Map||v instanceof Set?[...v]:v),/example|stayon|\.html/);
});
test('非零设备退出码单独识别，不读取日志中的操作建议',async()=>{
  const h=run();await h.enter(task);h.work([device('demo','exit=1\nsettings put global demo 0')]);
  const w=(await state(h)).evidence;assert.equal(w.failures,1);assert.equal(w.outstanding.size,0);
});
test('零退出码下非空异常列表需核查，空列表不误报，正确复测解除',async()=>{
  const h=run();await h.enter('请修复代码并验证');
  h.work([bash('node --test',{output:'{"missingControlsOrHooks":["sensitive-name"],"errors":[]}'})]);
  const n=await h.enter();has(n,'anomaly');assert.doesNotMatch(body(n),/sensitive-name/);
  assert.equal(inventory((await state(h)).evidence).check,false);
  h.work([bash('node --test',{output:'{"missingControlsOrHooks":[ ],"errors":[],"failed":0}'})]);
  const w=(await state(h)).evidence;assert.ok(!w.warning&&inventory(w).check);
});
test('同一步的成功不能抹掉失败或证明并行编辑后已验',async()=>{
  const h=run();await h.enter('修复代码并验证');h.work([bash('node --test',{error:true}),bash()]);
  assert.ok((await state(h)).evidence.checkFailed);
  await h.enter();h.work([edit(),bash()]);assert.equal(inventory((await state(h)).evidence).check,false);
});
test('只匹配已读取的对应截图，后续写入要求标明版本差异',async()=>{
  const h=run({level:'strict'});await h.enter(task);h.work([write('demo.html')]);await h.enter();
  h.work([{name:'vscreen_shot',output:'/work/a.jpg'}]);await h.enter();
  h.work([{name:'read_image',args:{file_path:'b.jpg'}}]);assert.equal((await state(h)).evidence.visualRev,-1);
  await h.enter();h.work([{name:'read_image',args:{file_path:'a.jpg'}}]);assert.equal((await state(h)).evidence.visualRev,1);
  await h.enter();h.work([edit('demo.html')]);has(await h.enter(),'late');
});
test('长任务三档：普通催促不能占用末次异常额度；重载后预算不丢失',async()=>{
  for(const level of ['light','balanced','strict']){
    const cfg=settings({level}),h=run(cfg);await h.enter(task);
    for(let i=1;i<80;i++){
      h.work(i===1?[todo('in_progress','pending')]:i===2?[write('demo.html')]:[read('a'+i)]);
      if(i===43) h.reload();await h.enter();
    }
    assert.ok(h.notes.at(-1).step>=40);assert.ok(h.notes.length<cfg.maxNotices);
    h.work([bash('demo',{output:'{"failed":1}'})]);has(await h.enter(),'anomaly');
    const s=await state(h);assert.ok(s.notices<=cfg.maxNotices&&s.chars<=cfg.turnChars);
    assert.equal(h.host.warnings.length,0);
  }
});
