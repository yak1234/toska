import test from 'node:test';
import assert from 'node:assert/strict';
import {measureMarks, localStyle} from '../src/mark-feedback.mjs';
const tile=()=>({rect:[80,20,8,8],pixels:{width:8,height:8,data:Buffer.alloc(256,255)}});
test('mark feedback isolates the sample and distinguishes a faint deposit from no deposit',()=>{
 const before=tile(),after=tile();
 after.pixels.data[0]=0;
 const region=[82,22,4,4];
 assert.equal(measureMarks(before,after,region).changed_pixels,0);
 after.pixels.data[4*18]=252;
 const faint=measureMarks(before,after,region);
 assert.deepEqual([faint.sample_pixels,faint.changed_pixels,faint.significant_pixels],[16,1,0]);
 after.pixels.data[4*19]=215;
 assert.equal(measureMarks(before,after,region).significant_pixels,1);
 after.rect[0]++;
 assert.equal(measureMarks(before,after,region),null);
});
test('local style reads spacing in canvas units and treats isolated silhouettes differently from repeated texture',()=>{
 const field={flow:()=>[0,1],colour:x=>[0,0,x<32?190:40]};
 const flat=localStyle(field,[0,0,64,64]);
 assert.equal(flat.spacing_px,null);
 const stripes=localStyle({...field,colour:x=>[0,0,Math.floor(x/8)%2?190:40]},[0,0,64,64]);
 assert.equal(stripes.spacing_px,8);
 assert.equal(stripes.axis_degrees,90);
 assert.ok(stripes.texture>flat.texture);
});
