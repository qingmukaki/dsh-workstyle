import {createHash} from 'node:crypto';
import {posix,win32} from 'node:path';

// Tool observations, never tool execution. Store identifiers instead of paths, commands or content.
const digest = v=>createHash('sha256').update(String(v)).digest('hex').slice(0,24);
const take = v=>typeof v==='string'?v:'';
const admin = new Set(['todo_write','ask_user_question','timeline_tree','timeline_tasks',
  'timeline_read','timeline_pull','get_goal','update_goal','create_goal','skill']);
const reads = new Set(['read','read_image','grep','glob','phone_ui','web_fetch','web_search',
  'advanced_search','multi_search','research','scholar_fulltext','domain_search','platform_search']);
const shells = new Set(['bash','pwsh','shell','powershell']);
const edits = new Set(['apply_patch','edit','write']);
const searches = new Set(['web_search','advanced_search','multi_search','platform_search','domain_search']);
const checks = /(?:^|[\s;&|/])(?:pytest|vitest|jest|tsc|eslint|ruff|mypy|cargo\s+(?:test|check)|go\s+test|(?:npm|pnpm|yarn|bun)\s+(?:run\s+)?(?:test|lint|check)\b|node\s+--(?:test|check)|python[\d.]*\s+-m\s+(?:pytest|unittest|compileall)|(?:node|python[\d.]*|bash)\s+[^\n;&|]{0,80}(?:test|check|validat|verify|spec)[^\s;&|]*|git\s+diff\s+--check|make\s+(?:test|check)|assert\b)/i;
const cap = 80;
function pathKey(path,cwd) {
  if (!path || path.length>4096 || /[\0\n]/.test(path)) return '';
  const windows=/^(?:[A-Za-z]:[\\/]|\\\\)/.test(path)||/^[A-Za-z]:[\\/]/.test(cwd);
  const api=windows?win32:posix;
  const normalized=api.normalize(api.isAbsolute(path)?path:api.join(cwd||'.',path));
  return digest(normalized);
}
function file(op,path,cwd) {
  const key=pathKey(path,cwd);
  const temp=/(?:^|[\\/])(?:\.?(?:temp|tmp|scratch|debug|staging|__pycache__)(?:[._-][^\\/]*)?)(?:[\\/]|$)|\.(?:tmp|temp|bak|log|pyc)$/i.test(path);
  const label=/\.(?:c?js|mjs|tsx?|jsx|py|java|lua|rs|go|cpp|cs|sh|kt)$/i.test(path)?'code':
    /\.(?:csv|xlsx?|tsv)$/i.test(path)?'data':/\.(?:docx?|pptx?|pdf)$/i.test(path)?'document':null;
  return {op,key,temp,label};
}
function parse(raw) {
  if (typeof raw!=='string' || raw.length>2_000_000) return {};
  try {return JSON.parse(raw)??{};} catch {return {};}
}
function signature(name,a,raw) {
  // Normalize ordering of top-level keys and ignore tool UI descriptions only.
  const keys=typeof a==='object' ? Object.keys(a).filter(k=>!['description','justification'].includes(k)).sort() : [];
  return digest(name+'\0'+(keys.length?JSON.stringify(keys.map(k=>[k,a[k]])):take(raw).slice(0,8192)));
}
export function callInfo(call,cwd='') {
  const name=take(call.name), a=parse(call.arguments), command=take(a.command).slice(0,8000);
  const edit=edits.has(name) || (name==='phone_fs' && ['write','rm'].includes(a.op));
  const shell=shells.has(name);
  const info={name,work:!admin.has(name),read:reads.has(name),shell,edit,files:[],
    check:shell&&checks.test(command),sig:signature(name,a,call.arguments),
    job:typeof a.job_id==='string'?digest(a.job_id):null,background:shell && a.run_in_background===true};
  if(name==='apply_patch') {
    for(const m of take(a.input).matchAll(/^\*\*\* (Add File|Update File|Delete File|Move to): (.+?)\r?$/gm)) {
      if (info.files.length>=cap) {info.overflow=true;break;}
      const op=({'Add File':'add','Update File':'update','Delete File':'delete','Move to':'move'})[m[1]];
      info.files.push(file(op,m[2],cwd));
    }
  } else if (edit || ['read','read_image'].includes(name) || (name==='phone_fs' && a.op==='read')) {
    info.files.push(file(!edit?'read':a.op==='rm'?'delete':name==='edit'?'update':'unknown',take(a.file_path||a.path),cwd));
  }
  return info;
}
function outcome(c,d) {
  const meta=d.meta??{};
  const body=(c.shell || c.name==='job_output') ? (d.message?.content??[]).filter(b=>b.type==='text').slice(-2)
    .map(b=>take(b.text).slice(-640)).join('\n').trim() : '';
  const marker=body.match(/(?:^|\n)\[exit code: (-?\d+)\]\s*$/i);
  const exit=[meta.exitCode,meta.bash?.exitCode,meta.pwsh?.exitCode,meta.shell?.exitCode,marker?Number(marker[1]):null].find(Number.isInteger);
  const failed=!!(d.error||d.message?.isError||meta.stopped||(exit!=null && exit!==0)||
    /(?:^|\n)\[(?:sandbox: file access denied|timed out|stopped:|signal:|killed by signal)/i.test(body));
  const job=meta.jobId??body.match(/(?:^started background job |moved to background job )([\w:.-]+)\]?$/i)?.[1];
  return {failed,job:job?digest(job):null,exit,waiting:/still running|job is running|timed out waiting/i.test(body)};
}
export function workspace() {
  return {files:new Map(),jobs:new Set(),writes:0,revision:0,returned:0,checks:0,checkRev:-1,
    checkFailed:false,uncertain:false,overflow:false,searches:0,sources:0,inspections:0,delivery:false,
    duplicates:0,completedCalls:0,stepErrors:0,lastFail:null,failures:0,similar:0};
}
function record(w,f) {
  if (!f.key) {if(f.op!=='read') w.overflow=true;return;}
  const old=w.files.get(f.key);
  if (f.op==='read') {
    if (old?.op && old.op!=='delete' && !old.reviewed) {old.reviewed=true; w.returned++;}
    return;
  }
  if (!old && w.files.size>=cap) {w.overflow=true;return;}
  // Only DSH's explicit create metadata certifies creation. Patch headers alone are intent.
  const created=f.op==='create'||(old?.created===true && f.op!=='delete');
  w.files.set(f.key,{op:f.op,created,temp:f.temp || old?.temp===true,reviewed:false});
}
export function inventory(w) {
  let open=0,temp=0,own=0;
  for(const f of w.files.values()) {
    if (f.op==='delete') continue;
    if (!f.reviewed) open++;
    if (f.temp) {temp++; if(f.created) own++;}
  }
  return {open,temp,own,jobs:w.jobs.size,check:w.checkRev===w.revision && w.checkRev>=0};
}
export function finishCall(s,c,d,cwd) {
  const w=s.evidence;
  const {failed,job,waiting}=outcome(c,d);
  if (failed) {
    if (!w.stepErrors) {
      w.duplicates=w.lastFail?.sig===c.sig?w.duplicates+1:1;
      w.similar=w.lastFail?.name===c.name?w.similar+1:1;
      w.lastFail={name:c.name,sig:c.sig};
    }
    w.stepErrors++;
    if(c.edit || c.shell && !c.check) w.uncertain=true;
    if(c.check) {w.checkFailed=true;w.checkRev=-1;}
    return;
  }
  if (c.name==='timeline_tree'||c.name==='timeline_tasks') s.plan='timeline';
  if (c.name==='present') w.delivery=true;
  if (c.read) w.inspections++;
  if (searches.has(c.name)) {w.searches++;s.domains.add('research');}
  if (['web_fetch','research','scholar_fulltext'].includes(c.name)) {w.sources++;s.domains.add('research');}
  if (c.shell && (job || c.background)) {
    if (w.jobs.size<32) w.jobs.add(job??c.sig); else w.overflow=true;
    return;
  }
  if (c.job && (c.name==='job_kill' || (c.name==='job_output'&&!waiting))) w.jobs.delete(c.job);
  if (c.check) {w.checkRev=w.revision;w.checkFailed=false;w.checks++;}
  if (c.edit) {
    w.writes++;w.revision++;w.delivery=false;
    if(!c.files.length || c.overflow) w.overflow=true;
  }
  for (let f of c.files) {
    if (c.name==='write' && ['create','update'].includes(d.meta?.operation)) f={...f,op:d.meta.operation};
    if (f.label) s.domains.add(f.label);
    const canonical=take(d.meta?.path);
    record(w,canonical && c.files.length===1 && !f.key ? file(f.op,canonical,cwd) : f);
  }
  if(c.work) w.completedCalls++;
}
