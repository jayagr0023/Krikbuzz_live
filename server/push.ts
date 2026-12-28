import * as webpush from 'web-push';
import {z} from 'zod';
import type {Query} from './db';
import type {Ball} from '../shared/cricket';
const pushHost=(value:string)=>{try{const u=new URL(value);const host=u.hostname.toLowerCase();return u.protocol==='https:'&&!u.username&&!u.password&&(!u.port||u.port==='443')&&(host==='fcm.googleapis.com'||host==='android.googleapis.com'||host==='web.push.apple.com'||host==='updates.push.services.mozilla.com'||host.endsWith('.push.services.mozilla.com')||host.endsWith('.notify.windows.com')||host.endsWith('.push.apple.com'))}catch{return false}};
export const subscriptionSchema=z.object({endpoint:z.string().url().max(2048).refine(pushHost),expirationTime:z.number().nullable().optional(),keys:z.object({p256dh:z.string().regex(/^[A-Za-z0-9_-]{80,100}={0,2}$/),auth:z.string().regex(/^[A-Za-z0-9_-]{20,30}={0,2}$/)})});
export const pushEnabled=!!(process.env.VAPID_PUBLIC_KEY&&process.env.VAPID_PRIVATE_KEY&&process.env.VAPID_SUBJECT);
if(pushEnabled)webpush.setVapidDetails(process.env.VAPID_SUBJECT!,process.env.VAPID_PUBLIC_KEY!,process.env.VAPID_PRIVATE_KEY!);
async function pushMatchEvent(q:Query,b:Ball,eventType:'wicket'|'result'){
 if(!pushEnabled||eventType==='wicket'&&!b.isWicket||eventType==='result'&&b.score.status!=='complete')return;
 const rows=await q('SELECT endpoint,subscription FROM push_subscriptions');
 // Small batches avoid unbounded outbound network requests.
 for(let i=0;i<rows.length;i+=25){const results=await Promise.allSettled(rows.slice(i,i+25).map(async row=>{
  if(!pushHost(row.endpoint))return;
  const claimed=await q('INSERT INTO push_delivery(endpoint,match_id,event_type,seq) VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING RETURNING endpoint',[row.endpoint,b.matchId,eventType,b.seq]);if(!claimed.length)return;
  const title=eventType==='wicket'?'Wicket! '+b.batter:'Match result';
  const body=eventType==='wicket'?b.commentary+' • '+b.score.runs+'/'+b.score.wickets:b.score.result??'The simulated match has finished.';
  try{await webpush.sendNotification(row.subscription,JSON.stringify({title,body,seq:b.seq,eventType,url:'/?view=demo'}),{TTL:60,timeout:7000})}
  catch(error){const status=(error as {statusCode?:number}).statusCode;if(status===404||status===410)await q('DELETE FROM push_subscriptions WHERE endpoint=$1',[row.endpoint]);else{await q('DELETE FROM push_delivery WHERE endpoint=$1 AND match_id=$2 AND event_type=$3 AND seq=$4',[row.endpoint,b.matchId,eventType,b.seq]);throw error}}
 }));const failed=results.filter((result):result is PromiseRejectedResult=>result.status==='rejected');if(failed.length)throw new AggregateError(failed.map(result=>result.reason),'One or more push notifications failed')}
}
export function pushWicket(q:Query,b:Ball){return pushMatchEvent(q,b,'wicket')}
export function pushResult(q:Query,b:Ball){return pushMatchEvent(q,b,'result')}
