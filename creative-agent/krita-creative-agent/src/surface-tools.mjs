// @ts-check
// SPDX-License-Identifier: GPL-3.0-or-later
import { defineTool } from '@earendil-works/pi-coding-agent';
import { Type } from 'typebox';
import { Value } from 'typebox/value';
import { minimumBrushSize, brushFootprint } from './brush-footprints.ts';
import { recipeSchema } from './stroke-generator.mjs';
import { recipeExecutor } from './recipe-tool.mjs';
import { passShape, viewPixels } from './shapes/use.ts';
import { isPaintingMode } from './modes.mjs';

// Width as a share of the shorter side on open planes, length in brush widths.
const materials = {
  skin:         {width:.041, length:2.6, direction:'follow_form', opacity:[.09,.22], pressure:'swell', irregularity:.36},
  hair:         {width:.012, length:9.0, direction:'follow_form', opacity:[.32,.65], pressure:'taper', irregularity:.28},
  fabric:       {width:.036, length:5.0, direction:'follow_form', opacity:[.24,.48], pressure:'swell', irregularity:.38},
  foliage:      {width:.025, length:1.7, direction:'random',      opacity:[.45,.78], pressure:'swell', irregularity:.92},
  water:        {width:.018, length:6.5, direction:'horizontal',  opacity:[.27,.56], pressure:'taper', irregularity:.39},
  clouds:       {width:.084, length:2.9, direction:'follow_form', opacity:[.10,.28], pressure:'swell', irregularity:.67},
  stone:        {width:.031, length:1.9, direction:'random',      opacity:[.29,.61], pressure:'even',  irregularity:.76},
  metal:        {width:.014, length:4.2, direction:'follow_form', opacity:[.45,.84], pressure:'taper', irregularity:.19},
  architecture: {width:.023, length:5.4, direction:'follow_form', opacity:[.35,.65], pressure:'even',  irregularity:.12},
};

const p = recipeSchema.properties;
const strength=description=>Type.Optional(Type.Number({minimum:0,maximum:1,description}));
const surfaceSchema = Type.Object({
  name:p.name, preset:p.preset, region:p.region, panel:p.panel, inside_shape:p.inside_shape, clip_to:p.clip_to,
  mark_scale:Type.Optional(Type.Union([Type.Literal('mass'),Type.Literal('form'),Type.Literal('accent')])),
  broken_color:strength('Alternate adjacent warm and cool notes.'),
  depletion:strength('Let pigment fade along longer marks.'),
  wet_pickup:strength('Take up local paint from the canvas under the beginning of each stroke.'),
  dry_brush:strength('Vary pressure and reduce flow for broken dry marks.'),
  material:Type.Union(Object.keys(materials).map(k=>Type.Literal(k))),
  density:Type.Optional(Type.Number({minimum:.1,maximum:2,description:'Coverage multiplier. Defaults to 1, capped at 2048 curves.'})),
  palette:Type.Optional(p.palette), size:Type.Optional(p.size), direction:Type.Optional(p.direction), seed:Type.Optional(p.seed),
  opacity:Type.Optional(p.opacity), length:p.length, pressure:p.pressure, layer_opacity:p.layer_opacity, blend_mode:p.blend_mode,
}, {additionalProperties:false});

const lightingSchema = Type.Object({
  name:p.name, box:p.region, panel:p.panel, inside_shape:p.inside_shape,
  amount:Type.Number({minimum:-1,maximum:1,description:'Positive lifts, negative darkens. Zero has no effect.'}),
  feather:Type.Optional(Type.Number({minimum:0,maximum:1,description:'Fraction of the half-width of the shorter side. Default 0.25.'})),
}, {additionalProperties:false});

