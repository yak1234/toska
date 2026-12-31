// SPDX-License-Identifier: GPL-3.0-or-later
// Private pipes owned by the Krita plugin. Acknowledge writes only after commit.
import {createInterface} from 'node:readline';
import {openJournal} from './journal.mjs';
const input=createInterface({input:process.stdin});
const reply=value=>process.stdout.write(JSON.stringify(value)+'\n');
let journal;
try {
  journal=openJournal(process.argv[2]);
  reply(journal.snapshot());
  for await(const line of input){
    const delta=JSON.parse(line);
    journal.sync(delta);
    reply({ok:true});
  }
} catch(error){reply({error:error.message});process.exitCode=1;}
finally{input.close();journal?.close();}
