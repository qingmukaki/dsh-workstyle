// Narrow signals, not a natural-language authority. No quotation or file can grant permission.
const domains = {
  visual: /网页|页面设计|前端|动画|动效|交互原型|\b(?:html5?|svg|canvas|css|webpage|animation)\b/i,
  code: /代码|编程|脚本|程序|接口|报错|修复|重构|bug\b|\.(?:[cm]?[jt]sx?|py|rs|go|java|cpp|lua)\b|\b(?:refactor|debug|code|unit test|implement)\b/i,
  plugin: /插件|扩展包|\b(?:plugins?|cordis|bundle)\b/i,
  research: /资料|查证|核实|搜集|调研|最新|出处|一手来源|研究|检索|\b(?:research|sources?|verify facts)\b/i,
  data: /数据|[报汇]表|表格|月报|统计|去重|合并.*表|运费|单位换算|\b(?:xlsx?|csv|dataset|spreadsheet|excel)\b/i,
  document: /文档|排版|报告|幻灯片|演示稿|海报|简历|导出.{0,8}图片|\b(?:docx?|pdf|pptx?|slides|presentation)\b/i,
  batch: /批量|批处理|多个文件|迁移|重命名|[两三四五六七八九十\d]+\s*份|\b(?:batch|migrate)\b/i,
  file: /文件|目录|打包|交付包|归档|清理|整理|路径|\b(?:files?|archive|folder)\b/i,
  choice: /比较|对比|帮我选|推荐|优缺点|可行性|评估|方案|优先哪个|\b(?:compare|recommend|proposal)\b/i,
};
export function humanText(message) {
  if (message?.source?.kind!=='user' || !Array.isArray(message.content)) return '';
  const text = message.content.filter(b=>b.type==='text' && typeof b.text==='string')
    .map(b=>b.text.slice(0,8192)+(b.text.length>8192?'\n'+b.text.slice(-1500):'')).join('\n');
  return text.trim();
}

// A positive request only withdraws a *matching coaching hint*. It never approves a tool.
const preferences = {
  noTest: ['(?:再|实际|专门|额外|去|进行|做|运行|执行|跑|跑一下|单元|自动化|功能|渲染){0,4}(?:测试|用例|验收脚本|检查脚本|自测)', '(?:(?:run|running|execute)\\s+)?(?:the\\s+|any\\s+)?(?:tests?|testing|test suite)'],
  noPreview: ['(?:再|去|实际|打开|用|进行|运行|浏览器|手机|渲染){0,4}(?:预览|截图|渲染|打开浏览器)', '(?:browser\\s+)?(?:preview(?:s|ing)?|render(?:ing)?|screenshots?)'],
  noInstall: ['(?:再|去|额外|自动|自行){0,3}(?:安装|装包|装依赖|装软件)', '(?:install(?:ation|ing|s)?|add dependencies)'],
  noReuse: ['(?:再)?(?:复用|使用|引用|读取|依赖)(?:任何)?(?:本地|已有|现有|原有)(?:的)?(?:文件|素材|资源|图片|代码)', '(?:reuse|use|read) (?:any )?(?:existing|local) (?:files?|assets?|code)'],
  noImages: ['(?:再)?(?:使用|引用|引入|依赖|加载|用)?(?:外部|外链|外站|网络|在线)(?:的)?(?:图片|图像|素材|资源)', '(?:(?:use|load) )?(?:external|remote) (?:images?|assets?)'],
};
const preferenceRules=Object.entries(preferences).map(([key,[zh,en]])=>({key,
  skip:new RegExp(`(?:不需要|不必|无需|不用|不允许|不要|不得|禁止|不能|不准|不想|别|跳过|省略|免|不)\\s*${zh}|\\b(?:no need to|no|don't|do not|without|skip|never|avoid)\\s+${en}\\b`,'i'),
  lift:new RegExp(`^(?:现在|接下来|改为|这次|本次)?(?:可以|要|允许|请|需要|还是要)${zh}|^(?:now |please )?(?:allow |enable |go ahead and )${en}\\b`,'i')
}));

