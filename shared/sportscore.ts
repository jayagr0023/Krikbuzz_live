/** SportScore's documented, key-free cricket API. Only normalized match data is returned to the UI.
 * Terms: https://sportscore.com/developers/terms/ — visible attribution, cache and fair use.
 */
import {parseOvers,answerFromSnapshot,findCricketDataCandidate,cachedCricketDataMatchInfo,sameCricketFixture,stableTeamId,type CricketDataQuota,type RealMatch,type RealInnings,type RealFeed,type MatchState} from './real-matches';
const BASE='https://sportscore.com/api/v1/';
export const SPORTSCOREREFRESH=60;
export const SPORTDETAILREFRESH=30;
const record=(v:unknown):Record<string,unknown>=>v&&typeof v==='object'&&!Array.isArray(v)?v as Record<string,unknown>:{};
const text=(v:unknown,n=240)=>typeof v==='string'?v.trim().slice(0,n):'';
const uint=(v:unknown):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=0;
const dateTime=(v:unknown)=>{const s=text(v,100);const t=Date.parse(s);return s&&Number.isFinite(t)?new Date(t).toISOString():null};
const logo=(v:unknown)=>{try{const u=new URL(text(v,400));return u.protocol==='https:'&&u.hostname==='img.thesports.com'?u.href:null}catch{return null}};
const supportedSlug=(s:string)=>/^[a-z0-9-]{1,150}$/.test(s);
const stateOrder:Record<MatchState,number>={live:0,break:1,upcoming:2,unknown:3,completed:4};
export const utcDay=(now=Date.now())=>new Date(now).toISOString().slice(0,10);
export function validFixtureDay(day:string|null,now=Date.now()):boolean{
 if(!day||!/^\d{4}-\d{2}-\d{2}$/.test(day))return false;const time=Date.parse(day+'T00:00:00Z');if(!Number.isFinite(time)||utcDay(time)!==day)return false;
 const base=Date.parse(utcDay(now)+'T00:00:00Z');return time>=base-31*86400000&&time<=base+14*86400000;
}
function formatOf(competition:string,explicit:unknown){
 const name=text(explicit,30).toUpperCase();if(['TEST','ODI','T20','T20I','FIRST-CLASS','LIST A','ONE-DAY','MULTI-DAY','T10'].includes(name))return name;
 if(/\btest\b/i.test(competition))return 'TEST';
 if(/\bodi\b|one[- ]day|list a/i.test(competition))return 'ODI';
 if(/\bt20i?\b|big bash|premier league|super smash|sa20|t20 blast|super league/i.test(competition))return 'T20';
 return 'CRICKET';
}
export function sportMatch(input:unknown):RealMatch|null{
 const m=record(input),home=text(m.home,110),away=text(m.away,110),startsAt=dateTime(m.time),competition=text(m.competition,150);
 const slugMatch=text(m.url,250).match(/^\/cricket\/match\/([a-z0-9-]+)\/?$/);const slug=slugMatch?.[1]??'';
 if(!home||!away||!startsAt||!supportedSlug(slug))return null;
 const rawStatus=text(m.status,50).toLowerCase(),statusText=text(m.status_text,150),result=text(m.result_text,200);
 const state:MatchState=rawStatus==='finished'||/\b(cancelled|canceled|abandoned|no result|match drawn|match tied)\b/i.test(statusText)?'completed':rawStatus==='upcoming'?'upcoming':rawStatus==='live'&&/end of day|stumps|rain|bad light|lunch|tea(?: break)?|innings break|interrupt|suspend|delay|break/i.test(statusText)?'break':rawStatus==='live'?'live':/postponed|not started/i.test(statusText)?'upcoming':'unknown';
 const innings:RealInnings[]=[];
 for(const [side,team] of [['home',home],['away',away]] as const){
  const list=m[side+'_innings'];if(!Array.isArray(list))continue;
  let index=0,superIndex=0;
  for(const raw of list.slice(0,8)){const row=record(raw),over=parseOvers(row.overs);
   if(!uint(row.runs)||!uint(row.wickets)||row.wickets>10)continue;
   // Provider inserts 0/0 at 0 overs as a placeholder before the opposing side bats.
   if(row.runs===0&&row.wickets===0&&over?.legalBalls===0)continue;
   const name=team+(row.super_over===true?' Super Over '+(++superIndex):' Innings '+(++index));
   innings.push({name,runs:row.runs,wickets:row.wickets,overs:over?.overs??null,legalBalls:over?.legalBalls??null,runRate:over?.legalBalls?Math.round(row.runs*600/over.legalBalls)/100:null});
  }
 }
 return {id:'sportscore:'+slug+':'+startsAt,provider:'SportScore',providerSlug:slug,name:home+' vs '+away,teams:[home,away],teamIds:[stableTeamId(home),stableTeamId(away)],format:formatOf(competition,m.match_type),venue:text(m.venue,150)||null,startsAt,status:result||statusText||rawStatus||'Status not supplied',state,innings,competition:competition||undefined,teamLogos:[logo(m.home_logo),logo(m.away_logo)]};
}
async function providerGet(path:string,params:Record<string,string>,request:typeof fetch){
 const url=new URL(BASE+path);for(const [k,v] of Object.entries(params))url.searchParams.set(k,v);
 const res=await request(url,{headers:{Accept:'application/json','User-Agent':'KrikbuzzLive/1.0'},signal:AbortSignal.timeout(8000)});
 if(!res.ok)throw Error('Score provider unavailable');return record(await res.json());
}
export function emptySportFeed(message='Connecting to SportScore…'):RealFeed{
 return {source:'SportScore',state:'error',checkedAt:null,refreshSeconds:SPORTSCOREREFRESH,matches:[],message};
}
async function loadRows(path:string,params:Record<string,string>,request:typeof fetch){
 const body=await providerGet(path,params,request);
 if(body.sport!=='cricket'||!Array.isArray(body.matches))throw Error('Invalid cricket list');
 const matches=body.matches.map(sportMatch).filter((m):m is RealMatch=>m!==null);
 if(body.matches.length&&!matches.length)throw Error('Invalid match rows');
 return matches;
}
/** Date view queries one UTC date. Home merges matches in progress (including multi-day Tests) with today's fixtures. */
export async function loadSportScores(day:string|null,request:typeof fetch=fetch):Promise<RealFeed>{
 const checkedAt=new Date().toISOString(),today=utcDay();
 const jobs=day?[loadRows('fixtures/',{sport:'cricket',date:day},request)]:[loadRows('fixtures/',{sport:'cricket',date:today},request),loadRows('cricket/live/',{},request)];
 const outcomes=await Promise.allSettled(jobs);
 if(outcomes.every(x=>x.status==='rejected'))return {...emptySportFeed('Live score provider is temporarily unavailable. Retry to refresh the match list.'),checkedAt};
 const matchMap=new Map<string,RealMatch>();
 for(const r of outcomes)if(r.status==='fulfilled')for(const m of r.value){const old=matchMap.get(m.id);if(old?.state==='completed'&&m.state!=='completed')continue;matchMap.set(m.id,m)}
 const limited=outcomes.some(x=>x.status==='rejected');
 const matches=[...matchMap.values()].sort((a,b)=>stateOrder[a.state]-stateOrder[b.state]||(a.startsAt??'').localeCompare(b.startsAt??'')||a.name.localeCompare(b.name));
 return {source:'SportScore',state:'ok',checkedAt,refreshSeconds:SPORTSCOREREFRESH,matches,limited,message:limited?'Some matches could not be refreshed. The visible scores are from the available provider response.':'Scores automatically refresh every minute.'};
}
type Entry<T>={value:T;until:number;lastGood?:T};
const matchCache=new Map<string,Entry<RealFeed>>(),matchPending=new Map<string,Promise<RealFeed>>();
function prune<T>(cache:Map<string,T>,limit=64){while(cache.size>limit)cache.delete(cache.keys().next().value!)}
export async function cachedSportScores(day:string|null,request:typeof fetch=fetch):Promise<RealFeed>{
 const k=day??'home:'+utcDay(),c=matchCache.get(k);
 if(c&&c.until>Date.now())return c.value;
 const p=matchPending.get(k);if(p)return p;
 const promise=loadSportScores(day,request).then(newValue=>{
  const lastGood=newValue.state==='ok'?newValue:c?.lastGood;
  const value=newValue.state==='error'&&lastGood?{...lastGood,state:'stale' as const,message:'Provider refresh failed. These are last-known scores, not current.'}:newValue;
  matchCache.set(k,{value,lastGood,until:Date.now()+SPORTSCOREREFRESH*1000});prune(matchCache);return value;
 }).finally(()=>matchPending.delete(k));matchPending.set(k,promise);return promise;
}
export type BattingRow={name:string;runs:number;balls:number|null;fours:number|null;sixes:number|null;strikeRate:string|null;dismissal:string|null;out:boolean|null;onStrike:boolean};
export type BowlingRow={name:string;overs:string|null;maidens:number|null;runs:number;wickets:number;economy:string|null;current:boolean};
export type Partnership={batsmen:string[];runs:number;balls:number|null};
export type DetailInnings={number:number;batting:BattingRow[];bowling:BowlingRow[];extras:number|null;partnerships:Partnership[]};
export type SportBall={over:string|null;ball:string|null;runs:number;wicket:boolean;commentary:string|null};
export type CricketDataSupplement={state:'supplemented'|'no-additional-data'|'unmatched'|'unavailable'|'quota-exhausted'|'not-configured';fields:string[];quota:CricketDataQuota|null};
export type SportDetail={state:'ok'|'error'|'mismatch'|'stale';source:'SportScore'|'CricketData.org';match:RealMatch|null;innings:DetailInnings[];ballByBall:SportBall[]|null;currentBowler:string|null;toss:string|null;playingXI:{home:string[]|null;away:string[]|null}|null;checkedAt:string|null;providerUpdatedAt:string|null;message:string;cricketDataSupplement?:CricketDataSupplement};
const numberText=(v:unknown)=>typeof v==='number'&&Number.isFinite(v)?String(v):typeof v==='string'&&/^\d+(?:\.\d+)?$/.test(v)?v:null;
const optionalUInt=(v:unknown)=>uint(v)?v:null;
const ballFields=['balls','deliveries','ball_by_ball','ballByBall'] as const;
function deliveryRows(source:Record<string,unknown>):unknown[]|null{
 for(const key of ballFields)if(Array.isArray(source[key]))return source[key] as unknown[];
 return null;
}
function deliveryPosition(value:unknown):string|null{
 if(typeof value==='number'&&Number.isSafeInteger(value)&&value>=0)return String(value);
 return typeof value==='string'&&/^\d{1,4}$/.test(value)?value:null;
}
function parseDeliveryRows(rows:unknown[]):SportBall[]|null{
 if(!rows.length)return [];
 const deliveries:SportBall[]=[];
 for(const raw of rows){
  const row=record(raw),runsObject=record(row.runs);
  const runs=[row.runs,row.total_runs,row.totalRuns,runsObject.total].find(uint);
  if(typeof runs!=='number')return null;
  const wicketValue=row.wicket??row.is_wicket??row.isWicket;
  const wicket=wicketValue===true||(typeof wicketValue==='string'&&wicketValue.length>0)||(!!wicketValue&&typeof wicketValue==='object'&&Object.keys(record(wicketValue)).length>0)||(typeof row.wickets==='number'&&row.wickets>0)||(Array.isArray(row.wickets)&&row.wickets.length>0);
  deliveries.push({over:deliveryPosition(row.over??row.over_number??row.overNumber),ball:deliveryPosition(row.ball??row.ball_number??row.ballNumber),runs,wicket,commentary:text(row.commentary??row.commentary_text??row.description??row.text,500)||null});
 }
 return deliveries.slice(-12);
}
function parseBallByBall(match:Record<string,unknown>):SportBall[]|null{
 for(const source of [match,record(match.cricket),record(match.scorecard)]){
  const rows=deliveryRows(source);if(rows)return parseDeliveryRows(rows);
 }
 const innings=[record(match.cricket),record(match.scorecard)].flatMap(source=>Array.isArray(source.innings)?source.innings.map(record):[]);
 for(const inning of innings.reverse()){
  const rows=deliveryRows(inning);if(rows)return parseDeliveryRows(rows);
 }
 return null;
}
function playerName(value:unknown):string|null{
 const direct=text(value,110),row=record(value);
 return direct||text(row.name??row.player,110)||null;
}
function currentBowlerName(match:Record<string,unknown>):string|null{
 const scorecard=record(match.scorecard),innings=Array.isArray(scorecard.innings)?scorecard.innings.map(record):[];
 for(const source of [match,record(match.cricket),scorecard,...innings.slice(-1)]){
  const name=playerName(source.current_bowler??source.currentBowler);
  if(name)return name;
 }
 return null;
}
function playerNames(value:unknown):string[]|null{
 const players=Array.isArray(value)?value:(()=>{const row=record(value);return [row.players,row.lineup,row.startXI,row.starting_xi].find(Array.isArray) as unknown[]|undefined})();
 if(!players)return null;
 return players.map(player=>{const row=record(player);return text(player,110)||text(row.name??row.full_name,110)}).filter(Boolean).slice(0,30);
}
function parsePlayingXI(match:Record<string,unknown>):SportDetail['playingXI']{
 const lineups=record(match.lineups);
 const home=playerNames(lineups.home??lineups.home_team??match.home_lineup);
 const away=playerNames(lineups.away??lineups.away_team??match.away_lineup);
 return home||away?{home,away}:null;
}
function parseToss(match:Record<string,unknown>):string|null{
 const value=match.toss_text??match.toss_result??match.toss;
 const direct=text(value,200);if(direct)return direct;
 const row=record(value),winner=text(row.winner??row.team,110),decision=text(row.decision??row.elected,80);
 return winner&&decision?winner+' elected to '+decision+'.':null;
}
function parsePartnerships(value:unknown):Partnership[]{
 if(!Array.isArray(value))return [];
 return value.slice(0,30).flatMap(raw=>{
  const row=record(raw),runs=[row.runs,row.total_runs].find(uint);
  if(typeof runs!=='number')return [];
  const listed=Array.isArray(row.batsmen)?row.batsmen.map(playerName).filter((name):name is string=>!!name):[];
  const batsmen=listed.length?listed:[row.batter1,row.batter2,row.player1,row.player2].map(playerName).filter((name):name is string=>!!name);
  return [{batsmen,runs,balls:optionalUInt(row.balls)}];
 });
}
export type ValidDetailId={source:'SportScore';slug:string;startsAt:string}|{source:'CricketData.org';id:string};
export function validateDetailId(id:string|null):ValidDetailId|null{
 if(!id)return null;
 const cricketData=id.match(/^cricketdata:([a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})$/i);
 if(cricketData)return {source:'CricketData.org',id:cricketData[1]};
 const sportScore=id.match(/^sportscore:([a-z0-9-]{1,150}):(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z)$/);
 return sportScore&&dateTime(sportScore[2])&&validFixtureDay(sportScore[2].slice(0,10))?{source:'SportScore',slug:sportScore[1],startsAt:sportScore[2]}:null;
}
export function normalizeDetail(body:unknown,id:string):SportDetail{
 const payload=record(body),m=record(payload.match),match=sportMatch(m),checkedAt=new Date().toISOString(),providerUpdatedAt=dateTime(payload.updated);
 if(payload.sport!=='cricket'||!match||match.id!==id)return {source:'SportScore',state:'mismatch',match:null,innings:[],ballByBall:null,currentBowler:null,toss:null,playingXI:null,checkedAt,providerUpdatedAt,message:'Detailed scorecard was not supplied for this exact fixture. The match summary remains available.'};
 const raw=record(m.scorecard),innings:DetailInnings[]=[];
 if(Array.isArray(raw.innings))for(const item of raw.innings.slice(0,8)){
  const i=record(item);if(!uint(i.inning)||i.inning===0)continue;
  const batting:BattingRow[]=(Array.isArray(i.batting)?i.batting:[]).slice(0,20).flatMap(r=>{const a=record(r),name=text(a.name,110);return name&&uint(a.runs)?[{name,runs:a.runs,balls:optionalUInt(a.balls),fours:optionalUInt(a.fours),sixes:optionalUInt(a.sixes),strikeRate:numberText(a.sr),dismissal:text(a.dismissal,140)||null,out:typeof a.out==='boolean'?a.out:null,onStrike:a.striker===true||a.on_strike===true||a.is_striker===true||a.onStrike===true}]:[]});
  const bowling:BowlingRow[]=(Array.isArray(i.bowling)?i.bowling:[]).slice(0,20).flatMap(r=>{const a=record(r),name=text(a.name,110);return name&&uint(a.runs)&&uint(a.wickets)&&a.wickets<=10?[{name,overs:parseOvers(a.overs)?.overs??null,maidens:optionalUInt(a.maidens),runs:a.runs,wickets:a.wickets,economy:numberText(a.econ),current:a.current===true||a.is_current===true||a.isCurrent===true}]:[]});
  if(batting.length||bowling.length)innings.push({number:i.inning,batting,bowling,extras:optionalUInt(i.extras),partnerships:parsePartnerships(i.partnerships)});
 }
 const currentBowler=currentBowlerName(m)??innings.flatMap(i=>i.bowling).find(b=>b.current)?.name??null;
 return {source:'SportScore',state:'ok',match,innings,ballByBall:parseBallByBall(m),currentBowler,toss:parseToss(m),playingXI:parsePlayingXI(m),checkedAt,providerUpdatedAt,message:innings.length?'Player scorecard available. Score totals and player figures can refresh at different times.':'Player-level scorecard has not been supplied for this match.'};
}
function unavailableDetail(source:'SportScore'|'CricketData.org',message:string,state:'error'|'mismatch'='error'):SportDetail{
 return {source,state,match:null,innings:[],ballByBall:null,currentBowler:null,toss:null,playingXI:null,checkedAt:new Date().toISOString(),providerUpdatedAt:null,message};
}
async function loadSportScoreDetail(id:string,request:typeof fetch):Promise<SportDetail>{
 const d=validateDetailId(id);
 if(d?.source==='SportScore'){try{return normalizeDetail(await providerGet('match/',{sport:'cricket',slug:d.slug},request),id)}catch{/* indicate provider unavailable */}}
 return unavailableDetail('SportScore','Detailed scorecard temporarily unavailable.');
}
function fromCricketDataInfo(result:Awaited<ReturnType<typeof cachedCricketDataMatchInfo>>):SportDetail{
 if(result.state!=='ok'||!result.match)return unavailableDetail('CricketData.org',result.state==='quota-exhausted'?'CricketData.org daily request budget is exhausted.':result.state==='not-configured'?'CricketData.org is not configured on the server.':'CricketData.org match information is unavailable.');
 const fields=['match info'];if(result.match.innings.length)fields.push('score');if(result.match.venue)fields.push('venue');if(result.toss)fields.push('toss');
 return {source:'CricketData.org',state:'ok',match:result.match,innings:[],ballByBall:null,currentBowler:null,toss:result.toss,playingXI:null,checkedAt:new Date().toISOString(),providerUpdatedAt:null,message:'Basic match information supplied by CricketData.org. Its ball-by-ball, squad, and detailed scorecard Fantasy APIs are not queried by this free-plan integration.',cricketDataSupplement:{state:'supplemented',fields,quota:result.quota}};
}
function needsCricketDataSupplement(detail:SportDetail){return !!detail.match&&(!detail.toss||!detail.match.venue||detail.match.innings.length===0)}
function withSupplement(detail:SportDetail,state:CricketDataSupplement['state'],quota:CricketDataQuota|null,fields:string[]=[]):SportDetail{return {...detail,cricketDataSupplement:{state,fields,quota}}}
async function supplementSportScoreDetail(detail:SportDetail,match:RealMatch,key:string|undefined,interval:string|undefined,request:typeof fetch):Promise<SportDetail>{
 if(!needsCricketDataSupplement(detail))return detail;
 if(!key)return withSupplement(detail,'not-configured',null);
 const candidate=await findCricketDataCandidate(match,key,interval,request);
 if(candidate.state!=='matched'||!candidate.match)return withSupplement(detail,candidate.state==='not-configured'?'not-configured':candidate.state==='unavailable'?'unavailable':candidate.state==='quota-exhausted'?'quota-exhausted':'unmatched',candidate.quota);
 const info=await cachedCricketDataMatchInfo(candidate.match.id.slice('cricketdata:'.length),key,request);
 if(info.state!=='ok'||!info.match)return withSupplement(detail,info.state==='quota-exhausted'?'quota-exhausted':info.state==='not-configured'?'not-configured':'unavailable',info.quota);
 if(!sameCricketFixture(match,info.match))return withSupplement(detail,'unmatched',info.quota);
 const fields:string[]=[],source=detail.match!;
 const innings=source.innings.length?source.innings:info.match.innings;
 if(!source.innings.length&&innings.length)fields.push('score');
 const venue=source.venue??info.match.venue;if(!source.venue&&venue)fields.push('venue');
 const toss=detail.toss??info.toss;if(!detail.toss&&toss)fields.push('toss');
 const status=source.status==='Status not supplied'?info.match.status:source.status;
 const competition=source.competition??info.match.competition;
 if(!fields.length)return withSupplement(detail,'no-additional-data',info.quota);
 return {...detail,match:{...source,innings,venue,status,competition},toss,cricketDataSupplement:{state:'supplemented',fields,quota:info.quota},message:'CricketData.org supplemented missing basic match information. Player scorecards, squads, and ball-by-ball data remain unavailable unless supplied by SportScore.'};
}
const detailCache=new Map<string,Entry<SportDetail>>(),detailPending=new Map<string,Promise<SportDetail>>();
export async function cachedSportDetail(id:string,key?:string,request:typeof fetch=fetch,interval?:string):Promise<SportDetail>{
 const c=detailCache.get(id);if(c&&c.until>Date.now())return c.value;
 const p=detailPending.get(id);if(p)return p;
 const promise=(async()=>{
  const valid=validateDetailId(id);if(!valid)return unavailableDetail('SportScore','Invalid match identifier.','mismatch');
  if(valid.source==='CricketData.org')return fromCricketDataInfo(await cachedCricketDataMatchInfo(valid.id,key,request));
  let detail=await loadSportScoreDetail(id,request),match=detail.match;
  if(detail.state==='mismatch')return detail;
  if(!match&&detail.state==='error'){
   const feed=await cachedSportScores(null,request);match=feed.matches.find(item=>item.id===id)??null;
   if(match)detail={source:'SportScore',state:'stale',match,innings:[],ballByBall:null,currentBowler:null,toss:null,playingXI:null,checkedAt:new Date().toISOString(),providerUpdatedAt:null,message:'SportScore player details are unavailable; showing the latest verified match summary.'};
  }
  return match?supplementSportScoreDetail(detail,match,key,interval,request):detail;
 })().then(newValue=>{
  const lastGood=newValue.state==='ok'?newValue:c?.lastGood;
  const value=newValue.state==='error'&&lastGood?{...lastGood,state:'stale' as const,message:'Player scorecard refresh failed. Showing last-known player figures.'}:newValue;
  detailCache.set(id,{value,lastGood,until:Date.now()+SPORTDETAILREFRESH*1000});prune(detailCache,128);return value;
 }).finally(()=>detailPending.delete(id));detailPending.set(id,promise);return promise;
}
export function answerFromSportDetail(match:RealMatch,detail:SportDetail|null,q:string):string{
 const question=q.toLowerCase();
 if(/top scor|highest scor|most runs/.test(question)){
  const rows=detail?.innings.flatMap(i=>i.batting)??[];
  if(rows.length){const high=Math.max(...rows.map(r=>r.runs));return 'Highest reported batting score: '+rows.filter(r=>r.runs===high).map(r=>r.name+' — '+r.runs+' runs'+(r.balls===null?'':' from '+r.balls+' balls')).join('; ')+'. Based on the available player scorecard.'}
 }
 if(/most wickets|top bowler|best bowler/.test(question)){
  const rows=detail?.innings.flatMap(i=>i.bowling)??[];
  if(rows.length){const high=Math.max(...rows.map(r=>r.wickets));return 'Most wickets in a reported bowling innings: '+rows.filter(r=>r.wickets===high).map(r=>r.name+' — '+r.wickets+' wickets').join('; ')+'. Based on the available player scorecard.'}
 }
 return answerFromSnapshot(match,q);
}
