// SPDX-License-Identifier: GPL-3.0-or-later
/** Relative inverse depth increases towards the viewer. Look for a continuous
 * receding surface connected to the foreground, ending at a flatter upright surface.
 * Decline estimates for clutter, discontinuities and weak or contradictory signals. */
export type DepthMap = {width: number; height: number; data: Float32Array};
type Placement = {rows: number[][]; appearances?: {foot: [number,number]; depth:number; height:number}[]};

function median(values: number[]) {
  return values.sort((a,b)=>a-b)[Math.floor(values.length/2)]!;
}

function supportAt({width,height,data}:DepthMap, x:number): number | null {
  const col = Math.round(x*(width-1));
  const radius = Math.max(1,Math.round(width*.005));
  const step = Math.max(2,Math.round(height*.01));
  if (col<radius || col+radius>=width) return null;
  const row = (y:number) => median(Array.from(data.subarray(y*width+col-radius,y*width+col+radius+1)));
  const slope = (y:number) => row(y+step)-row(y-step);
  // Ignore the outer border. Estimate the local slope from the bottom tenth.
  const start = Math.floor(height*.94);
  const tail = Array.from({length:Math.floor(.1*height)},(_,i)=>slope(start-i));
  const rate = median(tail);
  if (!(rate>0) || tail.some(v=>v<rate*.4 || v>rate*2)) return null;
  for(let y=start-tail.length;y>height*.4;y--){
    const gradient=slope(y);
    if (gradient > 2*rate || gradient < -rate*.4) return null;
    if (gradient < rate*.6){
      if(Math.abs(row(y-step)-row(y-step*3))>rate*.45) return null;
      // Stay just inside the floor rather than straddling the transition.
      return (y+1+step*1.5)/height;
    }
  }
  return null;
}

/** Both the render and the approved recipe use the same bottom-center coordinates.
 * Only translate the whole group, never change the handedness, relative scale or overlap. */
export function settleSubjects(plan:Placement, map:DepthMap): boolean {
  const {appearances,rows}=plan;
  if (!appearances || !appearances.length || rows.length!==appearances.length+1 ||
      map.width<64 || map.height<64 || map.data.length!==map.width*map.height ||
      !map.data.every(Number.isFinite)) return false;
  // On a common floor a nearer subject cannot stand higher up the image.
  if (appearances.some((item,i)=>i>0 && item.foot[1]<appearances[i-1]!.foot[1])) return false;
  let shift=0;
  for(const [i,subject] of appearances.entries()){
    const row=rows[i+1]!;
    const samples=[.25,.5,.75].map(fraction=>supportAt(map,row[1]!+fraction*row[3]!));
    if(samples.some(y=>y===null)) return false;
    const levels=samples as number[];
    if(Math.max(...levels)-Math.min(...levels)>.05) return false;
    shift=Math.max(shift,Math.max(...levels)-subject.foot[1]);
  }
  if (shift<1/map.height || shift>.12 || appearances.some(a=>a.foot[1]+shift>1)) return false;
  for(const [i,subject] of appearances.entries()){
    subject.foot[1]+=shift;
    rows[i+1]![2]=subject.foot[1]-subject.height;
  }
  return true;
}
