// SPDX-License-Identifier: GPL-3.0-or-later
// Keep the native runtime and model memory in a single-use process.
import ort from 'onnxruntime-node';
import { WIDTH, HEIGHT } from './model.ts';

process.once('disconnect',()=>process.exit(0));
process.once('message',async(input:Float32Array)=>{
  try {
    if (!(input instanceof Float32Array) || input.length!==3*WIDTH*HEIGHT) throw new Error('Invalid input');
    const session=await ort.InferenceSession.create(process.argv[2]!,{
      executionProviders:['cpu'],intraOpNumThreads:2,interOpNumThreads:1
    });
    const {predicted_depth:out}=await session.run({pixel_values:new ort.Tensor('float32',input,[1,3,HEIGHT,WIDTH])});
    if (!out || out.type!=='float32' || out.dims.join(',')!=='1,'+HEIGHT+','+WIDTH) throw new Error('Invalid depth');
    process.send!(out.data,undefined,{},()=>process.exit(0));
  } catch { process.exit(1); }
});
