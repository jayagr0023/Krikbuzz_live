import test from 'node:test';
import assert from 'node:assert/strict';
import {PGlite} from '@electric-sql/pglite';
import {commentaryOptions,deliver,initial} from '../shared/cricket';
import {validateCommentarySelections} from '../server/ai';
import {CommentaryBatcher} from '../server/commentary-batcher';
import {GeminiQuota,Transaction,geminiQuotaConfig,retryInfoDelayMs} from '../server/gemini-quota';
import type {Query} from '../server/db';

async function quotaStore(){
 const pg=new PGlite('memory://');
 await pg.exec(`CREATE TABLE gemini_quota_usage(window_type text NOT NULL,window_key text NOT NULL,requests integer NOT NULL,PRIMARY KEY(window_type,window_key));
 CREATE TABLE gemini_quota_state(id integer PRIMARY KEY,retry_until timestamptz NOT NULL);
 INSERT INTO gemini_quota_state(id,retry_until) VALUES(1,'epoch');`);
 const transaction:Transaction=<T>(fn:(query:Query)=>Promise<T>)=>pg.transaction(async client=>fn(async(sql,params=[])=> (await client.query(sql,params)).rows as any[]));
 return {transaction,close:()=>pg.close()};
}

function ballBatch(){
 let score=initial();
 return Array.from({length:5},(_,index)=>{const ball=deliver(score,index+1,'4');score=ball.score;return ball});
}

test('commentary batch selections are schema-validated and mapped to local verified options',()=>{
 const balls=ballBatch(),value={selections:balls.map((ball,index)=>({seq:ball.seq,choice:index%2}))};
 const selected=validateCommentarySelections(balls,value);
 assert.deepEqual(selected.map(item=>item.text),balls.map((ball,index)=>commentaryOptions(ball)[index%2]));
 assert.ok(selected.every(item=>item.source==='ai'));
 assert.throws(()=>validateCommentarySelections(balls,{selections:[...value.selections.slice(0,4),value.selections[0]]}));
 assert.throws(()=>validateCommentarySelections(balls,{selections:value.selections.map((item,index)=>index===0?{...item,choice:3}:item)}));
 assert.throws(()=>validateCommentarySelections(balls,{...value,extra:'not allowed'}));
});

test('commentary batcher groups five balls and flushes a four-ball tail asynchronously',async t=>{
 const batches:number[][]=[];
 const batcher=new CommentaryBatcher<number>(async items=>{batches.push(items)},5,15);
 t.after(()=>batcher.drain());
 await Promise.all([1,2,3,4,5].map(item=>batcher.enqueue(item)));
 assert.deepEqual(batches,[[1,2,3,4,5]]);
 await Promise.all([6,7,8,9].map(item=>batcher.enqueue(item)));
 assert.deepEqual(batches[1],[6,7,8,9]);
});

test('quota reservations and minute/day ceilings are shared across limiter instances',async t=>{
 const store=await quotaStore();t.after(store.close);
 let now=Date.parse('2026-12-27T18:00:10Z');
 const config={requestsPerMinute:4,dailyRequests:8,reservedPerMinute:1,reservedDailyRequests:2};
 const first=new GeminiQuota(store.transaction,config,()=>now),second=new GeminiQuota(store.transaction,config,()=>now);
 const initial=await Promise.all(Array.from({length:8},(_,index)=>(index%2?first:second).acquire('background')));
 assert.equal(initial.filter(result=>result.allowed).length,3);
 assert.equal(initial.find(result=>!result.allowed)?.reason,'minute-limit');
 assert.equal((await second.acquire('interactive')).allowed,true);
 assert.equal((await first.acquire('interactive')).reason,'minute-limit');

 now+=60_000;
 const nextMinute=await Promise.all(Array.from({length:4},(_,index)=>(index%2?first:second).acquire('background')));
 assert.equal(nextMinute.filter(result=>result.allowed).length,2);
 assert.equal(nextMinute.find(result=>!result.allowed)?.reason,'daily-limit');
 assert.equal((await first.acquire('interactive')).allowed,true);
 assert.equal((await second.acquire('interactive')).allowed,true);
 now+=60_000;
 assert.equal((await second.acquire('interactive')).reason,'daily-limit');
});

test('daily quota buckets reset at midnight Pacific and 429 cooldown is shared',async t=>{
 const store=await quotaStore();t.after(store.close);
 let now=Date.parse('2026-12-27T07:59:30Z');
 const quota=new GeminiQuota(store.transaction,{requestsPerMinute:5,dailyRequests:2,reservedPerMinute:0,reservedDailyRequests:0},()=>now);
 assert.equal((await quota.acquire('interactive')).allowed,true);
 assert.equal((await quota.acquire('interactive')).allowed,true);
 assert.equal((await quota.acquire('interactive')).reason,'daily-limit');
 now=Date.parse('2026-12-27T08:00:01Z');
 assert.equal((await quota.acquire('interactive')).allowed,true);

 await quota.deferFor(2500);
 const cooling=await quota.acquire('interactive');
 assert.equal(cooling.allowed,false);assert.equal(cooling.reason,'retry-after');assert.equal(cooling.retryAfterMs,2500);
 now+=2501;
 assert.equal((await quota.acquire('interactive')).allowed,true);
});

test('RetryInfo and Retry-After delays are parsed from Gemini API errors',()=>{
 const error=Object.assign(new Error('got status: RESOURCE_EXHAUSTED. {"error":{"details":[{"@type":"type.googleapis.com/google.rpc.RetryInfo","retryDelay":"2.5s"}]}}'),{status:429});
 assert.equal(retryInfoDelayMs(error),2500);
 assert.equal(retryInfoDelayMs({headers:new Headers({'retry-after':'3'})}),3000);
});

test('Gemini quota configuration accepts deployment limits and keeps bounded defaults',()=>{
 assert.deepEqual(geminiQuotaConfig({GEMINI_RPM_LIMIT:'7',GEMINI_DAILY_REQUEST_LIMIT:'80',GEMINI_RESERVED_RPM:'2',GEMINI_RESERVED_DAILY_REQUESTS:'15'} as NodeJS.ProcessEnv),{requestsPerMinute:7,dailyRequests:80,reservedPerMinute:2,reservedDailyRequests:15});
 assert.deepEqual(geminiQuotaConfig({} as NodeJS.ProcessEnv),{requestsPerMinute:5,dailyRequests:20,reservedPerMinute:1,reservedDailyRequests:6});
});