// Sample both directions so that horizontal bands and upright forms get the same scale.
// Ignore isolated transitions (a silhouette) and don't count one wide edge repeatedly.
function spacing({width,height,data}, view, region) {
  const [vx,vy,vw,vh]=view, [x,y,w,h]=region;
  if (!(w>0 && h>0 && x>=vx && y>=vy && x+w<=vx+vw && y+h<=vy+vh))
    throw new Error('Observe a view containing the whole surface before painting it.');
  const kx=width/vw, ky=height/vh;
  const x0=Math.floor((x-vx)*kx), y0=Math.floor((y-vy)*ky);
  const nx=Math.min(width-x0, Math.ceil(w*kx)), ny=Math.min(height-y0, Math.ceil(h*ky));
  if (nx<3 || ny<3) throw new Error('Observe this surface in a closer view to measure brush size.');
  const intervals=[];
  function scan(start,length,step,scale) {
    let last=-1, edge=false;
    for (let i=1, j=start+step; i<length; i++, j+=step) {
      const delta=Math.max(...[0,1,2,3].map(c=>Math.abs(data[j+c]-data[j+c-step])));
      if (delta>=26 && !edge) {
        if (last>=0) intervals.push((i-last)/scale);
        last=i;
      }
      edge=delta>=26;
    }
  }
  for (let y=0;y<ny;y+=Math.ceil(ny/32)) scan(4*((y0+y)*width+x0),nx,4,kx);
  for (let x=0;x<nx;x+=Math.ceil(nx/32)) scan(4*(y0*width+x0+x),ny,4*width,ky);
  intervals.sort((a,b)=>a-b);
  return intervals.length>=4 ? Math.round(intervals[Math.floor(intervals.length/2)]*10)/10 : null;
}

export function planSurface(pixels, view, args) {
  if (!Value.Check(surfaceSchema,args)) throw new Error('Invalid surface material, region or brush parameters.');
  const {material,density=1,mark_scale='form',wet_pickup,dry_brush,broken_color,depletion,...options}=args;
  const handling={kind:material,wet_pickup:wet_pickup??(['skin','clouds'].includes(material) ? .35:.08),
    dry_brush:dry_brush??(['stone','foliage','fabric'].includes(material) ? .32:0),
    broken_color:broken_color??(['water','foliage','stone'].includes(material) ? .5:.18),
    depletion:depletion??(material==='metal' ? .1 : .28)};
  const profile=materials[/** @type {keyof typeof materials} */ (material)], [, ,w,h]=args.region, side=Math.min(w,h);
  const feature=spacing(pixels,view,args.region);
  const scale=mark_scale==='mass' ? 1.8 : mark_scale==='accent' ? .55 : 1;
  const width=Math.max(1, Math.min(side*profile.width*scale, feature===null ? Infinity : feature*.32, 256));
  // Swatches measure a preset at nominal pressure. A bristle's interior streaks
  // are less important than keeping narrow forms and a requested detail intact.
  const minimum=minimumBrushSize(args.preset);
  const room=Math.max(1,Math.min(side*(mark_scale==='accent' ? .08 : .22),feature===null ? Infinity : feature*.62));
  const floor=minimum===null ? 1 : Math.min(room,minimum);
  const low=Math.max(floor,.66*width);
  const high=Math.max(low,Math.min(room,Math.max(1.34*width,1.3*floor)));
  const size=args.size ?? [low,high];
  const mean=(size[0]+size[1])/2;
  const length=Math.max(2,Math.min(Math.max(w,h)*.34,mean*profile.length));
  const lengths=args.length ?? [length*.55,length*1.45];
  const footprint=brushFootprint(args.preset,mean);
  const calibration=footprint ? {minimum_px:minimum,constrained:minimum!==null && size[1]<minimum,swatch:footprint} : undefined;
  // A sparse tip lays less ink than its nominal width. Bound the correction
  // because a horizontal test line is only an estimate for a moving brush.
  const ink=footprint ? mean*Math.max(.5,Math.min(1,footprint.ink/footprint.size)) : mean;
  const requested=Math.ceil(.62*density*w*h/(ink*((lengths[0]+lengths[1])/2)));
  const stroke_count=Math.min(2048,requested);
  // form reads the placed goal or canvas at each individual stroke. A recipe still needs a valid palette.
  const recipe={seed:1, direction:profile.direction, pressure:profile.pressure, opacity:profile.opacity,
    irregularity:profile.irregularity, colour_from:args.palette?'palette':'form', palette:args.palette??['#808080'],
    length:lengths, size, stroke_count, ...options};
  return {recipe, surface:{material,mark_scale,handling,...(calibration ? {calibration} : {}),feature_width_px:feature,size,length:lengths,direction:recipe.direction,
    density,stroke_count,capped:requested>stroke_count}};
}

