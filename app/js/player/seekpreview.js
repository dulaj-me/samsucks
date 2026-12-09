// The picture above the seek pill: the server's preview thumbnail (BIF) for the pending seek's
// target, one small JPEG per frame. One request at a time, the newest target next, so a held
// key reads as a flipbook and never piles up requests. The first frame is the probe: Part.indexes
// lags an externally made BIF until PMS re-reads the file, so it can't gate this.
import { session } from '../session.js';
import { h, setTransform, toggleClass } from '../util/dom.js';
import { log } from '../util/log.js';

const WIDTH = 400;
const BAR = 1728;
// PMS answers with the frame at or before the offset. Asking half an interval later gets the
// nearest frame instead; 2500 matches the 5 s interval our BIF generator writes.
const NEAREST = 2500;

export function createSeekPreview(bar) {
  const box = h('div', 'osd-preview', bar);
  let img = h('img', '', box);
  let partId = null;
  let alive = true;
  let seq = 0;           // one per seek; a frame for an ended seek is dropped
  let busy = false;
  let want = null;       // the newest target of the pending seek, in ms
  let wantAt = 0;        // when that target was pressed
  let tried = null;      // the target last requested in this seek
  let shown = false;     // a frame has loaded for this file
  let off = false;       // the first frame failed: this file has no thumbnails
  let requests = 0;
  let failures = 0;
  let waits = [];        // ms from a press to its picture, per frame shown

  // Height comes from the display aspect, so the box never resizes once a frame lands.
  function setMedia(media, part) {
    partId = part ? part.id : null;
    const aspect = Math.max(1.33, Math.min(2.4, Number(media && media.aspectRatio) || 1.78));
    box.style.height = Math.round(WIDTH / aspect) + 'px';
  }

  // knobX: the knob's centre on the bar, 0 to BAR.
  function seek(ms, knobX) {
    if (partId == null || off) return;
    setTransform(box, 'translateX(' + Math.max(0, Math.min(BAR - WIDTH, knobX - WIDTH / 2)) + 'px)');
    want = Math.round(ms);
    wantAt = performance.now();
    pump();
  }

  function pump() {
    if (off || busy || want == null || want === tried) return;
    const mine = seq;
    const at = tried = want;
    const pressed = wantAt;
    const next = new Image();
    // Never the bare /indexes path: PMS answers it with the whole media file.
    next.src = session.server.url('/library/parts/' + partId + '/indexes/sd/' + (at + NEAREST));
    busy = true;
    requests++;
    next.decode().then(() => landed(true), () => landed(false));

    function landed(ok) {
      busy = false;
      if (!alive) return;
      // What the probe says about the file holds even when its seek has already ended.
      if (ok) shown = true;
      else if (!shown) off = true;
      if (mine === seq) {
        if (ok) {
          box.replaceChild(next, img);
          img = next;
          waits.push(performance.now() - pressed);
        } else {
          failures++;
        }
        // A failed frame hides the picture, so an older one never sits over a newer time.
        toggleClass(box, 'on', ok);
      }
      pump();
    }
  }

  function end() {
    seq++;
    want = null;
    tried = null;
    toggleClass(box, 'on', false);
    img.removeAttribute('src');
  }

  function destroy() {
    if (!alive) return;
    end();
    alive = false;
    if (!requests) return;
    const sorted = waits.slice().sort((a, b) => a - b);
    const at = q => sorted[Math.floor(sorted.length * q)].toFixed(0) + ' ms';
    log('seek preview: ' + sorted.length + ' frames shown of ' + requests + ' requested, ' + failures + ' failed' +
      (sorted.length ? '; press to picture median ' + at(0.5) + ', p95 ' + at(0.95) : ''));
  }

  return { setMedia, seek, end, destroy };
}
