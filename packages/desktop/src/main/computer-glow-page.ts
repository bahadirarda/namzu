import { brandName } from './brand.js'

/**
 * The page one glow window shows: a soft green wash along the edge of a display and a thin ring on
 * the edge itself. It draws and takes no input. Its strength over time is `GlowTimeline`, the same
 * numbers and formulas as `packages/computer-use/src/presence/glow.ts` and the native helper, and the
 * test holds this copy to `conformance/namzu-native/presence.json` as well.
 */

/** The timeline as plain script, so the page and the test run the same text. */
export const GLOW_TIMELINE_SOURCE = `
const GLOW_PERIOD_MS = 2000, GLOW_MIN = 0.3, GLOW_MAX = 1, GLOW_FADE_IN_MS = 300, GLOW_FADE_OUT_MS = 320;
const GLOW_DIM = 0.35, GLOW_DIM_MS = 300, GLOW_WATCHDOG_MS = 5000;
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const easeOut = (u) => 1 - Math.pow(1 - clamp(u, 0, 1), 3);
const easeInOut = (u) => { const t = clamp(u, 0, 1); return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2; };
const glowAlpha = (ms) => (GLOW_MAX + GLOW_MIN) / 2 - ((GLOW_MAX - GLOW_MIN) / 2) * Math.cos((2 * Math.PI * ms) / GLOW_PERIOD_MS);
class GlowTimeline {
  constructor() { this.onAt = undefined; this.offAt = undefined; this.dim = false; this.dimFrom = 1; this.dimAt = 0; this.beat = 0; }
  on(now, dim) {
    const live = this.onAt !== undefined && this.offAt === undefined && !this.expired(now);
    this.beat = now;
    if (!live) { this.onAt = now; this.offAt = undefined; this.dim = dim; this.dimFrom = dim ? GLOW_DIM : 1; this.dimAt = now; return; }
    if (dim !== this.dim) { this.dimFrom = this.dimMix(now); this.dim = dim; this.dimAt = now; }
  }
  off(now) { if (this.onAt !== undefined && this.offAt === undefined) { const t = this.offTime(now); this.offAt = t === undefined ? now : t; } }
  heartbeat(now) { if (this.onAt !== undefined && this.offAt === undefined && !this.expired(now)) this.beat = now; }
  expired(now) { return now - this.beat > GLOW_WATCHDOG_MS; }
  offTime(now) {
    if (this.onAt === undefined) return undefined;
    if (this.offAt !== undefined) return this.offAt;
    return this.expired(now) ? this.beat + GLOW_WATCHDOG_MS : undefined;
  }
  dimMix(now) { const target = this.dim ? GLOW_DIM : 1; return this.dimFrom + (target - this.dimFrom) * easeInOut((now - this.dimAt) / GLOW_DIM_MS); }
  level(now) {
    if (this.onAt === undefined) return undefined;
    let envelope = easeOut((now - this.onAt) / GLOW_FADE_IN_MS);
    const off = this.offTime(now);
    if (off !== undefined) envelope = Math.min(envelope, 1 - (now - off) / GLOW_FADE_OUT_MS);
    if (envelope <= 0) return undefined;
    return clamp(envelope * glowAlpha(now - this.onAt) * this.dimMix(now), 0, 1);
  }
}
`

/** The page. With `ringOnly` (a system that cannot keep the window out of a screenshot) only the 2 px ring is drawn. */
export function glowPage(ringOnly: boolean): string {
	const wash = ringOnly ? 'none' : 'inset 0 0 36px 4px rgba(52,211,105,.55)'
	return `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'">
<title>${brandName().replace(/[&<>"]/g, ' ')} glow</title>
<style>
html,body{margin:0;height:100%;background:transparent;overflow:hidden;pointer-events:none;user-select:none}
#g{position:fixed;inset:0;box-sizing:border-box;border:2px solid rgba(52,211,105,.9);box-shadow:${wash};opacity:0}
</style></head>
<body><div id="g" aria-hidden="true"></div>
<script>
${GLOW_TIMELINE_SOURCE}
const line = new GlowTimeline();
const el = document.getElementById('g');
let frame = 0;
const draw = () => {
  frame = 0;
  const level = line.level(performance.now());
  el.style.opacity = level === undefined ? '0' : String(level);
  if (level !== undefined) frame = requestAnimationFrame(draw);
};
window.__glow = {
  on(dim) { line.on(performance.now(), !!dim); if (!frame) frame = requestAnimationFrame(draw); },
  off() { line.off(performance.now()); },
};
</script></body></html>`
}
