import { brandName, brandWords } from './brand.js'
import type { PillView } from './working-pill.js'

/**
 * The page the working pill shows. It draws what the main process sends and reports button presses;
 * it keeps only the current view and its transitions. Labels are always inserted as plain text.
 */
export const PILL_WIDTH = 360
export const PILL_COLLAPSED_HEIGHT = 102
export const PILL_APPROVAL_HEIGHT = 252
/** A card that offers "Always allow" says what that gives, and is taller so that it is read. */
export const PILL_LASTING_HEIGHT = 320

/** Text for a place in the page: markup-safe, and safe inside a single-quoted script string. */
const forHtml = (text: string): string =>
	text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const forScript = (text: string): string =>
	text
		.replace(/\\/g, '\\\\')
		.replace(/'/g, "\\'")
		.replace(/</g, '\\u003c')
		.replace(/[\r\n\u2028\u2029]/g, ' ')

/** The six rounded lobes carry the same stepped initial as the app icon.
 * A renamed app gets its own initial. The artwork loads no fonts or images. */
function workMark(name: string): string {
	const initial =
		name === 'Namzu'
			? '<path d="M21 21h5.5v5.5H32V32h5.5V21H43v22h-5.5v-5.5H32V32h-5.5v11H21Z"/>'
			: `<text x="32" y="40" text-anchor="middle" font-size="23" font-weight="800">${forHtml(Array.from(name.trim())[0]?.toUpperCase() ?? '')}</text>`
	return `<svg class="mark" viewBox="0 0 64 64" aria-hidden="true" focusable="false">
<defs>
  <path id="petals" d="M32 2C37.5 2 41.7 5.2 43.7 10.1C49 9.8 54 12.2 56.7 17C59.5 21.8 59 27.7 56 32C59 36.3 59.5 42.2 56.7 47C54 51.8 49 54.2 43.7 53.9C41.7 58.8 37.5 62 32 62C26.5 62 22.3 58.8 20.3 53.9C15 54.2 10 51.8 7.3 47C4.5 42.2 5 36.3 8 32C5 27.7 4.5 21.8 7.3 17C10 12.2 15 9.8 20.3 10.1C22.3 5.2 26.5 2 32 2Z"/>
  <linearGradient id="glass" x1="25%" y1="0%" x2="65%" y2="100%">
    <stop stop-color="var(--light)"/><stop offset=".44" stop-color="var(--mid)"/><stop offset="1" stop-color="var(--deep)"/>
  </linearGradient>
  <linearGradient id="rim" x2="0%" y2="100%">
    <stop stop-color="#fff" stop-opacity=".96"/><stop offset=".6" stop-color="#fff" stop-opacity=".32"/><stop offset="1" stop-color="#fff" stop-opacity=".69"/>
  </linearGradient>
  <filter id="soft"><feGaussianBlur stdDeviation="2.2"/></filter>
</defs>
<use href="#petals" fill="url(#glass)" stroke="url(#rim)" stroke-width="1.4"/>
<use href="#petals" transform="translate(3.2 3.2) scale(.9)" fill="none" stroke="url(#rim)" stroke-width="3" opacity=".74" filter="url(#soft)"/>
<g fill="var(--ink)">${initial}</g>
</svg>`
}

/** The page. The product name is the brand's, or Namzu. */
export function pillPage(name: string = brandName()): string {
	return `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'">
<title>${forHtml(name)} working</title>
<style>
:root {
  color-scheme:dark;
  --light:#c5ffe1; --mid:#65f5a0; --deep:#18baa6; --ink:#094634;
  --line:#ffffff26; --fg:#f4f5f6; --subtle:#c3c6cc;
}
:root[data-state="waiting"] {
  --light:#d2f4ff; --mid:#85c4ff; --deep:#657dee; --ink:#16396e;
}
:root[data-state="approval"] {
  --light:#fff5c8; --mid:#ffd178; --deep:#f48a42; --ink:#663a0f;
}
* {box-sizing:border-box}
html,body {margin:0;background:transparent;overflow:hidden}
body {
  display:flex;flex-direction:column;align-items:center;padding:4px 8px 8px;
  font:13px/1.4 system-ui,-apple-system,"Segoe UI",sans-serif;
  color:var(--fg);user-select:none;
}
.mark {
  width:56px;height:56px;margin-bottom:-8px;z-index:1;pointer-events:none;
  filter:drop-shadow(0 2px 2px #0003) drop-shadow(0 1px 4px #0002);
}
.pill {
  width:fit-content;min-width:min(144px,100%);max-width:100%;
  background:linear-gradient(#2a2b2efc,#1e1f22fc);
  border:1px solid #ffffff38;border-radius:22px;
  box-shadow:inset 0 1px #ffffff09,0 2px 6px #0004,0 1px 2px #0003;
}
.row {display:flex;align-items:center;gap:8px;height:38px;padding:2px 4px 0 15px}
.status {min-width:0;flex:auto;display:flex;align-items:center;gap:7px;font-weight:550}
.app,.step {min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;unicode-bidi:plaintext}
.app {max-width:42vw;font-weight:650}
.divider {width:3px;height:3px;background:#94979d;flex:none;border-radius:50%}
.step {color:var(--subtle)}
.sr {position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
button {
  font:inherit;font-weight:600;color:inherit;background:#ffffff0d;border:1px solid var(--line);
  border-radius:10px;padding:6px 12px;cursor:pointer;
}
button:hover {background:#ffffff20}
button:focus-visible {outline:2px solid var(--light);outline-offset:1px}
.stop {display:grid;place-items:center;width:32px;height:32px;padding:0;border:0;background:none;flex:none;border-radius:50%}
.stop::before,.stop::after {content:"";grid-area:1/1}
.stop::before {background:#fff;border-radius:50%;width:21px;height:21px}
.stop::after {background:#242528;border-radius:2px;width:8px;height:8px}
.stop:hover {background:none}
.stop:hover::before {background:#ffc3bc}
:root[data-state="waiting"] .step {color:#c0d8f6}
:root[data-state="approval"] .pill {width:100%;border-radius:20px}
:root[data-state="approval"] .step {color:var(--mid)}
.ask {padding:0 12px 12px}
.copy {
  border-top:1px solid var(--line);padding-top:10px;max-height:calc(100vh - 162px);
  display:flex;flex-direction:column;overflow-wrap:anywhere;
}
.question {overflow:auto}
::-webkit-scrollbar {width:6px}
::-webkit-scrollbar-thumb {background:color-mix(in srgb,var(--fg) 35%,transparent);border-radius:3px}
.q {font-weight:600;font-size:14px}
.d {color:var(--subtle);margin-top:4px}
.w {color:#ffcf82;margin-top:4px;max-height:40px;overflow:auto;flex:none}
.btns {display:flex;flex-wrap:wrap;gap:6px;margin-top:12px;justify-content:flex-end}
.allow {background:#85f7ad;color:#0c2e1a;border-color:transparent}
.allow:hover {background:#a9ffc6}
.deny {margin-right:auto}
/* Four answers have to stay on one line: the window's height is fixed. */
.btns:has(#always:not([hidden])) button {padding-inline:8px}
[hidden] {display:none!important}
@media (prefers-reduced-motion: no-preference) {
  @keyframes arrive {from {opacity:.55;transform:translateY(-3px) scale(.94)}}
  :root[data-state] .mark {animation:arrive 180ms ease-out;transition:transform 180ms ease-out}
  :root[data-state="waiting"] .mark {transform:scale(.96)}
  .mark stop {transition:stop-color 180ms ease-out}
  .mark g {transition:fill 180ms ease-out}
  .step {transition:color 150ms ease-out}
  .stop::before {transition:transform 100ms ease-out,background-color 100ms ease-out}
  .stop:active::before {transform:scale(.91)}
  :root[data-state="approval"] .copy {animation:show-question 140ms ease-out}
  @keyframes show-question {from {opacity:.7;transform:translateY(-2px)}}
}
@media(max-height:226px) {
  :root[data-state="approval"] .mark {display:none}
  .copy {max-height:calc(100vh - 114px)}
}
@media(max-width:320px) { .btns button {padding:6px 7px;font-size:12px} }
</style></head>
<body>
${workMark(name)}
<div class="pill" id="pill">
<div class="row">
  <div class="status" id="status" role="status" aria-live="polite" aria-atomic="true">
    <span id="title" class="sr"></span>
    <span id="app" class="app" aria-hidden="true"></span>
    <span class="divider" aria-hidden="true"></span>
    <span id="step" class="step"></span>
  </div>
  <button class="stop" id="stop" type="button" aria-label="Stop ${forHtml(name)}" title="Stop ${forHtml(name)}"></button>
</div>
<div class="ask" id="ask" hidden role="group" aria-labelledby="q" aria-describedby="d w">
  <div class="copy">
    <div class="question" id="copy"><div class="q" id="q"></div><div class="d" id="d"></div></div>
    <div class="w" id="w"></div>
  </div>
  <div class="btns">
    <button class="deny" id="deny" type="button">Deny</button>
    <button id="once" type="button">Allow once</button>
    <button id="always" type="button" title="Allow in every conversation, until you remove it in Settings">Always allow</button>
    <button class="allow" id="allow" type="button">Allow</button>
  </div>
</div>
</div>
<script>
const $=(id)=>document.getElementById(id);
const shell=$('pill');
const reduced=window.matchMedia?.('(prefers-reduced-motion: reduce)');
let view=null, resize, reveal;
const settle=()=>{resize?.cancel();reveal?.cancel()};
reduced?.addEventListener('change',settle);
window.pill.onFlags((f)=>{document.documentElement.dataset.captureExcluded=String(!!(f&&f.captureExcluded));document.documentElement.dataset.captureEffective=String(!!(f&&f.captureEffective));document.documentElement.dataset.focusable=String(!!(f&&f.focusable))});
window.pill.onView((v)=>{
  const a=v.approval;
  const state=a?'approval':v.waiting?'waiting':'working';
  const app=v.app==='your computer'?'${forScript(name)}':v.app;
  const step=state==='waiting'?'Thinking':v.step;
  const appChanged=$('app').textContent!==app;
  const stepChanged=$('step').textContent!==step;
  const changed=appChanged||stepChanged||document.documentElement.dataset.state!==state;
  const animate=changed&&reduced?.matches===false&&typeof shell.animate==='function';
  // Read the width in flight before cancelling, so a fast sequence continues from what was visible.
  const before=animate&&view&&!a?shell.getBoundingClientRect().width:0;
  if(changed)settle();
  if(a?.requestId!==view?.approval?.requestId){$('copy').scrollTop=0;$('w').scrollTop=0}
  if(view?.app!==v.app)$('title').textContent='${forScript(name)} is using '+v.app;
  if(appChanged)$('app').textContent=app;
  if(stepChanged)$('step').textContent=step;
  shell.title=$('title').textContent+' · '+v.step;
  view=v;
  document.documentElement.dataset.state=state;
  $('ask').hidden=!a;
  if(a){
    $('q').textContent=a.title;
    $('d').textContent=a.detail||'';$('d').hidden=!a.detail;
    $('w').textContent=a.warning||'';$('w').hidden=!a.warning;
    $('once').hidden=!a.choices.includes('once');
    $('always').hidden=!a.choices.includes('always');
  }
  document.documentElement.dataset.mode=a?'approval':'working';
  if(!animate)return;
  // Questions open at full width immediately, keeping every answer button stationary.
  if(!a){
    const width=shell.getBoundingClientRect().width;
    const from=before||width-12;
    if(Math.abs(width-from)>1)resize=shell.animate(
      {width:[from+'px',width+'px']},{duration:165,easing:'cubic-bezier(.2,.8,.3,1)'});
  }
  reveal=$(appChanged?'status':'step').animate(
    {opacity:[.62,1],transform:['translateY(2px)','translateY(0)']},{duration:125,easing:'ease-out'});
});
$('stop').addEventListener('click',()=>{if(view)window.pill.act({type:'stop',sessionId:view.sessionId})});
for(const choice of ['allow','once','always','deny'])$(choice).addEventListener('click',()=>{if(view&&view.approval)window.pill.act({type:'answer',requestId:view.approval.requestId,choice})});
</script></body></html>`
}

/** The question, what it is about and its warning say the brand's name; the step and the application are what was seen, so they stay. */
export function brandPillView(view: PillView): PillView {
	const ask = view.approval
	if (!ask) return view
	return {
		...view,
		approval: {
			...ask,
			title: brandWords(ask.title),
			...(ask.detail === undefined ? {} : { detail: brandWords(ask.detail) }),
			...(ask.warning === undefined ? {} : { warning: brandWords(ask.warning) }),
		},
	}
}
