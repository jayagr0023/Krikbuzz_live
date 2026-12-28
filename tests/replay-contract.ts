import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {WebSocket} from 'ws';
import {setTimeout as wait} from 'node:timers/promises';

const port=Number(process.env.TEST_REPLAY_PORT)||5051;
const base=`http://127.0.0.1:${port}`;
const child=spawn(process.execPath,['--import','tsx','server/index.ts'],{env:{...process.env,PORT:String(port),DATABASE_URL:'',REDIS_URL:'',GEMINI_API_KEY:'',CRICKET_API_KEY:'',YOUTUBE_API_KEY:'',VAPID_PUBLIC_KEY:'',VAPID_PRIVATE_KEY:'',VAPID_SUBJECT:'',PGLITE_PATH:'memory://',SIMULATOR_ENABLED:'false',JWT_SECRET:'test-secret-only'},stdio:'inherit'});

async function waitReady(){
 for(let attempt=0;attempt<100;attempt++){
  try{if((await fetch(base+'/api/health')).ok)return}catch{}
  await wait(200);
 }
 throw Error('Replay contract API did not start');
}

try{
 await waitReady();
 const snapshot=await fetch(base+'/api/matches/demo/snapshot').then(response=>response.json());
 const resync=await new Promise<{type:string;seq:number}>((resolve,reject)=>{
  const socket=new WebSocket(`ws://127.0.0.1:${port}/ws?matchId=demo&since=${Number.MAX_SAFE_INTEGER}`);
  const timeout=setTimeout(()=>{socket.close();reject(Error('Resync notification timed out'))},5000);
  socket.on('message',raw=>{
   const event=JSON.parse(raw.toString());
   if(event.type==='resync_required'){clearTimeout(timeout);socket.close();resolve(event)}
  });
  socket.on('error',reject);
 });
 assert.equal(resync.type,'resync_required');
 assert.equal(resync.seq,snapshot.match.seq);
 console.log('PASS: an out-of-range WebSocket cursor requests bounded snapshot resynchronization.');
}finally{
 child.kill('SIGTERM');
 if(child.exitCode===null)await new Promise<void>(resolve=>child.once('exit',()=>resolve()));
}
