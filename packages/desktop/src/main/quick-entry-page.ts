import { MAX_FILE_BYTES } from '../shared/attachment-limits.js'
import type { WindowAppearance } from '../shared/protocol.js'
import { brandName } from './brand.js'
import { QUICK_ENTRY_MAX_LENGTH } from './pending-entries.js'

/** Where the Quick Entry box's script talks to main: the preload exposes these calls. */
export const QUICK_ENTRY_SUBMIT = 'namzu:quick-entry-submit'
export const QUICK_ENTRY_CANCEL = 'namzu:quick-entry-cancel'
export const QUICK_ENTRY_CAPTURE = 'namzu:quick-entry-capture'

/** The size of the box as it opens, and how tall its words and files may make it. */
export const QUICK_ENTRY_SIZE = { width: 560, height: 84 } as const
export const QUICK_ENTRY_MAX_HEIGHT = 420

/** The app's own colours (theme.css `:root` and `.dark`) for the two looks the box can wear. */
const PALETTE: Readonly<
	Record<WindowAppearance, { bg: string; fg: string; line: string; hint: string; problem: string }>
> = {
	light: { bg: '#ffffff', fg: '#27272a', line: '#e4e4e7', hint: '#71717b', problem: '#b42318' },
	dark: { bg: '#181818', fg: '#f5f5f5', line: '#3a3a3a', hint: '#979797', problem: '#ff8a80' },
}

export interface QuickEntryLook {
	/**
	 * The look the main window has now, light or dark: the choice already resolved, so System is
	 * what the device says. Dark until a window has said otherwise, as the app itself starts.
	 */
	appearance?: WindowAppearance
	/** The app's own face as a data address, so the box reads in the same font as the window. */
	fontData?: string
}

const htmlText = (text: string): string =>
	text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

/**
 * The box's own script. It keeps the words and files while the box is out of sight; Escape is what
 * discards them. A file it cannot hand over stays as a marked chip and holds the send, so a message
 * never goes with less than the person brought.
 */