async function adaptivePlan(runtime,args) {
  const seen=runtime.decisionObservation, path=seen?.unguided_path ?? seen?.image_path;
  if (!path) throw new Error('Observe the surface before painting it.');
  const {pixels}=await viewPixels(runtime,path,[Number(seen.image_width),Number(seen.image_height)]);
  const move=runtime.currentMove;
  const automatic=runtime.goal?.run_stages && move?.stage_history;
  // Some painters populate every optional range. An automatic study takes its scale
  // from the measured surface unless the artist actually directed brush sizing.
  const artistScale=automatic && /\b(?:brush(?:es)?|stroke[s]?|marks?|bristles?)\b.{0,28}\d+(?:\.\d+)?[ -]*(?:px|pixels?)\b|\d+(?:\.\d+)?[ -]*(?:px|pixels?)\b.{0,24}\b(?:brush(?:es)?|strokes?|marks?|bristles?)\b|\b(?:thin|fine|tiny|small|large|thick|wide|broad|narrow|short|long|bold|oversized)\s+(?:brush(?:es)?|strokes?|marks?|bristles?)\b/i.test(move.intent ?? '');
  const options={...args};
  if (automatic && !artistScale) {
    delete options.size;
    delete options.length;
  }
  const {recipe,surface}=planSurface(pixels,seen.region ?? [0,0,seen.width,seen.height],options);
  const scale_source=options.size || options.length ? (artistScale?'artist':'explicit') : 'adaptive';
  return {recipe,surface:{...surface,scale_source}};
}

export function surfaceTools(runtime,executePass,executeRelight) {
  const surface=defineTool({
    name:'repaint_surface',label:'Painting a material',executionMode:'sequential',parameters:surfaceSchema,
    description:'Paint one surface in the last view with native brush curves. Choose a material and preset. Measures feature spacing in the region [x,y,w,h] and adapts brush size, direction and density. Uses local goal or canvas colours unless given a palette. Use mark_scale mass for broad planes, form for modelling or accent for detail. Check deposit in the sampled tile before repeating a pass. Omit size and length in automatic stages unless the artist specified brush scale. Optional size, length and opacity are [min,max]. Use inside_shape for a silhouette. Inspect each surface before the next.',
    execute:recipeExecutor(runtime,executePass,adaptivePlan),
  });
  const light=defineTool({
    name:'relight_region',label:'Relighting a region',executionMode:'sequential',parameters:lightingSchema,
    description:'Lift or darken an opaque painted area in box [x,y,w,h] up to 4 megapixels on a new editable layer. Keeps texture and feathers the boundary. Use inside_shape to contain the light.',
    async execute(id,args,signal) {
      signal?.throwIfAborted();
      if (runtime.cancelRequested || runtime.faulted || (runtime.mode!==undefined && (!isPaintingMode(runtime.mode) || runtime.executionPhase!=='agent')))
        throw new Error('Relighting needs an active painting session.');
      if (!Value.Check(lightingSchema,args) || !args.amount) throw new Error('Give a box and a nonzero lighting amount from -1 to 1.');
      const params={...args};
      if (args.inside_shape) {
        const {mask_path,bounds}=await passShape(runtime,{inside_shape:args.inside_shape});
        Object.assign(params,{inside_shape:{mask_path,bounds}});
      }
      signal?.throwIfAborted();
      if (runtime.cancelRequested) throw new Error('Painting stopped.');
      return executeRelight(id,params,signal);
    },
  });
  return [surface,light];
}
