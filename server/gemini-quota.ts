import type {Query} from './db';

export type GeminiPriority='interactive'|'background';
export type Transaction=<T>(fn:(query:Query)=>Promise<T>)=>Promise<T>;
export type GeminiQuotaConfig={requestsPerMinute:number;dailyRequests:number;reservedPerMinute:number;reservedDailyRequests:number};
export type QuotaDecision={allowed:boolean;reason?:'retry-after'|'minute-limit'|'daily-limit';retryAfterMs?:number};

const DAY_MS=24*60*60*1000;
const pacificDate=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Los_Angeles',year:'numeric',month:'2-digit',day:'2-digit'});
class QuotaLimitReached extends Error{
 constructor(readonly reason:'minute-limit'|'daily-limit',readonly retryAfterMs:number){super(reason)}
}

function positiveInteger(value:string|undefined,fallback:number){const number=Number(value);return Number.isSafeInteger(number)&&number>0?Math.min(number,1_000_000):fallback}
export function geminiQuotaConfig(env:NodeJS.ProcessEnv=process.env):GeminiQuotaConfig{
 const requestsPerMinute=positiveInteger(env.GEMINI_RPM_LIMIT,5),dailyRequests=positiveInteger(env.GEMINI_DAILY_REQUEST_LIMIT,20);
 return {requestsPerMinute,dailyRequests,reservedPerMinute:Math.min(requestsPerMinute,positiveInteger(env.GEMINI_RESERVED_RPM,1)),reservedDailyRequests:Math.min(dailyRequests,positiveInteger(env.GEMINI_RESERVED_DAILY_REQUESTS,6))};
}

function dateKeyInPacific(timestamp:number){const parts=Object.fromEntries(pacificDate.formatToParts(timestamp).map(part=>[part.type,part.value]));return `${parts.year}-${parts.month}-${parts.day}`}
function minuteKey(timestamp:number){return new Date(Math.floor(timestamp/60_000)*60_000).toISOString()}

function parseDuration(value:unknown):number|null{
 if(typeof value==='number'&&Number.isFinite(value)&&value>=0)return Math.ceil(value*1000);
 if(typeof value!=='string')return null;
 const match=/^(\d+(?:\.\d+)?)s$/.exec(value.trim());
 return match?Math.ceil(Number(match[1])*1000):null;
}

function retryInfoDelay(value:unknown,depth=0):number|null{
 if(depth>10||value===null||value===undefined)return null;
 if(typeof value==='string'){
  try{return retryInfoDelay(JSON.parse(value),depth+1)}catch{
   const start=value.indexOf('{');
   if(start>=0){try{return retryInfoDelay(JSON.parse(value.slice(start)),depth+1)}catch{}}
   return null;
  }
 }
 if(Array.isArray(value)){for(const item of value){const found=retryInfoDelay(item,depth+1);if(found!==null)return found}return null}
 if(typeof value!=='object')return null;
 const object=value as Record<string,unknown>,type=object['@type'];
 if(typeof type==='string'&&type.endsWith('google.rpc.RetryInfo'))return parseDuration(object.retryDelay??object.retry_delay);
 for(const [key,child] of Object.entries(object)){
  if((key==='retryDelay'||key==='retry_delay')&&parseDuration(child)!==null)return parseDuration(child);
  const found=retryInfoDelay(child,depth+1);if(found!==null)return found;
 }
 return null;
}

export function retryInfoDelayMs(error:unknown):number|null{
 if(typeof error!=='object'||error===null)return retryInfoDelay(error);
 const value=error as {message?:unknown;details?:unknown;response?:unknown;headers?:unknown};
 const direct=retryInfoDelay(value.details)??retryInfoDelay(value.response)??retryInfoDelay(value.message);
 if(direct!==null)return Math.min(DAY_MS,direct);
 const headers=value.headers as {get?:(name:string)=>string|null}|Record<string,string>|undefined;
 const retryAfter=typeof headers?.get==='function'?headers.get('retry-after'):headers&&'retry-after'in headers?headers['retry-after']:undefined;
 if(typeof retryAfter==='string'){
  const seconds=Number(retryAfter);
  if(Number.isFinite(seconds)&&seconds>=0)return Math.min(DAY_MS,Math.ceil(seconds*1000));
  const date=Date.parse(retryAfter);
  if(Number.isFinite(date))return Math.min(DAY_MS,Math.max(0,date-Date.now()));
 }
 return null;
}

export class GeminiQuota{
 private lastCleanup=0;
 constructor(private readonly transaction:Transaction,private readonly config:GeminiQuotaConfig,private readonly now:()=>number=Date.now){}

 async acquire(priority:GeminiPriority):Promise<QuotaDecision>{
  const timestamp=this.now(),minute=minuteKey(timestamp),day=dateKeyInPacific(timestamp);
  const minuteLimit=priority==='interactive'?this.config.requestsPerMinute:Math.max(0,this.config.requestsPerMinute-this.config.reservedPerMinute);
  const dailyLimit=priority==='interactive'?this.config.dailyRequests:Math.max(0,this.config.dailyRequests-this.config.reservedDailyRequests);
  try{return await this.transaction(async query=>{
    const [state]=await query('SELECT retry_until FROM gemini_quota_state WHERE id=1 FOR UPDATE');
    const retryUntil=state?.retry_until?new Date(state.retry_until).getTime():0;
    if(retryUntil>timestamp)return {allowed:false,reason:'retry-after',retryAfterMs:retryUntil-timestamp};
    if(!minuteLimit)throw new QuotaLimitReached('minute-limit',60_000-(timestamp%60_000));
    const minuteRows=await query("INSERT INTO gemini_quota_usage(window_type,window_key,requests) VALUES('minute',$1,1) ON CONFLICT(window_type,window_key) DO UPDATE SET requests=gemini_quota_usage.requests+1 WHERE gemini_quota_usage.requests<$2 RETURNING requests",[minute,minuteLimit]);
    if(!minuteRows.length)throw new QuotaLimitReached('minute-limit',60_000-(timestamp%60_000));
    if(!dailyLimit)throw new QuotaLimitReached('daily-limit',DAY_MS);
    const dailyRows=await query("INSERT INTO gemini_quota_usage(window_type,window_key,requests) VALUES('day',$1,1) ON CONFLICT(window_type,window_key) DO UPDATE SET requests=gemini_quota_usage.requests+1 WHERE gemini_quota_usage.requests<$2 RETURNING requests",[day,dailyLimit]);
    if(!dailyRows.length)throw new QuotaLimitReached('daily-limit',DAY_MS);
    if(timestamp-this.lastCleanup>60*60*1000){
     await query("DELETE FROM gemini_quota_usage WHERE (window_type='minute' AND window_key<$1) OR (window_type='day' AND window_key<$2)",[minuteKey(timestamp-24*60*60*1000),dateKeyInPacific(timestamp-2*DAY_MS)]);
     this.lastCleanup=timestamp;
    }
    return {allowed:true};
   })}catch(error){if(error instanceof QuotaLimitReached)return {allowed:false,reason:error.reason,retryAfterMs:error.retryAfterMs};throw error}
 }

 async deferFor(milliseconds:number){
  const retryUntil=new Date(this.now()+Math.max(0,Math.min(DAY_MS,milliseconds)));
  await this.transaction(query=>query('INSERT INTO gemini_quota_state(id,retry_until) VALUES(1,$1) ON CONFLICT(id) DO UPDATE SET retry_until=GREATEST(gemini_quota_state.retry_until,EXCLUDED.retry_until)',[retryUntil]).then(()=>undefined));
 }
}