const SCRIPT = `
const LIMIT=${QUICK_ENTRY_MAX_LENGTH},FILE_LIMIT=${MAX_FILE_BYTES}
const line=document.getElementById('line'),list=document.getElementById('files')
const problem=document.getElementById('problem'),where=document.getElementById('where')
let files=[],destination,current,sending,generation=0
// An Enter that waits for a file is for what it was pressed on: a change here ends it, and the box
// says so until Enter is pressed again or nothing is left, as the message box does.
const NOT_SENT='Not sent: this changed while a file was still being read. Press Enter to send it.'
let unsent=false
const touched=()=>{
 if(sending&&sending.handed)sending.changed=true
 else if(sending){sending=undefined;unsent=true;say(NOT_SENT)}
}
const offers=document.getElementById('offers'),front=document.getElementById('front'),shot=document.getElementById('shot')
const permission=document.getElementById('permission')
let taking=false
// Whether the "/name" the words start with was typed here, which is what lets it run as a command
// (the message box's rule), and which stretches were pasted or dropped instead of typed.
let own=false,before='',from=0,pasted=[]
const head=(text)=>{const found=/^\\/\\S+/.exec(text);return found?found[0]:''}
const edited=(type)=>{
 const after=line.value,was=head(before),now=head(after),start=Math.min(from,line.selectionStart)
 own=!!now&&(now===was&&start>=was.length?own
  :/^(insertFrom|history)/.test(type)?false
  :type.startsWith('delete')?own&&!!was&&start+before.length-after.length<=was.length
  :own||!was)
 before=after;from=line.selectionStart
}
const say=(text)=>{problem.textContent=text||'';problem.hidden=!text}
const grow=()=>{line.style.height='auto';line.style.height=Math.min(line.scrollHeight,176)+'px'}
const empty=()=>!line.value.trim()&&!files.length
// What the box says once what it spoke of may be gone.
const settle=()=>{if(empty())unsent=false;if(!files.some((file)=>file.problem))say(unsent?NOT_SENT:'')}
window.holdsNothing=empty
window.destinationId=()=>destination&&destination.id
const showWhere=()=>{where.textContent=destination?destination.label:''}
window.showDestination=(next)=>{
 current=next
 if(empty()||!destination){destination=next;showWhere()}
 line.focus()
}
const draw=()=>{
 list.textContent='';list.hidden=!files.length
 for(const file of files){
  const chip=document.createElement('li'),name=document.createElement('span'),remove=document.createElement('button')
  name.textContent=file.name;name.title=file.problem||file.name
  if(file.problem)chip.className='failed'
  remove.type='button';remove.textContent='\\u00d7';remove.setAttribute('aria-label','Remove '+file.name)
  remove.onclick=()=>{touched();files=files.filter((other)=>other!==file);settle();draw();line.focus()}
  chip.append(name,remove);list.append(chip)
 }
}
const add=(picked)=>{
 touched()
 for(const source of picked){
  const file={name:source.name||'Pasted file'}
  // Where it lies, if it lies anywhere. Only main knows whether the conversation reaches that
  // place, so what cannot be copied is left for it to name by path or refuse.
  try{file.path=window.quickEntry.pathOf?.(source)||undefined}catch{}
  files.push(file)
  if(source.size>FILE_LIMIT){
   if(file.path){file.large=true;continue}
   file.problem=file.name+' is too large. Remove it to send.';say(file.problem);continue
  }
  file.ready=source.arrayBuffer().then((bytes)=>{
   if(!bytes.byteLength)throw new Error('empty')
   file.bytes=new Uint8Array(bytes)
  }).catch(()=>{
   if(file.path){file.unreadable=true;return}
   file.problem=file.name+' couldn\\u2019t be read. Remove it to send.';say(file.problem);draw()
  })
 }
 draw()
}
const takeText=(event,text)=>{
 if(line.value.length-(line.selectionEnd-line.selectionStart)+text.length<=LIMIT){
  if(text)pasted.push(text.replace(/\\r\\n?/g,'\\n'))
  return
 }
 event.preventDefault()
 add([new File([text],'pasted-text.txt',{type:'text/plain'})])
}
const reset=()=>{generation++;files=[];line.value='';own=false;before='';pasted=[];sending=undefined;unsent=false;permission.hidden=true;say('');draw();grow();destination=current;showWhere()}
// What can be pictured: an area or a screen, and the window in front where it has a name.
let offered
window.showCapture=(what)=>{
 offered=what&&what.window
 offers.hidden=!what
 front.hidden=!(what&&what.window)
 if(what&&what.window){front.textContent='Screenshot of '+what.window;front.title=front.textContent}
}
const take=async(kind,app)=>{
 if(taking||sending)return
 taking=true;permission.hidden=true;say('')
 const at=generation
 try{
  const answer=await window.quickEntry.capture(kind,app)
  if(at!==generation)return
  if(answer.permission){permission.hidden=false;return}
  if(answer.problem){say(answer.problem);return}
  if(answer.bytes){touched();files.push({name:answer.name,bytes:answer.bytes});draw()}
 }catch{say('The screenshot couldn\u2019t be taken.')}
 finally{taking=false;line.focus()}
}
front.onclick=()=>take('window',offered)
shot.onclick=()=>take('area')
document.getElementById('allow').onclick=()=>{permission.hidden=true;window.quickEntry.capture('settings');line.focus()}
document.getElementById('later').onclick=()=>{permission.hidden=true;line.focus()}
const submit=async()=>{
 if(sending||taking||empty())return
 const mine=sending={}
 unsent=false;settle()
 const words=line.value,brought=[...files],command=own,ranges=[...pasted],to=destination
 try{
  await Promise.all(brought.map((file)=>file.ready))
  // Changed since: it goes with the next Enter.
  if(sending!==mine)return
  const failed=brought.find((file)=>file.problem)
  if(failed){say(failed.problem);return}
  const entry={text:words,files:brought.map((file)=>{
   const brought={name:file.name,bytes:file.bytes||new Uint8Array()}
   if(file.path){brought.path=file.path;if(file.large)brought.large=true;if(file.unreadable)brought.unreadable=true}
   return brought
  })}
  if(command)entry.typedCommand=true
  if(ranges.length)entry.pasted=ranges
  if(to&&to.id!==undefined)entry.projectId=to.id
  mine.handed=true
  const answer=await window.quickEntry.submit(entry)
  if(sending!==mine)return
  if(answer&&answer.problem){
   if(answer.destination){destination=current=answer.destination;showWhere()}
   say(answer.problem);return
  }
  // What was sent leaves the box. What came in on its way is not thrown away with it.
  if(mine.changed){
   files=files.filter((file)=>!brought.includes(file));pasted=pasted.slice(ranges.length)
   if(line.value.startsWith(words)){line.value=line.value.slice(words.length).trimStart();own=false;before=line.value}
   draw();grow()
  }
  if(!mine.changed||empty())reset()
 }catch{say('This couldn\\u2019t be sent. Your words are kept. Try again.')}
 finally{if(sending===mine)sending=undefined}
}
line.addEventListener('beforeinput',()=>{from=line.selectionStart})
line.addEventListener('input',(event)=>{touched();edited(event.inputType||'');settle();grow()})
line.addEventListener('paste',(event)=>{
 const brought=Array.from(event.clipboardData.files)
 const text=event.clipboardData.getData('text/plain').replace(/\\r\\n?/g,'\\n')
 // Text wins, as in the message box: office and web copies add a picture of it. A copied file
 // carries only its own name as text, which is not words to keep.
 const names=brought.map((file)=>file.name)
 if(brought.length&&(!text||text.split('\\n').every((row)=>names.includes(row)))){event.preventDefault();add(brought);return}
 takeText(event,text)
})
addEventListener('dragover',(event)=>{event.preventDefault()})
addEventListener('drop',(event)=>{
 const brought=Array.from(event.dataTransfer.files)
 if(brought.length){event.preventDefault();add(brought);line.focus();return}
 if(event.target!==line){event.preventDefault();return}
 takeText(event,event.dataTransfer.getData('text/plain'))
})
addEventListener('keydown',(event)=>{
 if(event.key==='Escape'&&!event.isComposing){event.preventDefault();reset();window.quickEntry.cancel();return}
 if(event.key==='Enter'&&!event.isComposing&&!event.shiftKey&&event.target===line){event.preventDefault();if(!event.repeat)submit()}
})
line.focus()
`

