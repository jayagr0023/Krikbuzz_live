import {execFileSync,spawn} from 'node:child_process';
import {WebSocket} from 'ws';
import {setTimeout as wait} from 'node:timers/promises';
import assert from 'node:assert/strict';

type Usage={rssBytes:number;cpuMs:number};
const scale=process.argv.includes('--scale');
const targets=scale?[50,100,500,1000]:[Number(process.env.LOAD_CLIENTS)||50];
const firstPort=Number(process.env.TEST_LOAD_PORT)||5051;
const percentile=(values:number[],fraction:number)=>values.length?values.slice().sort((a,b)=>a-b)[Math.min(values.length-1,Math.floor(values.length*fraction))]:null;

function processUsage(pid:number):Usage|null{
 try{
  if(process.platform==='win32'){
   const output=execFileSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',`$p=Get-Process -Id ${pid}; Write-Output "$($p.WorkingSet64),$($p.TotalProcessorTime.TotalMilliseconds)"`],{encoding:'utf8',stdio:['ignore','pipe','ignore']}).trim();
   const [rss,cpu]=output.split(',').map(Number);
   return Number.isFinite(rss)&&Number.isFinite(cpu)?{rssBytes:rss,cpuMs:cpu}:null;
  }
  const output=execFileSync('ps',['-o','rss=','-o','cputime=','-p',String(pid)],{encoding:'utf8',stdio:['ignore','pipe','ignore']}).trim();
  const [rss,time]=output.split(/\s+/),parts=(time??'').split(':').map(Number);
  if(!Number.isFinite(Number(rss))||parts.some(part=>!Number.isFinite(part)))return null;
  const seconds=parts.length===3?parts[0]*3600+parts[1]*60+parts[2]:parts.length===2?parts[0]*60+parts[1]:parts[0]??0;
  return {rssBytes:Number(rss)*1024,cpuMs:seconds*1000};
 }catch{return null}
}

async function runTarget(clients:number,port:number){
 const base='http://127.0.0.1:'+port;
 const child=spawn(process.execPath,['--import','tsx','server/index.ts'],{env:{...process.env,PORT:String(port),DATABASE_URL:'',REDIS_URL:'',GEMINI_API_KEY:'',CRICKET_API_KEY:'',YOUTUBE_API_KEY:'',VAPID_PUBLIC_KEY:'',VAPID_PRIVATE_KEY:'',VAPID_SUBJECT:'',PGLITE_PATH:'memory://',SIMULATOR_INTERVAL_MS:'700',JWT_SECRET:'test-only'},stdio:'inherit'});
 const sockets:WebSocket[]=[];
 const latencies:number[]=[];
 const usage:Usage[]=[];
 let sampleTimer:ReturnType<typeof setInterval>|undefined;
 try{
  let start=0;
  for(let i=0;i<100;i++){
   try{start=(await (await fetch(base+'/api/matches')).json()).matches[0].seq;break}
   catch{if(child.exitCode!==null)throw Error(`Server exited with code ${child.exitCode}`);await wait(200)}
  }
  assert.ok(Number.isSafeInteger(start));
  const before=processUsage(child.pid!);if(before)usage.push(before);
  sampleTimer=setInterval(()=>{const sample=processUsage(child.pid!);if(sample)usage.push(sample)},1000);
  const cursors=Array(clients).fill(start),counts=Array(clients).fill(0);
  let sequenceErrors=0;
  function open(index:number){
   const ws=new WebSocket('ws://127.0.0.1:'+port+'/ws?matchId=demo&since='+cursors[index]);
   sockets[index]=ws;
   ws.on('message',raw=>{
    const event=JSON.parse(raw.toString());
    if(event.type!=='ball')return;
    if(event.seq!==cursors[index]+1)sequenceErrors++;
    cursors[index]=event.seq;
    counts[index]++;
    latencies.push(Math.max(0,Date.now()-Date.parse(event.timestamp)));
   });
   return new Promise<void>((resolve,reject)=>{ws.once('open',resolve);ws.once('error',reject)});
  }
  await Promise.all(Array.from({length:clients},(_,index)=>open(index)));
  await wait(1800);
  const disconnected=Math.max(1,Math.floor(clients/10));
  const reconnectIndexes=Array.from({length:disconnected},(_,index)=>index);
  const beforeReconnect=reconnectIndexes.map(index=>cursors[index]);
  await Promise.all(reconnectIndexes.map(index=>new Promise<void>(resolve=>{sockets[index].once('close',()=>resolve());sockets[index].close()})));
  await wait(1400);
  await Promise.all(reconnectIndexes.map(open));
  await wait(1900);
  let minSeq=Math.min(...cursors),maxSeq=Math.max(...cursors);
  const convergenceDeadline=Date.now()+10000;
  while(maxSeq-minSeq>1&&Date.now()<convergenceDeadline){await wait(500);minSeq=Math.min(...cursors);maxSeq=Math.max(...cursors)}
  assert.ok(minSeq>start+3,`expected sequence progress from ${start}, ended at ${minSeq}`);
  assert.equal(sequenceErrors,0,'clients must receive contiguous, deduplicated sequences');
  assert.ok(reconnectIndexes.every((index,position)=>cursors[index]>beforeReconnect[position]),'reconnected clients must advance after reconnect');
  const after=processUsage(child.pid!);if(after)usage.push(after);
  return {
   clients,
   receivedEvents:counts.reduce((sum,count)=>sum+count,0),
   sequenceErrors,
   reconnected:disconnected,
   reconnectAdvanced:reconnectIndexes.filter((index,position)=>cursors[index]>beforeReconnect[position]).length,
   finalMinSeq:minSeq,
   finalMaxSeq:maxSeq,
   sequenceLag:maxSeq-minSeq,
   clientsAtHead:cursors.filter(cursor=>cursor===maxSeq).length,
   eventLatencyP95Ms:percentile(latencies,.95),
   serverPeakWorkingSetMiB:usage.length?Math.round(Math.max(...usage.map(sample=>sample.rssBytes))/1024/1024*10)/10:null,
   serverCpuSeconds:usage.length>=2?Math.round((Math.max(...usage.map(sample=>sample.cpuMs))-Math.min(...usage.map(sample=>sample.cpuMs)))/100)/10:null,
   resourceMetricSource:process.platform==='win32'?'Get-Process sample':'ps sample'
  };
 }finally{
  if(sampleTimer)clearInterval(sampleTimer);
  for(const socket of sockets)socket?.close();
  child.kill('SIGTERM');
 }
}

const results=[];
for(const [index,clients] of targets.entries()){
 assert.ok(Number.isSafeInteger(clients)&&clients>0&&clients<=2000,'client target must be from 1 to 2000');
 results.push(await runTarget(clients,firstPort+index));
}
console.log(JSON.stringify({mode:scale?'local-scale':'single-target',results,note:'Single-instance local PGlite test; resource samples are approximate and do not establish production capacity.'},null,2));
