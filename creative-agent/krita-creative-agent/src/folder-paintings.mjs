// SPDX-License-Identifier: GPL-3.0-or-later
import {createHash,randomUUID} from 'node:crypto';
import {readFile,writeFile,rename,mkdir,stat,realpath} from 'node:fs/promises';
import {join,relative,isAbsolute} from 'node:path';
import {scanFolder} from './project-folder.ts';

const digest = data => createHash('sha256').update(data).digest('hex');

export async function paintFolder(runtime,command) {
  if (runtime.folderRunning || runtime.study || runtime.busy || !command.root || command.root !== runtime.pendingFolder?.root)
    throw new Error('Open the project folder in a new chat first.');
  runtime.folderRunning = true;
  const generation = runtime.stops;
  try {
    const {root,files} = command;
    const index = await scanFolder(root);
    const available = [index.goal,...index.elements,...index.others].filter(Boolean);
    if (!Array.isArray(files) || !files.length || new Set(files).size !== files.length)
      throw new Error('Choose distinct references to paint.');
    const selected = files.map(name=>{
      const item = available.find(entry=>entry.name===name);
      if (!item || runtime.folderStudy.excluded(name)) throw new Error('Reference unavailable or excluded: '+name);
      return item;
    });
    const directory = join(runtime.store.stateDirectory,'folder-paintings');
    await mkdir(directory,{recursive:true});
    const path = join(directory,digest(JSON.stringify([root,files,command.width,command.height,command.direction]))+'.json');
    const records = JSON.parse(await readFile(path,'utf8').catch(e=>{if(e.code==='ENOENT')return '[]';throw e;}));
    const save = async()=>{
      const temp=path+'.'+randomUUID();
      await writeFile(temp,JSON.stringify(records),{mode:0o600});
      await rename(temp,path);
    };
    for (const [i,item] of selected.entries()) {
      const rel = relative(index.root,await realpath(item.path));
      if (rel.startsWith('..') || isAbsolute(rel)) throw new Error('Reference is outside the selected folder.');
      const hash = digest(await runtime.readFolderImage(item.path));
      let record=records[i];
      if (record) {
        if (hash!==record.hash) throw new Error(item.name+' changed since the queue started. Review it separately.');
        const restored = await runtime.store.load(record.id);
        if (restored?.goal?.status!=='complete' || !restored.paintingPath || !(await stat(restored.paintingPath)).size)
          throw new Error('Resume '+item.name+' in its original chat before continuing the folder.');
        continue;
      }
      if (runtime.stops!==generation || runtime.study || runtime.busy) return;
      runtime.pendingFolder=null;
      runtime.setActivity?.('painting','Painting '+(i+1)+' of '+files.length+' · '+item.name);
      await runtime.start({provider:command.provider,model:command.model,chat_mode:'agent',mode:'new',
        width:command.width,height:command.height,name:item.name+' · '+randomUUID().slice(0,8),
        references:[{path:item.path,name:item.name,role:'reference',folder:true}],
        prompt:'Paint this reference.'});
      if (!runtime.study || runtime.stops!==generation || runtime.goal?.single_plan?.study_steps?.length!==5) return;
      record = records[i] = {id:runtime.study.id,name:item.name,hash};
      await save();
      if (runtime.study?.id!==record.id || runtime.stops!==generation) return;
      if (runtime.study.references && digest(await readFile(runtime.study.references[0].path))!==hash)
        throw new Error('Reference changed during import. Inspect the chat before painting.');
      if (command.direction) await runtime.proposeStudy('Paint this reference. '+command.direction);
      await runtime.prompt('',{start_plan:true});
      if (runtime.study?.id!==record.id || runtime.goal?.status!=='complete' || runtime.stops!==generation) return;
      const output = runtime.store.resolvePainting(runtime.study);
      if (!output || !(await stat(output)).size) throw new Error('Save this painting before continuing the folder.');
      record.output=output;
      await save();
      if (i+1<files.length && runtime.study?.id===record.id && runtime.stops===generation) await runtime.end();
    }
    runtime.setActivity?.('idle','All '+files.length+' selected paintings are saved.');
  } finally { runtime.folderRunning=false; }
}
