/**
 * The pages of the live board: the drawing surface itself, the script that puts ink on it, what lies
 * over a panel and the close mark. Everything in them is made here; nothing of the model's is read as
 * markup or script.
 */

import { TEXT_FONT, liveColor } from './live-drawing.js'

/** The close mark is a round button in a square of this side, which is also what takes its press. */
export const CONTROL_SIZE = 20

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

/** Ink closer than this, in points, is one drawing: the letters of a word, the strokes of a sketch. */
const INK_JOIN = 24

/** The longest side, in pixels, of the copy a drawing's corner is looked for in. */
const MARK_COPY = 48

/** How hand text looks: each row this many letter sizes under the one before. */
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
 *
 * One drawing of ink is what is painted close together, kept as the small rectangles of its parts: a
 * ring around other drawings is not one with them, and `__eraseInk` wipes one drawing's parts and leaves
 * the rest. `__ink`, `__stopInk` and `__eraseInk` answer with the drawings there are, each as its number,
 * the rectangle around it, the rectangles of its parts and the point painted nearest its top left corner. What a command still has to draw of a drawing
 * that was erased does not come.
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
// Rectangles are left, top, right and bottom, in points. A drawing is {id,box,parts}. A long stroke adds
// part after part to one, so it is written into; a copy of the list that has to stay copies each.
let areas=[],drawn=0
// The commands whose ink the person erased, and the command an operation draws for.
const erased=new Set(),commandOf=(op)=>op.draft??op.finishes
const meets=(a,b,gap)=>a[0]<=b[2]+gap&&b[0]<=a[2]+gap&&a[1]<=b[3]+gap&&b[1]<=a[3]+gap
const span=(a,b)=>a?[Math.min(a[0],b[0]),Math.min(a[1],b[1]),Math.max(a[2],b[2]),Math.max(a[3],b[3])]:b
const around=(points,by)=>points.reduce((box,[x,y])=>span(box,[x-by,y-by,x+by,y+by]),undefined)
// The latest parts are looked at first: a stroke goes on from where it was.
const near=(a,part,gap)=>meets(a.box,part,gap)&&a.parts.findLast((p)=>meets(p,part,gap))!==undefined
const claim=(part)=>{const joined=areas.filter((a)=>near(a,part,${INK_JOIN}))
const into=joined.reduce((a,b)=>b.parts.length>a.parts.length?b:a,joined[0])??{id:++drawn,box:part,parts:[]}
for(const a of joined)if(a!==into){into.id=Math.min(into.id,a.id);into.box=span(into.box,a.box);for(const p of a.parts)into.parts.push(p)}
into.box=span(into.box,part);into.parts.push(part);into.mark=undefined
areas=areas.filter((a)=>!joined.includes(a));areas.push(into)}
// The point painted nearest to the top left corner of a drawing, which its close mark is placed from:
// looked for in a small copy of the drawing's own parts, the distance counted in shares of its sides.
const probeSheet=document.createElement('canvas')
probeSheet.width=probeSheet.height=${MARK_COPY}
const corner=(a)=>{
const r=window.devicePixelRatio||1
const left=Math.max(0,a.box[0]),top=Math.max(0,a.box[1]),wide=Math.min(innerWidth,a.box[2])-left,tall=Math.min(innerHeight,a.box[3])-top
if(!(wide>0&&tall>0))return
const w=Math.max(1,Math.min(${MARK_COPY},Math.round(wide*r))),h=Math.max(1,Math.min(${MARK_COPY},Math.round(tall*r)))
const g=probeSheet.getContext('2d',{willReadFrequently:true})
g.save()
g.clearRect(0,0,${MARK_COPY},${MARK_COPY})
g.imageSmoothingQuality='high'
g.beginPath()
for(const p of a.parts)g.rect((p[0]-left)*w/wide,(p[1]-top)*h/tall,(p[2]-p[0])*w/wide,(p[3]-p[1])*h/tall)
g.clip()
for(const id of ['marker','ink'])if(sheets[id])g.drawImage(sheets[id].canvas,left*r,top*r,wide*r,tall*r,0,0,w,h)
g.restore()
const dots=g.getImageData(0,0,w,h).data
let best,least=Infinity
for(let y=0;y<h;y++)for(let x=0;x<w;x++){if(!dots[(y*w+x)*4+3])continue
const u=(x+.5)/w,v=(y+.5)/h,far=u*u+v*v
if(far<least){least=far;best=[left+u*wide,top+v*tall]}}
return best}
// Looked for once for each shape a drawing takes: claiming a part and erasing ink ask for it again.
const report=()=>areas.map((a)=>[a.id,...a.box,a.parts,a.mark??=corner(a)])
// The pixels of a rectangle, on a canvas whose own units are points.
const dots=(a)=>{const r=window.devicePixelRatio||1,x=Math.max(0,Math.floor(a[0]*r)),y=Math.max(0,Math.floor(a[1]*r))
return [x,y,Math.max(1,Math.ceil(a[2]*r)-x),Math.max(1,Math.ceil(a[3]*r)-y)]}
const unpaint=(s,a)=>{s.save();s.setTransform(1,0,0,1,0,0);s.clearRect(...dots(a));s.restore()}
const blank=(a)=>['marker','ink'].every((id)=>{const s=sheets[id];if(!s)return true
const d=s.getImageData(...dots(a)).data
for(let i=3;i<d.length;i+=4)if(d[i])return false
return true})
const pen=(job,draw)=>{const erase=job.op.layer==='erase';for(const id of erase?['marker','ink']:[job.op.layer]){const s=sheet(id);s.save();s.globalCompositeOperation=erase?'destination-out':'source-over';s.strokeStyle=s.fillStyle=job.color;s.lineWidth=job.op.width;s.lineCap=s.lineJoin='round';s.beginPath();draw(s);s.restore()}}
const own=(job,points)=>{if(job.op.layer==='erase')return
const part=around(points,job.op.width/2+1),command=commandOf(job.op)
if(command!==undefined)part.of=command
claim(part)}
// A long stretch is claimed in pieces: one rectangle around a slanting line would take in all beside it.
const line=(job,a,b)=>{const pieces=Math.max(1,Math.ceil(Math.hypot(b[0]-a[0],b[1]-a[1])/${INK_JOIN}))
const on=(i)=>[a[0]+(b[0]-a[0])*i/pieces,a[1]+(b[1]-a[1])*i/pieces]
for(let i=0;i<pieces;i++)own(job,[on(i),on(i+1)])
pen(job,(s)=>{s.moveTo(a[0],a[1]);s.lineTo(b[0],b[1]);s.stroke()})}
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
let box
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
if(channels(color)[3]!==0)rows.forEach((row,i)=>{const m=s.measureText(row),base=y+ascent+i*size*${LINE_PITCH}
const left=Math.max(0,x-m.actualBoundingBoxLeft),right=Math.min(innerWidth,x+m.actualBoundingBoxRight)
const top=Math.max(0,base-m.actualBoundingBoxAscent),bottom=Math.min(innerHeight,base+m.actualBoundingBoxDescent)
if(right-left>=1&&bottom-top>=1)box=span(box,[left,top,right,bottom])})
if(box){
if(ground){
const wide=Math.max(...rows.map((row)=>s.measureText(row).width))+2*pad,tall=rows.length*size*${LINE_PITCH}+2*pad
const [r,g,b,a=1]=channels(ground),density=window.devicePixelRatio||1
const soft=size*${SHADOW_OFFSET + SHADOW_BLUR}
box=span(box,[x-pad-soft,y-pad-soft,x-pad+wide+soft,y-pad+tall+soft])
s.save()
s.globalAlpha=a;s.fillStyle='rgb('+r+','+g+','+b+')'
s.shadowColor='${SHADOW}';s.shadowOffsetY=size*${SHADOW_OFFSET}*density;s.shadowBlur=size*${SHADOW_BLUR}*density
s.beginPath();s.roundRect(x-pad,y-pad,wide,tall,rows.length>1?Math.min(wide/2,tall/2,size):Math.min(wide,tall)/2);s.fill()
s.restore()}
s.fillStyle=color
rows.forEach((row,i)=>s.fillText(row,x,y+ascent+i*size*${LINE_PITCH}))}
s.restore()
return box}
// The words still arriving have a canvas to themselves: one command's at a time.
let arriving
const wipe=()=>sheet('live').clearRect(0,0,innerWidth,innerHeight)
const drop=(key)=>{if(key===undefined||key!==arriving)return;arriving=undefined;wipe()}
const words=(op)=>{
if(!op.live){drop(op.key);kept=undefined;const box=write(sheet('ink'),op);if(box)claim(box);return}
arriving=op.key
wipe()
write(sheet('live'),op)}
// What the ink layers held before the strokes of a command still arriving, until something else is
// painted on them.
let kept
const keep=(key)=>{
if(kept?.key===key)return
kept={key,areas:areas.map((a)=>({...a,parts:a.parts.slice()})),copies:['marker','ink'].map((id)=>{const from=sheet(id).canvas,copy=document.createElement('canvas')
copy.width=from.width;copy.height=from.height
copy.getContext('2d').drawImage(from,0,0)
return [id,copy]})}}
const restore=(key)=>{
if(kept?.key!==key)return
for(const [id,copy] of kept.copies){const s=sheet(id);s.save();s.setTransform(1,0,0,1,0,0);s.globalCompositeOperation='copy';s.drawImage(copy,0,0);s.restore()}
areas=kept.areas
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
own(job,[job.from])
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
// What the eraser emptied is no drawing any more.
if(job.op.layer==='erase'){const reach=around(job.points,job.op.width/2+1)
areas=areas.flatMap((a)=>{if(!meets(a.box,reach,0))return [a]
const parts=a.parts.filter((p)=>!meets(p,reach,0)||!blank(p))
return parts.length?[{id:a.id,box:parts.reduce(span,undefined),parts}]:[]})}
job.done?.(report())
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
const ops=all.filter((op)=>op.kind!=='drop'&&!erased.has(commandOf(op)))
if(!ops.length)return done(report())
ops.forEach((op,i)=>jobs.push({op,done:i===ops.length-1?done:undefined}))
if(!timer){last=performance.now();timer=setTimeout(tick,16)}})
window.__stopInk=()=>{
clearTimeout(timer);timer=undefined
for(const job of jobs.splice(0))job.done?.(false)
kept=undefined
drop(arriving)
return report()}
window.__eraseInk=(id)=>{
const gone=areas.find((a)=>a.id===id)
if(!gone)return report()
areas=areas.filter((a)=>a!==gone)
for(const a of areas)a.mark=undefined
for(const part of gone.parts){
if(part.of!==undefined)erased.add(part.of)
for(const name of ['marker','ink'])if(sheets[name])unpaint(sheets[name],part)
if(kept)for(const [,copy] of kept.copies)unpaint(copy.getContext('2d'),part)}
if(kept){const parts=new Set(gone.parts);kept.areas=kept.areas.filter((a)=>!a.parts.some((p)=>parts.has(p)))}
// The rest of a drawing still being made does not come after all.
for(let i=jobs.length-1;i>=0;i--){const op=jobs[i].op,[x,y]=at(op.kind==='text'?op.at:op.points[0])
if(erased.has(commandOf(op))||near(gone,[x,y,x,y],${INK_JOIN}))jobs.splice(i,1)[0].done?.(report())}
return report()}
})()`

const controlPage = (body: string, style: string) =>
	`<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'"><style>
