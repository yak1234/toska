import test from 'node:test';
import assert from 'node:assert/strict';
import { PaintingBridge } from '../src/bridge.mjs';

test('direct painting bridge restricts transport to loopback without credentials or redirects',async()=>{
  for(const bridge_url of ['https://127.0.0.1:5678','http://example.com','http://user:secret@localhost:5678'])
    await assert.rejects(new PaintingBridge('.', {bridge_url}).connect(),/locally/);
  const bridge=new PaintingBridge('.',{bridge_url:'http://127.0.0.1:5678'});
  const original=globalThis.fetch;
  try {
    globalThis.fetch=async(url,options)=>{
      assert.equal(url.hostname,'127.0.0.1');assert.equal(options.redirect,'error');
      assert.deepEqual(JSON.parse(options.body),{action:'creative',params:{operation:'peek',params:{output_dir:'/private/tmp/example'},session_id:'session'},timeout:120});
      return {ok:true,json:async()=>({status:'ok',document_id:'doc'})};
    };
    assert.equal((await bridge.call('peek',{output_dir:'/private/tmp/example'},'session')).document_id,'doc');
  } finally {globalThis.fetch=original;}
});

test('transport loss distinguishes unknown painting outcome from unavailable read-only context',async()=>{
  const bridge=new PaintingBridge('.',{}),original=globalThis.fetch;
  try {
    globalThis.fetch=async()=>{throw new Error('simulated lost response');};
    await assert.rejects(bridge.call('paint_pass',{},'session','operation'),error=>error.code==='outcome_unknown');
    await assert.rejects(bridge.call('peek',{},'session'),error=>error.code==='unavailable');
    globalThis.fetch=async()=>({ok:true,json:async()=>({error:'The painting changed.',error_code:'canvas_changed'})});
    await assert.rejects(bridge.call('paint_pass'),error=>error.code==='canvas_changed');
  } finally {globalThis.fetch=original;}
});

test('Krita HTTP 500 command results retain recoverable validation and genuine uncertainty',async()=>{
  const bridge=new PaintingBridge('.',{}), original=globalThis.fetch;
  try {
    for (const [result,code] of [
      [{error:'ValueError: Only layers made in this session can be adjusted',error_code:'internal'},'validation_rejected'],
      [{error:'The painting changed.',error_code:'canvas_changed'},'canvas_changed'],
      [{error:'Stroke partially applied.',error_code:'partial_change'},'partial_change'],
      [{error:'Command timed out.',error_code:'timeout'},'outcome_unknown'],
      [{error:'RuntimeError: unknown native failure',error_code:'internal'},'outcome_unknown'],
    ]) {
      globalThis.fetch=async()=>({ok:false,status:500,json:async()=>result});
      await assert.rejects(bridge.call('adjust_layer'),error=>error.code===code && error.result===result);
    }
  } finally {globalThis.fetch=original;}
});

test('a painting change gets a reply time past the plugin canvas-settle ceiling, and still rendering is a landed result',async()=>{
  const bridge=new PaintingBridge('.',{}), original=globalThis.fetch;
  const landed={status:'ok',layer_id:'l1',rendering_code:'canvas_still_rendering',rendering_note:'The paint landed. Krita is still rendering.'};
  try {
    let sent;
    globalThis.fetch=async(url,options)=>{sent=JSON.parse(options.body);return {ok:true,json:async()=>landed};};
    assert.deepEqual(await bridge.call('paint_pass',{},'session','operation'),landed);
    assert.ok(sent.timeout>=1200+60,'the plugin waits up to 1200 s for a canvas that keeps rendering');
    await bridge.call('peek',{},'session');
    assert.equal(sent.timeout,120,'reads keep the short reply time');
  } finally {globalThis.fetch=original;}
});

test('a multi-pass move: beginMove and endMove send begin_move and end_move for the session, and endMove never throws',async()=>{
  const bridge=new PaintingBridge('.',{}), original=globalThis.fetch, sent=[];
  try {
    globalThis.fetch=async(url,options)=>{const body=JSON.parse(options.body);sent.push(body);
      return {ok:true,json:async()=>(body.params.operation==='begin_move'?{status:'ok',agent_move:true,move_open:true,move_id:7}:{status:'ok',closed:true,move_open:false})};};
    assert.equal((await bridge.beginMove('Paint convertible','session')).move_id,7);
    assert.equal((await bridge.endMove('session')).closed,true);
    assert.deepEqual(sent.map(body=>body.params),[{operation:'begin_move',params:{name:'Paint convertible'},session_id:'session'},{operation:'end_move',params:{},session_id:'session'}]);
    assert.equal(sent[0].timeout,120,'opening a move is not a painting change');
    globalThis.fetch=async()=>{throw new Error('simulated lost response');};
    const lost=await bridge.endMove('session');
    assert.equal(lost.status,'error');assert.equal(lost.code,'unavailable');
    globalThis.fetch=async()=>({ok:true,json:async()=>({status:'stopped',error:'Stopped by the artist before the move began; nothing was painted.',error_code:'stopped_by_artist'})});
    await assert.rejects(bridge.beginMove('x','session'),error=>error.code==='stopped_by_artist');
  } finally {globalThis.fetch=original;}
});

test('a lost beginMove reply sends endMove before the error, so a move Krita opened is not left open',async()=>{
  const bridge=new PaintingBridge('.',{}), original=globalThis.fetch;
  try {
    for (const lose of [async()=>{throw new Error('simulated lost response');}, async()=>({ok:false,status:500,json:async()=>({error:'Command timed out.',error_code:'timeout'})})]) {
      const sent=[];
      globalThis.fetch=async(url,options)=>{const body=JSON.parse(options.body);sent.push(body.params.operation);
        return body.params.operation==='begin_move'?lose():{ok:true,json:async()=>({status:'ok',closed:true,move_open:false})};};
      await assert.rejects(bridge.beginMove('Paint convertible','session'),error=>['unavailable','timeout'].includes(error.code));
      assert.deepEqual(sent,['begin_move','end_move']);
    }
    const sent=[];
    globalThis.fetch=async(url,options)=>{sent.push(JSON.parse(options.body).params.operation);return {ok:true,json:async()=>({error:'An agent move the bridge did not open is open.',error_code:'agent_move_open'})};};
    await assert.rejects(bridge.beginMove('x','session'),error=>error.code==='agent_move_open');
    assert.deepEqual(sent,['begin_move'],'a refusal opened nothing: no endMove');
  } finally {globalThis.fetch=original;}
});