export function interpret(raw) {
  const t = raw.replace(/```[\s\S]*?(?:```|$)|`[^`\n]*`|^\s*>[^\n]*|「[^」]*」|“[^”]*”|"[^"\n]*"/gm,' ').trim();
  const hit = re=>re.test(t);
  const force = hit(/^#(?:协作|workstyle)(?:\s|[:：，,]|$)/i);
  const mute = hit(/^#(?:安静|quiet)(?:\s|[:：，,]|$)/i);
  const labels = Object.keys(domains).filter(k=>hit(domains[k]));
  const resume = hit(/^(?:好[，, ]*)?(?:继续|接着|从上次|接上次|按之前|上次没做完|恢复上次|go on\b|continue\b|resume\b)/i);
  const change = hit(/^(?:补充|更正|其余|另外再|追加|改成|改为|调整到|刚才|接上|再加|再改)|其[他余].{0,5}不变|\b(?:instead|keep the rest)\b/i);
  const consult = hit(/^(?:什么是|为什么|如何理解|怎么理解|解释一下|请解释|你觉得|这是什么意思|what is\b|explain\b)/i);
  const create=hit(/创建|绘制|设计|画一|新建|\b(?:create|draw|design|animate)\b/i);
  const act = create || hit(/请.{0,10}办|检查|排查|修复|改好|修好|修改|改[为成到]|实现|调研|做个|做一个|开发|迁移|处理|优化|重构|帮我|合并|合成|汇总|整理|核对|批量|写个|编写|制作|生成|导出|解决|分析|打包|验证|审阅|安装|搭建|执行|实施|部署|\b(?:audit|build|fix|debug|implement|review|prepare|investigate|edit|migrate|refactor)\b/i);
  const multi = hit(/先.{1,80}(?:再|然后|最后)|分阶段|多步|逐项|任务清单|制定计划|[一二三四五六七八九十\d]件事|[①❶][\s\S]*[②❷]|(?:^|\n)\s*1[.、)）][\s\S]*?\n\s*2[.、)）]|并(?:且)?(?:修|测|验|检查|打包|交付)|\bfirst\b.{1,100}\bthen\b/i);
  const preserve = hit(/(?:不(?:要|能)?(?:改动?|修改|动|覆盖|删[除]?)|保留|保护|不碰|禁止(?:修改|删除|覆盖))\s*(?:我的|全部|所有)?(?:原件|原始文件|原文件|原稿|原表|原图)|keep (?:the )?originals?/i);
  const limited = preserve || hit(/只读|只(?:做)?(?:检查|审阅|审查|分析)|原样保留|不要改|禁止修改|不改|不能动|read.only/i);
  const separate = create || hit(/合成|汇总|合并|导出|另存|生成|新建|打包|做一份|制作|输出到|另做|\b(?:merge|export|combine)\b/i);
  const mixed = limited && (separate || hit(/(?:另一|另外|只改|只修改|[改修]好|再改|改到|增加|改为|改成|另做|同时修复|再修复)/));
  const hold = hit(/这次先不要做|先(?:别|不|不要)(?:动手|做|执行|实施|开始)|先(?:给|看|出|讨论|说).{0,8}方案|只(?:要|给|做|出|讨论).{0,4}方案|不要执行|不动现场|plan only|don.t implement/i);
  const compare = hit(/帮我选|做个对比|比较一下|评估|你推荐|哪个更|\b(?:compare|recommend)\b/i);
  const scope = hold?'proposal':mixed?'mixed':limited?'review':consult||compare&&!act?'advice':act||multi?'work':'unknown';
  const exact = hit(/只\s*(?:输出|返回|给|要)(?:我)?\s*(?:纯\s*)?(?:正文|代码|译文|json|yaml|内容|命令)|不要任何解释|output only|only return/i);
  const update = hit(/边做边说|主动汇报|随时同步|报告进展|keep me posted/i);
  const onlyResult=hit(/只(?:要|看|给|说|输出)(?:我)?(?:最终)?(?:结果|结论|答案)|\b(?:just|only) (?:the )?(?:final )?(?:answer|result)\b/i);
  const noUpdates = onlyResult || hit(/(?:不用|无需|别|不要)(?:中途|主动)?(?:说过程|汇报|同步|打扰)|no (?:progress |status )?updates/i);
  const skipPlan = hit(/(?:别|不要|不必|不用|无需|禁止|不得)(?:先|再|列|建|写|做|制定|创建|使用){0,3}(?:计划|任务清单|清单|todo)|no (?:plan|checklist)/i) ||
    (onlyResult && !hit(/(?:列|写|建|制定|使用)(?:出|个|一份)?(?:计划|任务清单|清单|todo)/i));
  // Strip only the negated phrase: a later, separate approval point still applies.
  const asks=t.replace(/(?:不需要|不必|不用|无需|不要|别)(?:再|先)?(?:等我(?:选|决定|确认|同意|批准)|让我(?:选|确认|批准)|问我|确认)|\b(?:don't|do not) (?:ask me|wait for (?:my )?approval)\b/gi,' ');
  const needsAsk = /等我(?:选|决定|确认|同意|批准)|先问我|问过我|让我(?:选|确认|批准)|问我再|需要我确认|ask me (?:before|first)|wait for (?:my )?approval/i.test(asks);
  const noAsk = !needsAsk && (asks!==t || hit(/自行决定|自己决定|不用(?:再)?问|别再问|don.t ask/i));
  const conflict = hit(/矛盾|冲突|有歧义|拿不准|二选一|不确定|哪个为准|优先哪个|which one|not sure|conflict/i);
  const handover = hit(/完整交接|详细交接|交接说明|full handoff/i);
  const minimal = hit(/最小改动|只改|只修改|其他不动|不要重构|酌情保留|原样保留|minimal changes/i);
  const complex = force || handover || update || (!consult && (multi || (act && (labels.includes('visual') || labels.length>0 && hit(/开发|修复|调查|排查|实现|制作|生成|调研|分析|交付|合并|合成|汇总|整理|批量|迁移|导出|打包|重构|构建|安装|搭建|\b(?:audit|fix|build|implement|debug|migrate|investigate|refactor)\b/i) || t.length>=44))));
  const limits=[];
  if (preserve) limits.push('originals');
  if (hit(/(?:不|别|不得|不要|禁止|不能)(?:再)?(?:联网|上网|访问外网)|仅离线|只做离线|offline only|no network/i)) limits.push('offline');
  if (hit(/(?:不|别|不得|不要|禁止|不能)(?:再)?(?:委派|委托|启用子代理|调用子智能体|用子代理)|no delegation/i)) limits.push('solo');
  if (hit(/(?:不需要|不用|无需|禁止|别|不(?:要|能)?)(?:花钱|付费|花额度|调用付费模型)|不要消耗额度|no paid/i)) limits.push('free');
  if (hit(/(?:不要|禁止|不得|不能|不许|别|不)删除|no deletions?/i)) limits.push('noDelete');
  if (hit(/只在(?:该|本|此|当前|指定|这个|工作)目录|不(?:要)?查看或更改其他目录|only in (?:this|the) (?:directory|workspace)/i)) limits.push('local');
  const changedLimits=[];
  const clauses=t.split(/[。！!，,；;\n]|(?:但(?:是)?|改成)/).map(x=>x.trim());
  for(const {key,skip,lift} of preferenceRules) {
    let state;
    for(const clause of clauses) {
      if(skip.test(clause)) state='skip';
      else if(lift.test(clause) && !/[?？]|是否|可以吗|能否/.test(clause)) state='lift';
    }
    if(state==='skip') limits.push(key);
    if(state==='lift') changedLimits.push(key);
  }
  // Withdraw a stale reminder, never turn a changed preference into permission.
  if(hit(/^(?:补充[：:,， ]*)?(?:现在|本次|这次|接下来)?(?:可以|允许)联网[。！,，；; ]*(?!.*[?？])/)) changedLimits.push('offline');
  if(hit(/^(?:现在|本次|这次|接下来)?(?:可以|允许)委派(?!.*[?？])/)) changedLimits.push('solo');
  // Only extract tightly scoped numerical facts. Never re-inject arbitrary text or user quotes.
  const times = [...t.matchAll(/(?:时间|下午场|调整到|调整为|改[为成到])[^\n，。；]{0,10}?(?<!\d)([01]?\d|2[0-3])[:：]([0-5]\d)(?!\d)/g)];
  const seats = [...t.matchAll(/(?:名额|人数)(?:再)?(增加|减少|加|减)\s*(\d{1,4})\s*人/g)];
  const absolute = /不(?:是|要|用|再).{0,8}(?:改|调整)|取消.{0,4}(?:时间|增加|人数|名额)|改回|撤[回销]/.test(t);
  const time = !absolute && times.length===1 && [...t.matchAll(/\d{1,2}[:：]\d{2}/g)].length===1 ? `${times[0][1]}:${times[0][2]}` : null;
  const delta = !absolute && seats.length===1 ? (/减/.test(seats[0][1])?'-':'+')+seats[0][2] : null;
  return {force,mute,labels,resume,change:change||changedLimits.length>0&&hit(/^(?:现在|接下来|改为|还是要|now\b)/i),scope,complex,limits,changedLimits,exact,update,noUpdates,skipPlan,
    needsAsk,noAsk,conflict,handover,minimal,time,delta,resetTime:absolute||/时间|下午场|\d[:：]\d\d/.test(t),
    resetDelta:absolute||/名额|人数/.test(t),explicitAct:hit(/^(?:好[，, ]*)?(?:做吧?|动手|执行吧?|开始吧?)[。！! ]*$|现在(?:可以|开始|动手|执行|做)|确认实施|按方案执行|开始实施|可以动手|同意执行|go ahead/i)};
}
