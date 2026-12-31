// SPDX-License-Identifier: GPL-3.0-or-later
import test from 'node:test';
import assert from 'node:assert/strict';
import { CanvasInspection, explicitInspection, inspectionPlan } from '../src/explicit-inspection.ts';

test('explicit whole-picture review is the default without changing ordinary questions',()=>{
  for (const request of ['Inspect the painting. Do not paint.', 'Inspect every pixel', 'Review my whole canvas', 'Full native sweep'])
    assert.ok(explicitInspection(request),request);
  for (const request of ['Do not inspect this painting', 'Skip the full native sweep', 'Inspect the left window', 'Check the selected area', 'Discuss the mood', 'Inspect the painting’s lighting'])
    assert.ok(!explicitInspection(request),request);
});

for (const [w,h,side] of [[10800,7200,2000],[1,2049,512],[11999,321,1568],[501,7601,1024],[512,512,1024]]) {
  test('native coverage of '+w+' by '+h,()=>{
    const plan=inspectionPlan(w,h,side);
    assert.equal(plan.at(0).overview,true);
    let x=0,y=0;
    for(let i=plan.total===1 ? 0 : 1;i<plan.total;i++) {
      const {core:[a,b,c,d],crop:[l,t,r,s]}=plan.at(i);
      assert.deepEqual([a,b],[x,y]);
      assert.ok(c>0 && d>0 && Math.max(r,s)<=Math.min(side,1568));
      assert.ok(l>=0 && t>=0 && l+r<=w && t+s<=h);
      assert.ok(l<=a && t<=b && l+r>=a+c && t+s>=b+d);
      if(x) assert.ok(l<x);
      x+=c;
      if(x===w){ x=0; y+=d; }
    }
    assert.deepEqual([x,y],[0,h]);
  });
}

function fixture(){
  const canvas={document_id:'doc',revision:'before',width:4000,height:800};
  const review=new CanvasInspection(canvas,1024);
  const host={
    current:()=>true,
    peek:async (region?:readonly [number,number,number,number])=>({...canvas,region,image_path:region ? region.slice(2).join(',') : '1024,205'}),
    load:async (path:string)=>{
      const [width,height]=path.split(',').map(Number);
      return {width,height,image:{type:'image' as const,data:'private bytes',mimeType:'image/png'}};
    }
  };
  return {host,canvas,review};
}
test('credit acknowledged batches only and retain no images in diagnostics',async()=>{
  const {host,review}=fixture();
  const first=await review.next(host,{});
  assert.equal(first.details.assessed,0);
  assert.equal(first.content.filter(c=>c.type==='image').length,4);
  const bad=await review.next(host,{batch:'view-2',assessment:'wrong batch'});
  assert.equal(bad.details.assessed,0);
  const second=await review.next(host,{batch:'view-1',assessment:'First views assessed'});
  assert.equal(second.details.assessed,4);
  const last=await review.next(host,{batch:'view-2',assessment:'Remaining details assessed'});
  assert.equal(last.details.pending,0);
  assert.equal(last.details.assessed,6);
  assert.ok(!JSON.stringify(review).includes('private bytes'));
});
test('reject changed documents even on final acknowledgement',async()=>{
  const {host,review,canvas}=fixture();
  await review.next(host,{});
  await review.next(host,{batch:'view-1',assessment:'First batch'});
  canvas.revision='edited';
  const last=await review.next(host,{batch:'view-2',assessment:'Final batch'});
  assert.equal(last.details.assessed,0);
  assert.equal(last.details.reason,'document changed');
});
test('cancelled, failed and reduced reads disclose gaps',async()=>{
  const {host,review}=fixture();
  assert.equal((await review.next(host,{},AbortSignal.abort())).details.reason,'cancelled');
  assert.equal((await fixture().review.next({...host,peek:async()=>{throw Error();}},{})).details.reason,'view unavailable');
  const reduced=await fixture().review.next({...host,load:async()=>host.load('10,10')},{});
  assert.equal(reduced.details.reason,'unexpected image dimensions');
  assert.equal(reduced.details.assessed,0);
});
