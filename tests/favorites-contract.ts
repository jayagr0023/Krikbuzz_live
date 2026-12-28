import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {setTimeout as wait} from 'node:timers/promises';
import {stableTeamId} from '../shared/real-matches';

const port=Number(process.env.TEST_FAVORITES_PORT)||5062;
const base='http://127.0.0.1:'+port;
const child=spawn(process.execPath,['--import','tsx','server/index.ts'],{env:{...process.env,PORT:String(port),DATABASE_URL:'',REDIS_URL:'',GEMINI_API_KEY:'',CRICKET_API_KEY:'',YOUTUBE_API_KEY:'',VAPID_PUBLIC_KEY:'',VAPID_PRIVATE_KEY:'',VAPID_SUBJECT:'',PGLITE_PATH:'memory://',SIMULATOR_ENABLED:'false',ADMIN_EMAIL:'',ADMIN_PASSWORD:'',JWT_SECRET:'favorites-test-only'},stdio:'inherit'});

async function api(path:string,body?:unknown,token?:string,method?:string){
 const response=await fetch(base+'/api'+path,{method:method??(body===undefined?'GET':'POST'),headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},...(body!==undefined?{body:JSON.stringify(body)}:{})});
 return {status:response.status,data:await response.json()};
}
async function waitReady(){
 let lastError='no response';
 for(let attempt=0;attempt<100;attempt++){
  try{const response=await api('/health');if(response.status===200)return;lastError='health returned '+response.status}catch(error){lastError=(error as Error).message}
  await wait(200);
 }
 throw Error('Favorites API did not start: '+lastError);
}

try{
 await waitReady();
 const teamId=stableTeamId('New Zealand');
 assert.equal((await api('/favorites')).status,401);
 assert.equal((await api('/favorites',{teamId,name:'New Zealand'})).status,401);
 assert.equal((await api('/favorites/'+teamId,undefined,undefined,'DELETE')).status,401);
 const first=await api('/auth/signup',{email:'first-favorite@test.invalid',password:'StrongPassword123',name:'First Fan'});
 const second=await api('/auth/signup',{email:'second-favorite@test.invalid',password:'StrongPassword123',name:'Second Fan'});
 assert.equal(first.status,201);
 assert.equal(second.status,201);
 const firstToken=first.data.token as string,secondToken=second.data.token as string;
 assert.deepEqual((await api('/favorites',undefined,firstToken)).data.favorites,[]);
 assert.equal((await api('/favorites',{teamId,name:'New Zealand',userId:second.data.user.id},firstToken)).status,400);
 assert.equal((await api('/favorites',{teamId:'team-someone-else',name:'New Zealand'},firstToken)).status,400);
 assert.equal((await api('/favorites',{teamId,name:'New Zealand'},firstToken)).status,200);
 assert.equal((await api('/favorites',{teamId,name:'New Zealand'},firstToken)).status,200);
 assert.deepEqual((await api('/favorites',undefined,firstToken)).data.favorites,[{teamId,name:'New Zealand'}]);
 assert.deepEqual((await api('/favorites',undefined,secondToken)).data.favorites,[]);
 assert.equal((await api('/favorites/'+teamId,undefined,secondToken,'DELETE')).data.removed,null);
 assert.equal((await api('/favorites',undefined,firstToken)).data.favorites.length,1);
 assert.deepEqual((await api('/favorites/'+teamId,undefined,firstToken,'DELETE')).data.removed,{teamId,name:'New Zealand'});
 assert.deepEqual((await api('/favorites',undefined,firstToken)).data.favorites,[]);
 console.log('PASS: favorite authentication, duplicate prevention, persistence and account isolation.');
}finally{
 if(child.exitCode===null)await new Promise<void>(resolve=>{child.once('exit',()=>resolve());child.kill('SIGTERM')});
}