/**
 * The Quick Entry box: words and files for a new conversation, and where it will be. Enter sends,
 * Shift+Enter breaks a line, Escape discards.
 */
export function quickEntryPage(look: QuickEntryLook = {}): string {
	const appearance = look.appearance === 'light' ? 'light' : 'dark'
	const colors = PALETTE[appearance]
	const face = look.fontData
		? `@font-face{font-family:"Geist";font-weight:100 900;src:url("${look.fontData}") format("woff2")}`
		: ''
	return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>${htmlText(brandName())} Quick Entry</title>
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="${appearance}">
<style>
${face}
:root{color-scheme:${appearance};--bg:${colors.bg};--fg:${colors.fg};--line:${colors.line};--hint:${colors.hint};--problem:${colors.problem}}
html,body{margin:0;background:var(--bg);color:var(--fg);font:15px/22px "Geist",-apple-system,BlinkMacSystemFont,"Segoe UI",system-ui,sans-serif;overflow-x:hidden}
body{box-sizing:border-box;min-height:${QUICK_ENTRY_SIZE.height}px;border:1px solid var(--line);border-radius:12px;display:flex;flex-direction:column;gap:8px;padding:14px 16px 10px}
textarea{display:block;width:100%;box-sizing:border-box;border:0;outline:0;padding:0;resize:none;background:transparent;color:inherit;font:inherit;height:22px;flex:none}
textarea::placeholder{color:var(--hint)}
ul{list-style:none;margin:0;padding:0;display:flex;flex-wrap:wrap;gap:6px;max-height:96px;overflow:auto;flex:none}
ul[hidden],p[hidden]{display:none}
li{display:flex;align-items:center;gap:4px;max-width:100%;border:1px solid var(--line);border-radius:8px;padding:0 2px 0 8px;font-size:13px}
li.failed{border-color:var(--problem);color:var(--problem)}
li span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:220px}
button{border:0;background:transparent;color:inherit;font:inherit;cursor:pointer;border-radius:6px;padding:0 6px}
button:focus-visible{outline:2px solid var(--hint)}
p{margin:0;font-size:13px;line-height:18px;color:var(--problem)}
#offers,#permission{display:flex;flex-wrap:wrap;align-items:center;gap:6px;flex:none;font-size:13px}
#offers[hidden],#permission[hidden],#front[hidden]{display:none}
#offers button,#permission button{border:1px solid var(--line);border-radius:8px;padding:2px 10px;max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
#permission span{flex:1 1 220px}
footer{display:flex;justify-content:space-between;gap:12px;font-size:12px;line-height:16px;color:var(--hint);margin-top:auto;flex:none}
#where{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0}
footer>span:last-child{flex:none}
</style></head><body>
<textarea id="line" rows="1" autocomplete="off" spellcheck="true" maxlength="${QUICK_ENTRY_MAX_LENGTH}"
 aria-label="Start a conversation" aria-describedby="where" placeholder="Ask ${htmlText(brandName())} something, then press Enter"></textarea>
<ul id="files" aria-label="Files to send" hidden></ul>
<p id="problem" role="alert" hidden></p>
<div id="offers" role="group" aria-label="Screenshot" hidden><button type="button" id="front" hidden></button><button type="button" id="shot">Screenshot…</button></div>
<div id="permission" role="group" aria-label="Screen Recording" hidden><span>To take a screenshot, ${htmlText(brandName())} needs Screen Recording access.</span><button type="button" id="allow">Continue</button><button type="button" id="later">Cancel</button></div>
<footer><span id="where" aria-live="polite"></span><span>Shift+Enter for a new line · Esc discards</span></footer>
<script>${SCRIPT}</script></body></html>`
}

/** The page as a data address, the way the recovery card is loaded. */
export function quickEntryUrl(look: QuickEntryLook = {}): string {
	return `data:text/html;charset=utf-8,${encodeURIComponent(quickEntryPage(look))}`
}
