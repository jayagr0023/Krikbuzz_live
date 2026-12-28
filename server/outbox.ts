import type {Query} from './db';

export type OutboxTransaction=<T>(fn:(query:Query)=>Promise<T>)=>Promise<T>;
export type OutboxRow={id:number|string;event:any};

export function claimOutbox(transaction:OutboxTransaction,claimToken:string,limit=100):Promise<OutboxRow[]>{
 if(!Number.isSafeInteger(limit)||limit<1||limit>500)throw Error('Outbox claim limit must be between 1 and 500');
 return transaction(async query=>{
  const rows=await query('SELECT id,event FROM outbox WHERE NOT published AND (claimed_until IS NULL OR claimed_until<now()) ORDER BY id LIMIT $1 FOR UPDATE SKIP LOCKED',[limit]) as OutboxRow[];
  for(const row of rows)await query("UPDATE outbox SET claim_token=$2,claimed_until=now()+interval '60 seconds' WHERE id=$1",[row.id,claimToken]);
  return rows;
 });
}

export async function markOutboxPublished(query:Query,id:number|string,claimToken:string){
 const rows=await query('UPDATE outbox SET published=true,claim_token=NULL,claimed_until=NULL WHERE id=$1 AND claim_token=$2 RETURNING id',[id,claimToken]);
 return rows.length===1;
}

export function releaseOutboxClaims(query:Query,claimToken:string){
 return query('UPDATE outbox SET claim_token=NULL,claimed_until=NULL WHERE claim_token=$1 AND NOT published',[claimToken]);
}
