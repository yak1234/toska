import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {paintFolder} from '../src/folder-paintings.mjs';

test('folder run isolates selected paintings, pauses and resumes without repeating a finished item',async t=>{
 const root=await mkdtemp(join(tmpdir(),'folder-queue-'));
 t.after(()=>rm(root,{recursive:true,force:true}));
 const files=['a.png','b.png','c.png'];
 const seen=[], records=new Map();
 const runtime={pendingFolder:{root},folderStudy:{excluded:name=>name==='c.png'},
   readFolderImage:readFile,store:{stateDirectory:root,resolvePainting:s=>s.path,load:async id=>records.get(id)},
   async start(p){
     const name=p.references[0].name;
     seen.push(name);
     this.study={id:name,path:join(root,name+'.kra')};
     this.goal={single_plan:{study_steps:[1,2,3,4,5]},status:'ready'};
     assert.equal(p.mode,'new');assert.equal(this.pendingFolder,null);
   },
   async prompt(){
     this.goal.status=this.study.id==='a.png'?'complete':'paused';
     await writeFile(this.study.path,'painting');
     records.set(this.study.id,{goal:this.goal,paintingPath:this.study.path});
   },
   async end(){this.study=null;this.goal=null;}
 };
 const data=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=','base64');
 for(const name of files)await writeFile(join(root,name),data);
 const args={files:files.slice(0,2),root};
 await assert.rejects(paintFolder(runtime,{...args,files}),/excluded/);
 await assert.rejects(paintFolder(runtime,{...args,files:['..\/foo']}),/available/);
 await paintFolder(runtime,args);
 assert.deepEqual(seen,args.files);
 assert.equal(runtime.study.id,'b.png');
 await runtime.end();runtime.pendingFolder={root};
 await assert.rejects(paintFolder(runtime,args),/Resume/);
 records.get('b.png').goal.status='complete';
 await paintFolder(runtime,args);
 assert.deepEqual(seen,args.files);
});
