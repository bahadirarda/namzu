/**
 * The pages of the live board: the drawing surface itself, the script that puts ink on it, and the
 * two small controls of a panel. Everything in them is made here; nothing of the model's is read as
 * markup or script.
 */

import { TEXT_FONT, liveColor } from './live-drawing.js'

/** The close button is a square of this side, this far in from the panel's top left corner. */
export const CONTROL_SIZE = 20
export const CONTROL_INSET = 6

/**
 * From the bottom up: panels, the highlighter, shapes and labels, pen ink and written words, then
 * the words still arriving. `accent` is the person's own color.
 */
export function boardPage(accent: string): string {
	return `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'"><style>
:root{--accent:${accent}}
html,body{margin:0;width:100%;height:100%;overflow:hidden;background:transparent}
svg,canvas{position:fixed;left:0;top:0;width:100%;height:100%;color-scheme:light dark}
svg{display:block}
#marker{opacity:.4}
@media (prefers-reduced-motion:no-preference){svg>g{animation:appear 140ms ease-out backwards}.leaving{animation:leave 240ms ease-in forwards}}
@keyframes appear{from{opacity:0}}
@keyframes leave{to{opacity:0;filter:blur(8px);transform:translateY(6px)}}
</style><svg id="panels" xmlns="http://www.w3.org/2000/svg"></svg><canvas id="marker"></canvas><svg id="board" xmlns="http://www.w3.org/2000/svg"></svg><canvas id="ink"></canvas><canvas id="live"></canvas>`
}

/** Strokes grow point by point at their own speed; no command takes longer than this to draw. */
const LONGEST_STROKE_SECONDS = 4
/** With more than this waiting, the oldest are drawn at once, so that a long session keeps up. */
const MOST_WAITING = 32

/** How hand text looks draws it: each row this many letter sizes under the one before. */
const LINE_PITCH = 1.08
/** The room a background leaves around the words, and its soft shadow below, all in letter sizes. */
const GROUND_PAD = 0.45
const SHADOW_OFFSET = 0.09
const SHADOW_BLUR = 0.675
const SHADOW = 'rgba(0,0,0,.0915)'
/** The system's background and the text on it, for words that are given a background and no color. */
const SYSTEM_GROUND = 'light-dark(#ecececeb,#323232eb)'
const SYSTEM_TEXT = 'light-dark(#000000,#ffffff)'
/** Over a background lighter than this the letters are black, else white. */
const DARK_LETTERS_FROM = 0.179

/**
 * Puts ink on the canvases. Ink is painted once and kept only as pixels, so a long session is no
 * slower than a short one. `__ink` resolves once its operations are on the board. Hand text is painted
 * by one function, on a canvas of its own while it arrives and then on the ink, so that nothing moves
 * when it is finished.
 */
