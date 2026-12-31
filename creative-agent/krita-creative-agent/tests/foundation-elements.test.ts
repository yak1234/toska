// SPDX-License-Identifier: GPL-3.0-or-later
import test from 'node:test';
import assert from 'node:assert/strict';
import { addFoundation, visibleElements, elementContext } from '../src/foundation-elements.ts';
import { findElement, registerElement, restoreElementsForMove } from '../src/element-registry.ts';

const canvas = {width:10800, height:7200, target:0};
const door = (name: string, bbox_2d = [100,200,300,700]) => ({name, bbox_2d});
const text = JSON.stringify([door('left door'),door('right door',[700,200,1000,700])]);

test('distinct visible instances use canvas pixels without assigning layers or guessing an ambiguous match', () => {
  const list = addFoundation([], text, canvas, 3);
  assert.deepEqual(findElement(list,'the left door')?.bounds,[1080,1440,2160,3600]);
  assert.deepEqual(findElement(list,'right door')?.bounds,[7560,1440,3240,3600]);
  assert.equal(findElement(list,'door'),null);
  assert.equal(list[0].group_id,null);
  assert.deepEqual(list[0].layer_ids,[]);
  assert.deepEqual(elementContext(list)?.elements[0],{name:'left door',bounds:list[0].bounds,source:'Finder'});
  assert.deepEqual(visibleElements(list,{...canvas,width:7200}),[]);
  assert.deepEqual(visibleElements(list,{...canvas,target:1}),[]);
  assert.deepEqual(restoreElementsForMove(list,3),[]);
});

test('local names and aliases take priority and an undone edit restores its observed location', () => {
  const original = registerElement([], {name:'Gate',aliases:['left door'],move:1,bounds:[1,2,3,4],group_id:'g',layer_ids:['l']});
  const list = addFoundation(original,text,canvas,2);
  assert.equal(list.length,2);
  assert.deepEqual(findElement(list,'left door'),original[0]);
  const painted = registerElement(list,{name:'right door',move:3,bounds:[2,3,4,5],group_id:'g2',layer_ids:['l2']});
  assert.equal(painted[1].foundation,undefined);
  assert.deepEqual(restoreElementsForMove(painted,3,[list[1]]),list);
});

test('invalid, overlapping names, reversed, outside and degenerate observations are omitted', () => {
  const rows = [null,door('door'),door('The Door!'),door('bad',[2,2,3,3]),door('outside',[-1,0,4,600]),
    door('reversed',[100,200,50,700]),door('everything',[0,0,1000,1000]),door(''),door('valid')];
  assert.deepEqual(addFoundation([],JSON.stringify(rows),canvas,1).map(x=>x.name),['valid']);
  assert.throws(()=>addFoundation([], 'truncated [', canvas,1));
  assert.throws(()=>addFoundation([],JSON.stringify(Array(13).fill(door('door'))),canvas,1));
});

test('Finder estimates have a source, zero is valid, bad depth is absent',()=>{
 const list=addFoundation([],JSON.stringify([{...door('far'),depth:0},{...door('near'),depth:4}]),canvas,1,['hall','stock']);
 assert.equal(list[0].depth,0);
 assert.equal(list[0].depth_source,'finder');
 assert.deepEqual(elementContext(list)?.elements[0].source_ids,['hall','stock']);
 assert.equal(list[1].depth,undefined);
 assert.equal(list[1].depth_source,undefined);
});
