/** Score snapshots supplied by CricketData.org. Never treat a fixture clock or demo value as a delivery. */
export type MatchState='live'|'break'|'upcoming'|'completed'|'unknown';
export type RealInnings={name:string;runs:number;wickets:number;overs:string|null;legalBalls:number|null;runRate:number|null};
export type LiveMatchUpdate={id:string;innings:string;observedAt:string;previousRuns:number|null;previousWickets:number|null;runs:number;wickets:number;previousOvers:string|null;overs:string|null};
export function observeScoreSnapshot(previous:RealInnings[],current:RealInnings[],observedAt:string):{updates:LiveMatchUpdate[];snapshot:RealInnings[]}{
 const previousByName=new Map(previous.map(innings=>[innings.name,innings])),latest=new Map(previousByName),updates:LiveMatchUpdate[]=[];
 for(const innings of current){
  const before=previousByName.get(innings.name);
  if(!before){
   latest.set(innings.name,innings);
   if(innings.runs>0||innings.wickets>0||innings.overs!==null)updates.push({id:`${innings.name}:${observedAt}`,innings:innings.name,observedAt,previousRuns:null,previousWickets:null,runs:innings.runs,wickets:innings.wickets,previousOvers:null,overs:innings.overs});
   continue;
  }
  if(innings.runs<before.runs||innings.wickets<before.wickets||(before.legalBalls!==null&&innings.legalBalls!==null&&innings.legalBalls<before.legalBalls))continue;
  const accepted=innings.legalBalls===null&&before.legalBalls!==null?{...innings,overs:before.overs,legalBalls:before.legalBalls,runRate:before.runRate}:innings;
  const scoreChanged=accepted.runs!==before.runs||accepted.wickets!==before.wickets,oversChanged=accepted.overs!==null&&accepted.overs!==before.overs;
  if(scoreChanged||oversChanged)updates.push({id:`${innings.name}:${observedAt}`,innings:innings.name,observedAt,previousRuns:before.runs,previousWickets:before.wickets,runs:accepted.runs,wickets:accepted.wickets,previousOvers:before.overs,overs:accepted.overs});
  latest.set(innings.name,accepted);
 }
 return {updates,snapshot:[...latest.values()]};
}
export type RealProvider='CricketData.org'|'SportScore';
export type RealMatch={id:string;name:string;teams:string[];teamIds?:string[];format:string;venue:string|null;startsAt:string|null;status:string;state:MatchState;innings:RealInnings[];competition?:string;seriesId?:string;fantasyEnabled?:boolean;provider?:RealProvider;teamLogos?:[string|null,string|null];providerSlug?:string};
export type FavoriteTeam={teamId:string;name:string};
export function displayMatchStatus(match:Pick<RealMatch,'status'|'teams'>){
 const innings=match.status.match(/^(\d+(?:st|nd|rd|th)\s+innings)\s*\((home|away)\)$/i);
 if(!innings)return match.status;
 const team=match.teams[innings[2].toLowerCase()==='home'?0:1];
 return team?`${innings[1]} · ${team}`:innings[1];
}
export function stableTeamId(name:string){
 const normalized=name.normalize('NFKD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/&/g,' and ').replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'');
 const fallback=Array.from(name.normalize('NFC'),char=>char.codePointAt(0)!.toString(16)).join('-');
 return 'team-'+(normalized||'u-'+fallback);
}
export type MatchListFilter='All matches'|'Live now'|'Upcoming'|'Results';
export function filterRealMatches(matches:RealMatch[],filter:MatchListFilter,format:string,search:string,favoriteTeamIds:string[],favoritesOnly:boolean){
 const term=search.trim().toLowerCase();
 return matches.filter(match=>(filter==='All matches'||filter==='Live now'&&['live','break'].includes(match.state)||filter==='Upcoming'&&match.state==='upcoming'||filter==='Results'&&match.state==='completed')&&(!favoritesOnly||match.teams.some((team,index)=>favoriteTeamIds.includes(match.teamIds?.[index]??stableTeamId(team))))&&(format==='All formats'||match.format===format)&&[match.name,...match.teams,match.competition??'',match.venue??''].join(' ').toLowerCase().includes(term));
}
export type CricketDataQuota={used:number;limit:number;remaining:number};
export type RealFeed={state:'ok'|'unconfigured'|'error'|'stale';source:RealProvider;checkedAt:string|null;refreshSeconds:number;matches:RealMatch[];message:string;limited?:boolean;quota?:CricketDataQuota};
type Fetcher=typeof fetch;
const own=(v:unknown):Record<string,unknown>=>v&&typeof v==='object'&&!Array.isArray(v)?v as Record<string,unknown>:{};
const str=(v:unknown,max=240)=>typeof v==='string'?v.trim().slice(0,max):'';
const whole=(value:unknown):value is number=>typeof value==='number'&&Number.isSafeInteger(value)&&value>=0;
const CRICKETDATA_DAILY_LIMIT=100,CRICKETDATA_BASE='https://api.cricapi.com/v1/';
type QuotaState={day:string;used:number;limit:number};
const quotaByKey=new Map<string,QuotaState>();
function quotaState(key:string):QuotaState{
 const day=new Date().toISOString().slice(0,10),old=quotaByKey.get(key);
 if(old?.day===day)return old;
 const fresh={day,used:0,limit:CRICKETDATA_DAILY_LIMIT};quotaByKey.set(key,fresh);return fresh;
}
export function cricketDataQuota(key:string):CricketDataQuota{
 const q=quotaState(key),limit=Math.min(CRICKETDATA_DAILY_LIMIT,q.limit),used=q.used;
 return {used,limit,remaining:Math.max(0,limit-used)};
}
function reserveCricketDataRequest(key:string){
 const q=quotaState(key),limit=Math.min(CRICKETDATA_DAILY_LIMIT,q.limit);
 if(q.used>=limit)return false;q.used++;return true;
}
function recordCricketDataQuota(key:string,info:Record<string,unknown>){
 const q=quotaState(key);
 if(whole(info.hitsToday))q.used=Math.max(q.used,info.hitsToday);
 if(whole(info.hitsLimit)&&info.hitsLimit>0)q.limit=Math.min(CRICKETDATA_DAILY_LIMIT,info.hitsLimit);
}
async function cricketDataGet(path:string,key:string,params:Record<string,string>,request:Fetcher){
 if(!reserveCricketDataRequest(key))throw new Error('CricketData daily quota exhausted');
 const url=new URL(CRICKETDATA_BASE+path);url.searchParams.set('apikey',key);
 for(const [name,value] of Object.entries(params))url.searchParams.set(name,value);
 const response=await request(url,{headers:{Accept:'application/json'},signal:AbortSignal.timeout(9000)});
 const body=own(await response.json());recordCricketDataQuota(key,own(body.info));
 if(!response.ok||body.status!=='success')throw new Error('CricketData request failed');
 return body;
}
export function parseOvers(value:unknown):{overs:string;legalBalls:number}|null{
 if(typeof value!=='number'&&typeof value!=='string')return null;
 const m=String(value).match(/^(\d+)(?:\.([0-5]))?$/);if(!m)return null;
 const n=Number(m[1]),b=Number(m[2]??'0');if(!Number.isSafeInteger(n)||n>2000)return null;
 return {overs:n+'.'+b,legalBalls:n*6+b};
}
function startDate(value:unknown){const s=str(value,100);if(!s)return null;let iso=s;if(/^\d{4}-\d{2}-\d{2}T\d\d:\d\d(?::\d\d(?:\.\d+)?)?$/.test(s))iso+='Z';const t=Date.parse(iso);return Number.isFinite(t)?new Date(t).toISOString():null}
function matchState(m:Record<string,unknown>,status:string):MatchState{
 if(m.matchEnded===true||/\b(won by|match drawn|match tied|match ended|no result|abandoned|cancelled|canceled|completed|forfeit)\b/i.test(status))return 'completed';
 if(m.matchStarted===false||/\b(yet to (?:begin|start)|not started|scheduled|match starts|upcoming)\b/i.test(status))return 'upcoming';
 if(/\b(stumps|rain delay|bad light|lunch|tea break|innings break|close of play|day \d+ finished|delay(?:ed)?|interruption|suspended)\b/i.test(status))return 'break';
 if(m.matchStarted===true||/\b(in progress|live|in play|need \d+ runs|trail by|lead by)\b/i.test(status))return 'live';
 return 'unknown';
}
export function normalizeMatch(input:unknown):RealMatch|null{
 const m=own(input),id=str(m.id,100),name=str(m.name,220),status=str(m.status,240)||'Status not supplied';
 if(!id||!name||!Array.isArray(m.teams))return null;
 const teams=m.teams.map(t=>str(t,100)).filter(Boolean).slice(0,2);if(teams.length!==2)return null;
 const innings=(Array.isArray(m.score)?m.score:[]).flatMap(raw=>{const i=own(raw),name=str(i.inning,140);if(!name||!whole(i.r)||!whole(i.w)||i.w>10)return [];
  const over=parseOvers(i.o);return [{name,runs:i.r,wickets:i.w,overs:over?.overs??null,legalBalls:over?.legalBalls??null,runRate:over?.legalBalls?Math.round(i.r*600/over.legalBalls)/100:null}];
 }).slice(0,8);
 const competition=str(m.seriesName??m.series_name??m.competition??m.series,150);
 const seriesId=str(m.series_id??m.seriesId,100);
 return {id,name,teams,teamIds:teams.map(stableTeamId),format:(str(m.matchType,30)||'Cricket').toUpperCase(),venue:str(m.venue,150)||null,startsAt:startDate(m.dateTimeGMT),status,state:matchState(m,status),innings,...(competition?{competition}:{}),...(seriesId?{seriesId}:{}),...(typeof m.fantasyEnabled==='boolean'?{fantasyEnabled:m.fantasyEnabled}:{})};
}
export function normalizeCricketDataMatch(input:unknown):RealMatch|null{
 const match=normalizeMatch(input);if(!match)return null;
 return {...match,id:'cricketdata:'+match.id,provider:'CricketData.org'};
}
function teamKey(name:string){return name.normalize('NFKD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/&/g,' and ').replace(/[^a-z0-9]+/g,' ').trim().replace(/\s+/g,' ')}
function formatKey(format:string){
 const value=format.toUpperCase().replace(/[^A-Z0-9]/g,'');
 if(value==='T20'||value==='T20I')return 'T20';
 if(value==='ODI'||value==='ONEDAY'||value==='LISTA')return 'ODI';
 if(value==='TEST'||value==='FIRSTCLASS'||value==='MULTIDAY')return 'TEST';
 return value||null;
}
/** Require the same teams, format and scheduled start; reject known series mismatches. */
export function sameCricketFixture(primary:RealMatch,supplement:RealMatch):boolean{
 if(!primary.startsAt||!supplement.startsAt||primary.teams.length!==2||supplement.teams.length!==2)return false;
 const a=primary.teams.map(teamKey).sort(),b=supplement.teams.map(teamKey).sort();
 if(a[0]!==b[0]||a[1]!==b[1])return false;
 const primaryFormat=formatKey(primary.format),supplementFormat=formatKey(supplement.format);
 if(!primaryFormat||!['T20','ODI','TEST'].includes(primaryFormat)||primaryFormat!==supplementFormat)return false;
 const timeDelta=Math.abs(Date.parse(primary.startsAt)-Date.parse(supplement.startsAt));
 if(!Number.isFinite(timeDelta)||timeDelta>15*60*1000)return false;
 if(primary.competition&&supplement.competition&&teamKey(primary.competition)!==teamKey(supplement.competition))return false;
 return true;
}
/** Free-plan list refresh is at least hourly and defaults to four requests per day. */
export function refreshPeriod(value?:string):number{
 const n=Number(value);return value&&Number.isFinite(n)?Math.max(3600,Math.min(86400,Math.floor(n))):21600;
}
export function emptyRealFeed(refreshSeconds=21600):RealFeed{return {state:'unconfigured',source:'CricketData.org',checkedAt:null,refreshSeconds,matches:[],message:'The optional CricketData.org fallback key is not configured.'}}
export async function loadRealMatches(key:string|undefined,seconds=21600,request:Fetcher=fetch):Promise<RealFeed>{
 if(!key)return emptyRealFeed(seconds);
 const checkedAt=new Date().toISOString();
 try{
  const body=await cricketDataGet('currentMatches',key,{offset:'0'},request);
  if(!Array.isArray(body.data))throw Error('CricketData returned invalid matches');
  const normalized=(body.data as unknown[]).map(normalizeCricketDataMatch).filter((m):m is RealMatch=>m!==null);
  if(body.data.length&&normalized.length===0)throw Error('Provider returned no recognized matches');
  const matches=[...new Map(normalized.map(m=>[m.id,m])).values()];
  const total=own(body.info).totalRows,limited=typeof total==='number'&&total>body.data.length;
  const order:Record<MatchState,number>={live:0,break:1,upcoming:2,unknown:3,completed:4};
  matches.sort((a,b)=>order[a.state]-order[b.state]||((a.startsAt??'').localeCompare(b.startsAt??''))||a.name.localeCompare(b.name));
  return {state:'ok',source:'CricketData.org',checkedAt,refreshSeconds:seconds,matches,limited,quota:cricketDataQuota(key),message:limited?'Displaying the first CricketData.org provider page.':'Scores reflect the latest data supplied by CricketData.org.'};
 }catch{
  const quota=cricketDataQuota(key),message=quota.remaining===0?'CricketData.org daily request budget is exhausted.':'The fallback score-data provider could not be reached or the key may be unavailable.';
  return {state:'error',source:'CricketData.org',checkedAt,refreshSeconds:seconds,matches:[],quota,message};
 }
}
type CacheEntry={key:string;until:number;feed:RealFeed;lastGood:RealFeed|null};
let cache:CacheEntry|null=null;let inFlight:{key:string;promise:Promise<RealFeed>}|null=null;
export async function cachedRealMatches(key:string|undefined,interval?:string,request:Fetcher=fetch):Promise<RealFeed>{
 const seconds=refreshPeriod(interval);if(!key)return emptyRealFeed(seconds);
 const cacheKey=key+':'+seconds;if(cache?.key===cacheKey&&cache.until>Date.now())return cache.feed;
 if(inFlight?.key===cacheKey)return inFlight.promise;
 const previous=cache?.key===cacheKey?cache.lastGood:null;
 const promise=loadRealMatches(key,seconds,request).then(feed=>{
  const lastGood=feed.state==='ok'?feed:previous;
  const result:RealFeed=feed.state==='error'&&lastGood?{...lastGood,state:'stale',quota:feed.quota??lastGood.quota,message:feed.message}:feed;
   const ttl=feed.state==='error'?Math.min(seconds,3600):seconds;
   cache={key:cacheKey,until:Date.now()+ttl*1000,feed:result,lastGood};
  return result;
 }).finally(()=>{if(inFlight?.promise===promise)inFlight=null});
 inFlight={key:cacheKey,promise};return promise;
}
export type CricketDataInfoResult={state:'ok'|'unavailable'|'quota-exhausted'|'not-configured';match:RealMatch|null;toss:string|null;quota:CricketDataQuota|null};
const MATCH_INFO_TTL=6*60*60*1000,MATCH_INFO_ERROR_TTL=60*60*1000;
const matchInfoCache=new Map<string,{until:number;value:CricketDataInfoResult}>(),matchInfoPending=new Map<string,Promise<CricketDataInfoResult>>();
export async function cachedCricketDataMatchInfo(id:string,key:string|undefined,request:Fetcher=fetch):Promise<CricketDataInfoResult>{
 if(!key)return {state:'not-configured',match:null,toss:null,quota:null};
 if(!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(id))return {state:'unavailable',match:null,toss:null,quota:cricketDataQuota(key)};
 const cacheKey=key+':'+id.toLowerCase(),cached=matchInfoCache.get(cacheKey);
 if(cached&&cached.until>Date.now())return cached.value;
 const pending=matchInfoPending.get(cacheKey);if(pending)return pending;
 const promise=(async():Promise<CricketDataInfoResult>=>{
  try{
   const body=await cricketDataGet('match_info',key,{offset:'0',id},request),raw=own(body.data),match=normalizeCricketDataMatch(raw);
   if(!match||match.id.toLowerCase()!=='cricketdata:'+id.toLowerCase())throw Error('CricketData match id mismatch');
   const winner=str(raw.tossWinner,110),choice=str(raw.tossChoice,40),toss=winner&&choice?winner+' elected to '+choice+'.':winner?winner+' won the toss.':null;
   return {state:'ok',match,toss,quota:cricketDataQuota(key)};
  }catch(error){
   const quota=cricketDataQuota(key),state=error instanceof Error&&error.message==='CricketData daily quota exhausted'?'quota-exhausted':'unavailable';
   return {state,match:null,toss:null,quota};
  }
 })().then(value=>{
  const ttl=value.state==='ok'?MATCH_INFO_TTL:value.state==='quota-exhausted'?Math.max(1000,Date.parse(new Date().toISOString().slice(0,10)+'T23:59:59.999Z')-Date.now()):MATCH_INFO_ERROR_TTL;
  matchInfoCache.set(cacheKey,{value,until:Date.now()+ttl});
  while(matchInfoCache.size>128)matchInfoCache.delete(matchInfoCache.keys().next().value!);
  return value;
 }).finally(()=>matchInfoPending.delete(cacheKey));
 matchInfoPending.set(cacheKey,promise);return promise;
}
export type CricketDataCandidateResult={state:'matched'|'unmatched'|'unavailable'|'quota-exhausted'|'not-configured';match:RealMatch|null;quota:CricketDataQuota|null};
export async function findCricketDataCandidate(match:RealMatch,key:string|undefined,interval?:string,request:Fetcher=fetch):Promise<CricketDataCandidateResult>{
 if(!key)return {state:'not-configured',match:null,quota:null};
 const feed=await cachedRealMatches(key,interval,request),candidates=feed.matches.filter(candidate=>sameCricketFixture(match,candidate));
 if(feed.state==='error')return {state:feed.quota?.remaining===0?'quota-exhausted':'unavailable',match:null,quota:feed.quota??cricketDataQuota(key)};
 return candidates.length===1?{state:'matched',match:candidates[0],quota:feed.quota??cricketDataQuota(key)}:{state:'unmatched',match:null,quota:feed.quota??cricketDataQuota(key)};
}
export function answerFromSnapshot(match:RealMatch,question:string):string{
 const q=question.toLowerCase();
 if(/top scor|highest scor|batter|batsman|bowler|most wickets|player|commentary|last ball|next ball|prediction|probability|who will win/.test(q))return 'The current provider snapshot does not include individual player or ball-by-ball statistics, so I cannot answer that reliably.';
 if(/when|time|start/.test(q))return match.startsAt?'Scheduled start: '+new Date(match.startsAt).toISOString().replace('T',' ').replace('.000Z',' UTC')+'.':'The provider has not supplied a start time.';
 if(/where|venue|stadium/.test(q))return match.venue?'Venue: '+match.venue+'.':'The venue is not available.';
 if(/result|won|winning|status/.test(q))return 'Provider status: '+match.status+'.';
 if(/score|run|wicket|over|innings|rate/.test(q)){
  return match.innings.length?match.innings.map(i=>i.name+': '+i.runs+'/'+i.wickets+(i.overs?' ('+i.overs+' overs)':'')+(i.runRate!==null?' · Run rate '+i.runRate.toFixed(2):'')).join('; ')+'.':'No innings score has been supplied yet.';
 }
 return 'I can answer about the reported score, overs, run rate, match status, start time and venue. The stored snapshot does not answer this question.';
}
