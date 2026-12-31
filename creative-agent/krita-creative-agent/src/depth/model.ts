// SPDX-License-Identifier: GPL-3.0-or-later
import type { ModelSpec } from '../shapes/model.ts';

export const DEPTH_MODEL: ModelSpec = {
  name:'depth-anything-v2-small', label:'the floor depth model',
  repo:'onnx-community/depth-anything-v2-small', revision:'4472b7362082ad9968fee890ca0f1e5aca36b93d',
  licence:'Apache-2.0',
  files:[{name:'model_fp16.onnx',size:49642442,sha256:'2df6223f206b5164e21f664ace61dabeb9bb6a49b8b5a3e00510b4807d0f5b04'}],
};
export const WIDTH=518, HEIGHT=392;
