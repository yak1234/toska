// SPDX-License-Identifier: GPL-3.0-or-later
// Project upright subjects into image space. Only subjects on a shared level plane use a horizon.
type Source = { image: { width: number; height: number } };
type Appearance = { source: number; name: string; depth: number; foot: [number,number]; height: number };
type Layout = { sharedFloor?: boolean; rows: number[][]; appearances?: Appearance[] };
const unit = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n) && n >= 0 && n <= 1;
const validId = (id: number, count: number) => Number.isInteger(id) && id >= 1 && id <= count;

export function projectLayout(plan: unknown, sources: Source[], width: number, height: number, fixedGround = false, floorBox?: unknown): Layout | null {
  const count = sources.length;
  if (!Array.isArray(plan) || plan.length < count || plan.length > count + 12) return null;
  const base = plan[0];
  if (!Array.isArray(base) || !validId(base[0],count) || (fixedGround && base[0] !== 1)) return null;
  if (plan.every(Array.isArray)) {
    if (plan.length !== count || new Set(plan.map(row => row[0])).size !== count ||
        !plan.every(row => row.length === 5 && row.every(Number.isFinite) && validId(row[0], count) &&
          row[1] >= 0 && row[2] >= 0 && row[3] >= .03 && row[4] >= .03 &&
          row[1]+row[3] <= 1.001 && row[2]+row[4] <= 1.001)) return null;
    return {rows: plan};
  }
  if (base.length !== 5 || base[1] !== 0 || base[2] !== 0 || base[3] !== 1 || base[4] !== 1) return null;
  const covered = new Set([base[0]]), names = new Set<string>();
  const projected: {row: number[]; appearance: Appearance; overlap?: number}[] = [];
  for (const item of plan.slice(1)) {
    if (!item || Array.isArray(item) || !validId(item.source,count) || item.source === base[0]) return null;
    const { source, depth, foot, horizon, heightAtBottom } = item;
    const name = typeof item.name === 'string' ? item.name.trim() : '';
    const key = name.toLowerCase().replace(/\s+/g,' ');
    if (!name || name.length > 80 || /\p{C}/u.test(name) || names.has(key) || !unit(depth) ||
        !Array.isArray(foot) || foot.length !== 2 || !foot.every(unit)) return null;
    const [x,y] = foot;
    let h = item.height;
    if (horizon !== undefined || heightAtBottom !== undefined) {
      if (h !== undefined || !unit(horizon) || horizon >= y || !unit(heightAtBottom)) return null;
      h = heightAtBottom * (y - horizon) / (1 - horizon);
    }
    if (!unit(h) || h < .01) return null;
    const image = sources[source-1]!.image;
    const w = h * height / width * image.width / image.height;
    if (!Number.isFinite(w) || w * width < 1 || h * height < 1 || x-w/2 < 0 || x+w/2 > 1 || y < h) return null;
    if (item.overlap !== undefined && (!unit(item.overlap) || item.overlap <= 0 || item.overlap >= 1)) return null;
    projected.push({overlap:item.overlap,row:[source,x-w/2,y-h,w,h], appearance:{source,name,depth,foot:[x,y],height:h}});
    covered.add(source);
    names.add(key);
  }
  if (covered.size !== count) return null;
  projected.sort((a,b) => a.appearance.depth-b.appearance.depth);
  const floor = base[0]===1 && plan.slice(1).every(item=>item.height!==undefined) &&
    Array.isArray(floorBox) && floorBox.length===4 && floorBox.every(n=>Number.isFinite(n) && n>=0 && n<=1000)
    ? floorBox.map(n=>n/1000) as [number,number,number,number] : null;
  // The planner picks the pair's location. Derive horizontal separation from the actual projected widths.
  if (projected.some(p=>p.overlap !== undefined)) {
    const [far,near] = projected;
    if (projected.length !== 2 || !far || !near || far.overlap !== undefined || near.overlap === undefined ||
        far.appearance.source !== near.appearance.source || far.appearance.depth === near.appearance.depth) return null;
    const [left,right] = far.appearance.foot[0] <= near.appearance.foot[0] ? [far,near] : [near,far];
    const lw=left.row[3]!, rw=right.row[3]!;
    const distance=(lw+rw)/2-near.overlap*Math.min(lw,rw);
    const min=lw/2, max=1-rw/2-distance;
    if (min > max || Math.max(left.row[2]!,right.row[2]!) >= Math.min(left.appearance.foot[1],right.appearance.foot[1])) return null;
    const midpoint=(left.appearance.foot[0]+right.appearance.foot[0])/2;
    const x=Math.min(max,Math.max(min,midpoint-distance/2));
    left.row[1]=x-lw/2;
    right.row[1]=x+distance-rw/2;
    left.appearance.foot=[x,left.appearance.foot[1]];
    right.appearance.foot=[x+distance,right.appearance.foot[1]];

  }
  // The floor observation is advisory. Respect explicit horizon calibration and avoid unrelated planes.
  const sharedFloor=!!floor && floor[0]<floor[2] && floor[1]>0 && floor[1]<floor[3] &&
    projected.every(({appearance:{foot:[x]}})=>floor[0]<=x && x<=floor[2]);
  if (sharedFloor && floor && projected.some(p=>p.overlap!==undefined)) {
    const [far,near]=projected;
    const inset=(floor[3]-floor[1])*.08;
    const lower=Math.max(floor[1]+inset-far!.appearance.foot[1],-near!.row[2]!,-far!.row[2]!);
    const upper=floor[3]-inset-near!.appearance.foot[1];
    if (lower<=upper && far!.appearance.foot[1]<near!.appearance.foot[1]) {
      const shift=Math.min(upper,Math.max(0,lower));
      for (const entry of projected) {
        entry.appearance.foot[1]+=shift;
        entry.row[2]=entry.appearance.foot[1]-entry.appearance.height;
      }
    }
  }
  return {sharedFloor,rows:[base,...projected.map(p=>p.row)], appearances:projected.map(p=>p.appearance)};
}
