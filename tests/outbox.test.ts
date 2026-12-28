import test from 'node:test';
import assert from 'node:assert/strict';
import {PGlite} from '@electric-sql/pglite';
import {claimOutbox,markOutboxPublished,releaseOutboxClaims,type OutboxTransaction} from '../server/outbox';
import type {Query} from '../server/db';

test('outbox claims are unique across concurrent workers and can be acknowledged',async t=>{
 const pg=new PGlite('memory://');
 t.after(()=>pg.close());
 await pg.exec(`CREATE TABLE outbox(id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,event jsonb NOT NULL,published boolean NOT NULL DEFAULT false,claim_token text,claimed_until timestamptz);
 INSERT INTO outbox(event) VALUES ('{"seq":1}'),('{"seq":2}'),('{"seq":3}'),('{"seq":4}');`);
 const transaction:OutboxTransaction=<T>(fn:(query:Query)=>Promise<T>)=>pg.transaction(async client=>fn(async(sql,params=[])=> (await client.query(sql,params)).rows as any[]));
 const query:Query=async(sql,params=[])=> (await pg.query(sql,params)).rows as any[];
 const [first,second]=await Promise.all([claimOutbox(transaction,'worker-a',2),claimOutbox(transaction,'worker-b',2)]);
 const claimed=[...first,...second];
 assert.equal(claimed.length,4);
 assert.equal(new Set(claimed.map(row=>String(row.id))).size,4);
 assert.notEqual(first[0].id,second[0].id);
 assert.equal(await markOutboxPublished(query,first[0].id,'worker-a'),true);
 assert.equal(await markOutboxPublished(query,first[0].id,'worker-a'),false);
 await releaseOutboxClaims(query,'worker-b');
 const retry=await claimOutbox(transaction,'worker-c',4);
 assert.equal(retry.length,second.length);
});

test('outbox claim batch size is bounded',async()=>{
 const transaction:OutboxTransaction=async fn=>fn(async()=>[]);
 assert.throws(()=>claimOutbox(transaction,'worker',0),/between 1 and 500/);
 assert.throws(()=>claimOutbox(transaction,'worker',501),/between 1 and 500/);
});
