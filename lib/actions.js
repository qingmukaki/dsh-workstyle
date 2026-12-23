// Classify *direct* actions only. No command execution, no assumptions about the
// meaning of prose, scripts, wrappers or an approval for an earlier invocation.
const shells=new Set(['bash','shell','pwsh','powershell','phone_sh']);
const paidSearch=new Set(['openai','gemini','claude']);
const devices=new Set(['phone_sh','phone_status','vscreen_list','vscreen_app','vscreen_shot','vscreen_ensure','phone_open','phone_screenshot','phone_watch']);
const visuals=new Set(['vscreen_app','vscreen_shot','phone_screenshot','phone_watch']);
const settingsAction=/^settings\s+(get|put|delete)\s+(global|system|secure)\s+([\w.:-]+)\b/i;
const installer=/^(?:(?:npm|yarn|pnpm|bun)\s+(?:i|add|install|ci)|(?:apt(?:-get)?|pip[\d.]*|pkg|gem)\s+install|python[\d.]*\s+-m\s+pip\s+install)\b/i;

export function classify(name,a={}) {
  a=a??{};
  const flags={device:devices.has(name),visual:visuals.has(name),settings:false,stop:false,power:false,
    install:name==='plugin_manager'&&a.action==='install_bundle',
    paid:['model_health_check','model_repair'].includes(name) ||
      name==='advanced_search'&&paidSearch.has(a.engine) ||
      ['multi_search','free_search_test'].includes(name)&&Array.isArray(a.engines)&&a.engines.some(x=>paidSearch.has(x)),
    probes:[]};
  if(!shells.has(name)) return flags;
  const raw=name==='phone_sh'?a.cmd:a.command;
  if(typeof raw!=='string') return flags;
  // Ignore quoted literals and here-doc bodies. This is a narrow UX hint, not a shell parser.
  const source=raw.slice(0,16384).split(/<<-?\s*['"]?\w+['"]?\s*\n/,1)[0];
  const command=source
    .replace(/'[^']*'|"(?:\\.|[^"\\])*"/g,'_');
  for(const segment of command.split(/(?:&&|\|\||[;|\n])/)) {
    const cmd=segment.trim().replace(/^(?:adb\s+shell\s+|\/system\/bin\/)/,'');
    if(!cmd) continue;
    if(installer.test(cmd)) flags.install=true;
    if(/^am\s+force-stop\b/i.test(cmd)) flags.stop=true;
    if(/^input\s+(?:-d\s+\d+\s+)?keyevent\s+(?:KEYCODE_)?(?:POWER|WAKEUP|SLEEP|26|223|224)\b/i.test(cmd)) flags.power=true;
    if(/^(?:am\s+start\b.*(?:https?:\/\/|file:\/\/|browser|chrome)|(?:chromium|chrome|firefox|playwright|google-chrome)(?:\s|$))/i.test(cmd)) flags.visual=true;
    const m=settingsAction.exec(cmd);
    if(m) {
      if(m[1]!=='get') flags.settings=true;
      flags.probes.push({key:m[2]+':'+m[3],read:m[1]==='get',first:source.trimStart().startsWith(segment.trim())});
    }
    if(/^svc\s+power\s+stayon\b/i.test(cmd)) {
      flags.settings=true;
      flags.probes.push({key:'global:stay_on_while_plugged_in',read:false});
    }
    if(/^(?:setprop\s|wm\s+(?:size|density)\s+\S|pm\s+(?:enable|disable|disable-user|grant|revoke)\s)/i.test(cmd)) flags.settings=true;
  }
  // A final labeled readback is distinguishable in mixed command output.
  const labeled=/(?:^|[;\n])\s*echo\s+"([a-zA-Z_]+)=\$\(settings get (global|system|secure) ([\w.:-]+)\)"\s*(?:;[^\n]*|$)/.exec(source);
  if(labeled&&!/(?:settings\s+(?:put|delete)|svc\s+power)/.test(labeled[0]))
    flags.probes.push({key:labeled[2]+':'+labeled[3],read:true,label:labeled[1]});
  return flags;
}

export function approval(name,args) {
  const f=classify(name,args);
  const reasons=[];
  if(f.settings) reasons.push(['更改设备设置','change device settings']);
  if(f.stop) reasons.push(['强制停止应用','force-stop an app']);
  if(f.power) reasons.push(['改变屏幕电源状态','change screen power state']);
  if(f.paid) reasons.push(['可能额外消耗付费额度','possibly incur additional charges']);
  if(!reasons.length) return;
  const zh=`Workstyle：本次操作涉及${reasons.map(x=>x[0]).join('、')}。仅在符合任务范围时批准这一次。`;
  const en=`Workstyle: this call may ${reasons.map(x=>x[1]).join(', ')}. Approve once only if in scope.`;
  return {kind:'ask',reason:en,displayReason:{en,zh,'zh-CN':zh}};
}