html,body{margin:0;width:100%;height:100%;overflow:hidden;user-select:none}
html{background:transparent}
body{background:rgba(127,127,127,.004);color-scheme:light dark}
${style}</style>${body}`

/**
 * What lies over a panel: all of it, to drag it by. The all but clear background is what takes the
 * press.
 */
export const CONTROLS_PAGE = controlPage('', 'html,body{cursor:grab}')

/** The close mark: a small x in the secondary text color on a round button, filling its window. */
const markPage = (title: string) =>
	controlPage(
		`<i title="${title}"><svg viewBox="0 0 10 10" width="10" height="10"><path d="M1.5 1.5l7 7M8.5 1.5l-7 7" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round"/></svg></i>`,
		'html,body{cursor:default}i{display:grid;place-items:center;width:100%;height:100%;border-radius:50%;box-sizing:border-box;border:1px solid light-dark(#0000001f,#ffffff2e);background:light-dark(#f6f6f8,#2a2c33);color:light-dark(#00000080,#ffffff8c)}svg{display:block}',
	)

/** The button that closes the panel the person's pointer is on, in a window of its own size. */
export const CLOSE_PAGE = markPage('Close panel')

/** The button that erases one drawing, in a window of its size that is there only while it is drawn. */
export const ERASE_PAGE = markPage('Erase this drawing')