export const INK_SCRIPT = String.raw`(()=>{
if(window.__ink)return
const sheets={},jobs=[]
let timer,last
const sheet=(id)=>{let s=sheets[id];if(!s){const c=document.getElementById(id),r=window.devicePixelRatio||1;c.width=Math.ceil(innerWidth*r);c.height=Math.ceil(innerHeight*r);s=sheets[id]=c.getContext('2d');s.scale(r,r)}return s}
const probe=document.body.appendChild(document.createElement('i'))
probe.style.colorScheme='light dark'
const paint=(color)=>{probe.style.color='';probe.style.color=color;return getComputedStyle(probe).color}
const at=(p)=>[p[0]*innerWidth,p[1]*innerHeight]
const pen=(job,draw)=>{const erase=job.op.layer==='erase';for(const id of erase?['marker','ink']:[job.op.layer]){const s=sheet(id);s.save();s.globalCompositeOperation=erase?'destination-out':'source-over';s.strokeStyle=s.fillStyle=job.color;s.lineWidth=job.op.width;s.lineCap=s.lineJoin='round';s.beginPath();draw(s);s.restore()}}
const line=(job,a,b)=>pen(job,(s)=>{s.moveTo(a[0],a[1]);s.lineTo(b[0],b[1]);s.stroke()})
const FONT=${JSON.stringify(TEXT_FONT)}
const graphemes=new Intl.Segmenter(undefined,{granularity:'grapheme'})
const channels=(color)=>color.match(/[\d.]+/g).map(Number)
const lettersOn=(color)=>{const [r,g,b]=channels(color).map((c)=>c/255<=.04045?c/255/12.92:((c/255+.055)/1.055)**2.4);return .2126*r+.7152*g+.0722*b>${DARK_LETTERS_FROM}?'#000000':'#ffffff'}
// A paragraph runs the way its first letter does.
const rightToLeft=(text)=>/[\p{sc=Arab}\p{sc=Hebr}\p{sc=Syrc}\p{sc=Thaa}\p{sc=Nkoo}\p{sc=Adlm}]/u.test(/\p{L}/u.exec(text)?.[0]??'')
// Rows break between words, and inside a word only when it alone is too long for one.
const wrap=(s,text,room)=>{
const fits=(t)=>s.measureText(t.trimEnd()).width<=room
const rows=[]
let row=''
for(const word of text.match(/ *[^ \u3000]+[ \u3000]*|[ \u3000]+/gu)??[]){
if(fits(row+word)){row+=word;continue}
if(row){rows.push(row.trimEnd());row=''}
if(fits(word)){row=word;continue}
for(const {segment} of graphemes.segment(word)){
if(row&&!fits(row+segment)){rows.push(row.trimEnd());row=''}
row+=segment}}
if(row.trim())rows.push(row.trimEnd())
return rows}
const write=(s,op)=>{
// Half of a character's two units is not drawn, whether or not the other half is still to come.
const text=op.text.replace(/\p{Cs}/gu,'')
const [x,y]=at(op.at),size=op.size
s.save()
s.font=size+'px '+FONT
s.direction=rightToLeft(text)?'rtl':'ltr'
s.textAlign='left';s.textBaseline='alphabetic'
const system=op.background==='system'
const ground=op.background===undefined?undefined:paint(system?'${SYSTEM_GROUND}':op.background)
const color=paint(op.color??(system?'${SYSTEM_TEXT}':ground?lettersOn(ground):'${liveColor('primary')}'))
const pad=ground?size*${GROUND_PAD}:0
const rows=wrap(s,text,innerWidth-x-pad)
const ascent=s.measureText('x').fontBoundingBoxAscent
// Words with nothing to see on the screen put nothing there, not even their background: no letter has
// ink, or all of it lies past an edge.
const seen=channels(color)[3]!==0&&rows.some((row,i)=>{const m=s.measureText(row),base=y+ascent+i*size*${LINE_PITCH}
const left=Math.max(0,x-m.actualBoundingBoxLeft),right=Math.min(innerWidth,x+m.actualBoundingBoxRight)
const top=Math.max(0,base-m.actualBoundingBoxAscent),bottom=Math.min(innerHeight,base+m.actualBoundingBoxDescent)
return right-left>=1&&bottom-top>=1})
if(seen){
if(ground){
const wide=Math.max(...rows.map((row)=>s.measureText(row).width))+2*pad,tall=rows.length*size*${LINE_PITCH}+2*pad
const [r,g,b,a=1]=channels(ground),dots=window.devicePixelRatio||1
s.save()
s.globalAlpha=a;s.fillStyle='rgb('+r+','+g+','+b+')'
s.shadowColor='${SHADOW}';s.shadowOffsetY=size*${SHADOW_OFFSET}*dots;s.shadowBlur=size*${SHADOW_BLUR}*dots
s.beginPath();s.roundRect(x-pad,y-pad,wide,tall,rows.length>1?Math.min(wide/2,tall/2,size):Math.min(wide,tall)/2);s.fill()
s.restore()}
s.fillStyle=color
rows.forEach((row,i)=>s.fillText(row,x,y+ascent+i*size*${LINE_PITCH}))}
s.restore()}
// The words still arriving have a canvas to themselves: one command's at a time.
let arriving
const wipe=()=>sheet('live').clearRect(0,0,innerWidth,innerHeight)
const drop=(key)=>{if(key===undefined||key!==arriving)return;arriving=undefined;wipe()}
const words=(op)=>{
if(!op.live){drop(op.key);kept=undefined;write(sheet('ink'),op);return}
arriving=op.key
wipe()
write(sheet('live'),op)}
// What the ink layers held before the strokes of a command still arriving, until something else is
// painted on them.
let kept
const keep=(key)=>{
if(kept?.key===key)return
kept={key,copies:['marker','ink'].map((id)=>{const from=sheet(id).canvas,copy=document.createElement('canvas')
copy.width=from.width;copy.height=from.height
copy.getContext('2d').drawImage(from,0,0)
return [id,copy]})}}
const restore=(key)=>{
if(kept?.key!==key)return
for(const [id,copy] of kept.copies){const s=sheet(id);s.save();s.setTransform(1,0,0,1,0,0);s.globalCompositeOperation='copy';s.drawImage(copy,0,0);s.restore()}
kept=undefined}
const start=(job)=>{
const op=job.op
if(op.draft===undefined)kept=undefined
else keep(op.draft)
job.points=op.points.map(at)
let length=0
for(let i=1;i<job.points.length;i++)length+=Math.hypot(job.points[i][0]-job.points[i-1][0],job.points[i][1]-job.points[i-1][1])
job.speed=Math.max(op.speed,length/${LONGEST_STROKE_SECONDS})
job.color=op.layer==='erase'?'#000000':paint(op.color)
job.from=job.points[0]
job.next=1
pen(job,(s)=>{s.arc(job.from[0],job.from[1],op.width/2,0,7);s.fill()})}
const step=(job,seconds)=>{
if(job.op.kind==='text'){words(job.op);return seconds}
if(!job.points)start(job)
let room=job.speed*seconds
while(job.next<job.points.length){
const from=job.from,to=job.points[job.next],far=Math.hypot(to[0]-from[0],to[1]-from[1])
if(far>room){if(!(room>0))return 0;const t=room/far,mid=[from[0]+(to[0]-from[0])*t,from[1]+(to[1]-from[1])*t];line(job,from,mid);job.from=mid;return 0}
line(job,from,to);job.from=to;job.next++;room-=far}
return room/job.speed}
const tick=()=>{
timer=undefined
const now=performance.now()
let seconds=Math.min((now-last)/1000,.05)
last=now
while(jobs.length){
const job=jobs[0]
const left=step(job,jobs.length>${MOST_WAITING}?Infinity:seconds)
if(job.points&&job.next<job.points.length)break
jobs.shift()
job.done?.(true)
if(left!==Infinity)seconds=left}
if(jobs.length)timer=setTimeout(tick,16)}
// What is taken back is taken at once, also what still waits its turn: behind a long stroke words
// would otherwise be written after they were refused.
const unwrite=(key)=>{
for(let i=jobs.length-1;i>=0;i--){const op=jobs[i].op;if(op.draft===key||(op.kind==='text'&&op.key===key))jobs.splice(i,1)[0].done?.(false)}
restore(key)
drop(key)}
window.__ink=(all)=>new Promise((done)=>{
for(const op of all)if(op.kind==='drop')unwrite(op.key)
const ops=all.filter((op)=>op.kind!=='drop')
if(!ops.length)return done(true)
ops.forEach((op,i)=>jobs.push({op,done:i===ops.length-1?done:undefined}))
if(!timer){last=performance.now();timer=setTimeout(tick,16)}})
window.__stopInk=()=>{
clearTimeout(timer);timer=undefined
for(const job of jobs.splice(0))job.done?.(false)
kept=undefined
drop(arriving)}
})()`

/**
 * What lies over a panel: its close button, drawn while the person's pointer is on it, and the rest
 * of it to drag it by. The all but clear background is what takes the press.
 */
export const CONTROLS_PAGE = `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'"><style>
html,body{margin:0;width:100%;height:100%;overflow:hidden;user-select:none;cursor:grab}
html{background:transparent}
body{background:rgba(127,127,127,.004);color-scheme:light dark}
i{position:fixed;left:max(0px,min(${CONTROL_INSET}px,calc(100vw - ${CONTROL_SIZE}px)));top:max(0px,min(${CONTROL_INSET}px,calc(100vh - ${CONTROL_SIZE}px)));cursor:default;width:min(${CONTROL_SIZE}px,100vmin);height:min(${CONTROL_SIZE}px,100vmin);border-radius:50%;box-sizing:border-box;border:1px solid light-dark(#0000001f,#ffffff2e);background:light-dark(#f6f6f8,#2a2c33);color:light-dark(#000000d9,#ffffffd9);font:normal 13px/17px system-ui,sans-serif;text-align:center;visibility:hidden}
</style><i title="Close panel">&#215;</i>`
