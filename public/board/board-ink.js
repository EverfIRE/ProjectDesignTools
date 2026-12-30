import {VISUAL_BOARD_LIMITS as LIMITS} from '../core/visual-board.js';

const distance = (a,b) => Math.hypot(a[0]-b[0],a[1]-b[1]);
const blend = (a,b,t) => a.map((v,i)=>v+(b[i]-v)*t);
const coordinate = v => Math.max(-LIMITS.coordinate,Math.min(LIMITS.coordinate,v));

// Record canonical points, so collaborators, PNG, hit testing and AI all see
// the same stroke. Work in screen pixels for consistent feel across zooms.
export function refineInk(points,{mode,zoom,pen,width}) {
  if (mode === 'raw' || points.length < 2) return points;
  const soft = mode === 'soft';
  const radius = (soft ? 7 : 4.5)/zoom;
  const pencil = pen === 'pencil';
  const knots = [points[0]];
  for (let i=1; i<points.length-1; i++) {
    if (distance(points[i],knots.at(-1)) >= radius*.32) knots.push(points[i]);
  }
  knots.push(points.at(-1));

  // Short alternating offsets are hand jitter. Bound displacement at wide
  // sample gaps and deliberate corners. Leave both endpoints anchored.
  function smooth(p,i,source) {
    if (!i || i === source.length-1) return p;
    const a = source[i-1], b = source[i+1];
    const before = distance(a,p), after = distance(p,b);
    const middle = blend(a,b,before/(before+after || 1));
    const weight = Math.min(.5,radius*.35/(distance(p,middle) || 1));
    const next = blend(p,middle,weight);
    next[2] = (a[2]+2*p[2]+b[2])/4;
    return next;
  }
  const firstPass = knots.map(smooth);
  // Extra filtering in soft mode is local to dense samples. Applying a second
  // pass across sparse control points visibly cuts short handwritten corners.
  const filtered = firstPass.map((p,i,source)=>{
    if (!i || i === source.length-1) return p;
    const span = Math.max(distance(source[i-1],p),distance(p,source[i+1]));
    const weight = Math.max(0,1-span/(radius*2)) * (soft ? 1 : .55);
    return weight ? blend(p,smooth(p,i,source),weight) : p;
  });

  // Round turns with tangent quadratic segments. Limit each cut to a few
  // pixels, even on sparse mouse events, to keep the shape of handwriting.
  const path = [filtered[0]];
  for (let i=1; i<filtered.length-1; i++) {
    const a = filtered[i-1], p = filtered[i], b = filtered[i+1];
    const before = distance(a,p), after = distance(p,b);
    const first = blend(p,a,Math.min(.5,radius/(before || 1)));
    const last = blend(p,b,Math.min(.5,radius/(after || 1)));
    if (distance(path.at(-1),first)*zoom > .12) path.push(first);
    const steps = Math.min(5,Math.ceil(distance(first,last)*zoom/2)+1);
    for (let j=1; j<=steps; j++) {
      const t = j/steps;
      path.push(blend(blend(first,p,t),blend(p,last,t),t));
    }
  }
  path.push(filtered.at(-1));

  // A pencil tap keeps its full footprint. Longer strokes get a gradual
  // attack and release even on a mouse that reports constant pressure.
  const lengths = [0];
  for (let i=1; i<path.length; i++) lengths.push(lengths[i-1]+distance(path[i-1],path[i]));
  const length = lengths.at(-1);
  if (length === 0) return [points[0]];
  const taper = pencil ? Math.min(length*.28,Math.max(6/zoom,width*2)) : 0;
  const spacing = Math.max(length/(LIMITS.strokePoints-1),1.1/zoom);
  const output = [];
  let last = -Infinity;
  function append(point,s,force=false) {
    if (!force && (s-last < spacing || length-s < spacing*.5)) return;
    const edge = taper ? Math.min(1,s/taper,(length-s)/taper) : 1;
    const pressure = point[2]*(.12+.88*edge*(2-edge));
    // Avoid filling a large board with floating-point interpolation noise.
    const x = force ? point[0] : Math.round(point[0]*1000)/1000;
    const y = force ? point[1] : Math.round(point[1]*1000)/1000;
    output.push([coordinate(x),coordinate(y),Math.max(0,Math.min(1,Math.round(pressure*1000)/1000))]);
    last = s;
  }
  append(path[0],0,true);
  for (let i=1; i<path.length; i++) {
    const s = lengths[i-1], end = lengths[i];
    if (taper && (s < taper || end > length-taper)) {
      // Subdivide just the ends, not the entire length of a long straight.
      for (const t of [taper*.2,taper*.5,taper,length-taper,length-taper*.5,length-taper*.2]) {
        if (s < t && t < end) append(blend(path[i-1],path[i],(t-s)/(end-s)),t);
      }
    }
    if (i < path.length-1) append(path[i],end);
  }
  append(path.at(-1),length,true);
  return output;
}

export function sampleInk(gesture,x,y,pressure,final) {
  const {samples,options} = gesture;
  const last = samples.at(-1);
  x = coordinate(x); y = coordinate(y);
  if (Math.hypot(x-last[0],y-last[1])*options.zoom <= (final ? 0 : .5)) return;
  if (samples.length === LIMITS.strokePoints) {
    gesture.samples = samples.filter((_,i)=>i%2===0);
    gesture.refined = null;
  }
  gesture.samples.push([x,y,pressure || last[2]]);
}

// At most one job in flight, with a live unsmoothed tail up to the pointer.
// A late worker may only update an active preview, never undo history or a
// stroke that was saved, cancelled, or replaced by a different gesture.
export function createInkProcessor(active,mark) {
  let worker, unavailable = false, busy = false;
  function stop() {
    worker?.terminate(); worker = null; unavailable = true; busy = false;
  }
  function update(gesture,final=false) {
    const {stroke,samples,options,refined} = gesture;
    if (options.mode === 'raw' || samples.length < 2) { stroke.points = samples; return; }
    if (refined?.count === samples.length) { stroke.points = refined.points; return; }
    if (!worker && !unavailable && !final) {
      try {
        worker = new Worker(new URL('./board-ink-worker.js',import.meta.url),{type:'module'});
        worker.onerror = () => { stop(); mark(); };
      } catch { stop(); }
    }
    if (final || unavailable) {
      stroke.points = refineInk(samples,options);
      gesture.refined = {count:samples.length,points:stroke.points};
      return;
    }
    stroke.points = refined ? refined.points.concat(samples.slice(refined.count)) : samples;
    if (busy) return;
    busy = true;
    const count = samples.length;
    worker.onmessage = ({data}) => {
      busy = false;
      worker.onmessage = null;
      if (active() === gesture && gesture.samples === samples) gesture.refined = {count,points:data};
      if (active()?.mode === 'stroke') mark();
    };
    try { worker.postMessage({samples,options}); }
    catch { stop(); update(gesture); }
  }
  return {update,destroy:stop};
}
