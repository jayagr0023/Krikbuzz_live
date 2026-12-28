import test from 'node:test';
import assert from 'node:assert/strict';
import {answerFromSnapshot,cachedCricketDataMatchInfo,cachedRealMatches,cricketDataQuota,displayMatchStatus,filterRealMatches,findCricketDataCandidate,loadRealMatches,normalizeCricketDataMatch,normalizeMatch,observeScoreSnapshot,parseOvers,refreshPeriod,stableTeamId} from '../shared/real-matches';
const example={id:'provider-match-1',name:'South Africa Women vs India Women',teams:['South Africa Women','India Women'],matchType:'t20',venue:'Benoni',dateTimeGMT:'2026-12-26T16:00:00',status:'In progress',matchStarted:true,matchEnded:false,score:[{inning:'South Africa Women Inning 1',r:144,w:7,o:17.2}]};
test('normalize real innings and calculate run rate using legal balls, never decimal overs',()=>{
 const match=normalizeMatch(example)!;assert.equal(match.state,'live');assert.equal(match.startsAt,'2026-12-26T16:00:00.000Z');assert.equal(match.innings[0].legalBalls,104);assert.equal(match.innings[0].runRate,8.31);assert.equal(parseOvers(17.6),null);assert.equal(parseOvers('0.0')?.legalBalls,0);
 assert.equal(normalizeMatch({...example,status:'Stumps - Day 1'})?.state,'break');
 assert.equal(normalizeMatch({...example,status:'Rain delay'})?.state,'break');
 assert.equal(normalizeMatch({...example,status:'India Women won by 4 wickets'})?.state,'completed');
 assert.equal(normalizeMatch({...example,matchStarted:false,status:'Match yet to begin',score:[]})?.state,'upcoming');
 assert.equal(normalizeMatch({...example,matchStarted:undefined,status:'Unknown'})?.state,'unknown');
 assert.equal(normalizeMatch({...example,score:[{inning:'India Women Inning 1',r:null,w:0,o:0}]})?.innings.length,0);
});
test('score snapshot updates report observed score changes and ignore unchanged or regressed provider data',()=>{
 const previous=normalizeMatch(example)!.innings,current=[{...previous[0],runs:153,wickets:8,overs:'19.1',legalBalls:115}],at='2026-12-27T12:00:00.000Z';
 const change=observeScoreSnapshot(previous,current,at);
 assert.deepEqual(change.updates,[{id:previous[0].name+':'+at,innings:previous[0].name,observedAt:at,previousRuns:144,previousWickets:7,runs:153,wickets:8,previousOvers:'17.2',overs:'19.1'}]);
 assert.deepEqual(observeScoreSnapshot(change.snapshot,current,at).updates,[]);
 const regressed=observeScoreSnapshot(change.snapshot,[{...current[0],runs:150,legalBalls:110,overs:'18.2'}],at);
 assert.deepEqual(regressed.updates,[]);assert.equal(regressed.snapshot[0].runs,153);
 const first=observeScoreSnapshot([],current,at).updates[0];
 assert.equal(first.previousRuns,null);assert.equal(first.runs,153);
});
test('real match filters support worldwide status/search and stable favorite team IDs',()=>{
 const matches=[
  normalizeMatch({...example,id:'live-india',name:'India vs Australia',teams:['India','Australia'],state:undefined,status:'In progress',matchStarted:true})!,
  normalizeMatch({...example,id:'upcoming-england',name:'England vs Australia',teams:['England','Australia'],status:'Scheduled',matchStarted:false,score:[]})!,
  normalizeMatch({...example,id:'result-south-africa',name:'South Africa vs New Zealand',teams:['South Africa','New Zealand'],status:'South Africa won by 2 runs',matchEnded:true})!
 ];
 assert.equal(filterRealMatches(matches,'Live now','All formats','',[],false).length,1);
 assert.equal(filterRealMatches(matches,'Upcoming','All formats','england',[],false)[0].id,'upcoming-england');
 const indiaId=matches[0].teamIds![0];
 assert.equal(filterRealMatches(matches,'All matches','All formats','',[indiaId],true)[0].id,'live-india');
 assert.equal(filterRealMatches(matches,'Results','All formats','',[indiaId],true).length,0);
});
test('team identifiers are stable normalized identifiers rather than display names',()=>{
 assert.equal(stableTeamId('New Zealand'),'team-new-zealand');
 assert.equal(stableTeamId('New Zealand'),normalizeMatch({...example,teams:['New Zealand','India']})?.teamIds?.[0]);
 assert.notEqual(stableTeamId('New Zealand'),stableTeamId('South Africa'));
});
test('match status replaces raw home and away innings labels with team names',()=>{
 assert.equal(displayMatchStatus({status:'1st innings (home)',teams:['South Africa','England']}),'1st innings · South Africa');
 assert.equal(displayMatchStatus({status:'2nd innings (away)',teams:['South Africa','England']}),'2nd innings · England');
 assert.equal(displayMatchStatus({status:'End of day',teams:['South Africa','England']}),'End of day');
});
test('grounded questions answer known statistics and refuse unsupported player statistics',()=>{
 const m=normalizeMatch(example)!;assert.match(answerFromSnapshot(m,'What is the score?'),/144\/7/);
 assert.match(answerFromSnapshot(m,'What is the run rate?'),/8.31/);
 assert.match(answerFromSnapshot(m,'Who is the top scorer?'),/cannot answer/);
});
test('no API key yields unconfigured without fetching or inventing match data',async()=>{
 const never=async()=>{throw Error('unexpected fetch')};const feed=await loadRealMatches(undefined,1200,never as typeof fetch);assert.equal(feed.state,'unconfigured');assert.deepEqual(feed.matches,[]);assert.equal(feed.checkedAt,null);
});
test('provider API normalizes real response; strips echoed credentials and handles quota failure',async()=>{
 const provider=(async(input:RequestInfo|URL)=>{const url=new URL(String(input));assert.equal(url.hostname,'api.cricapi.com');assert.equal(url.pathname,'/v1/currentMatches');assert.equal(url.searchParams.get('apikey'),'test-key');return Response.json({apikey:'test-key',status:'success',data:[example],info:{totalRows:50}})}) as typeof fetch;
 const result=await loadRealMatches('test-key',1200,provider);assert.equal(result.state,'ok');assert.equal(result.matches[0].name,example.name);assert.equal(result.limited,true);assert.ok(!JSON.stringify(result).includes('test-key'));
 const error=await loadRealMatches('test-key',1200,(async()=>Response.json({status:'failure',reason:'quota'})) as typeof fetch);assert.equal(error.state,'error');assert.deepEqual(error.matches,[]);
});
test('concurrent visitors share one fetch; cached snapshots avoid hammering free quota',async()=>{
 let calls=0;const provider=(async()=>{calls++;await new Promise(r=>setTimeout(r,10));return Response.json({status:'success',data:[example]})}) as typeof fetch;
 const feeds=await Promise.all(Array.from({length:50},()=>cachedRealMatches('test-concurrent-key',undefined,provider)));assert.equal(calls,1);assert.equal(feeds[49].matches.length,1);await cachedRealMatches('test-concurrent-key',undefined,provider);assert.equal(calls,1);assert.equal(refreshPeriod(undefined),21600);assert.equal(refreshPeriod('1'),3600);
});
test('cross-provider matching requires a unique team, format, competition and start-time candidate',async()=>{
 const id='40d2e64a-b64c-4f36-ae62-7887d9124983';
 const primary={...normalizeMatch({...example,seriesName:'T20 Series'})!,id:'sportscore:match'};
 const candidate={...normalizeCricketDataMatch({...example,id,seriesName:'T20 Series'})!};
 const key='test-match-candidate-key';
 const provider=(async(input:RequestInfo|URL)=>{const url=new URL(String(input));assert.equal(url.pathname,'/v1/currentMatches');return Response.json({status:'success',data:[{...example,id,seriesName:'T20 Series'}]})}) as typeof fetch;
 const found=await findCricketDataCandidate(primary,key,'21600',provider);assert.equal(found.state,'matched');assert.equal(found.match?.id,candidate.id);
 const ambiguous=await findCricketDataCandidate(primary,'test-ambiguous-candidate-key','21600',(async()=>Response.json({status:'success',data:[{...example,id,seriesName:'T20 Series'},{...example,id:'42d2e64a-b64c-4f36-ae62-7887d9124983',seriesName:'T20 Series'}]})) as typeof fetch);
 assert.equal(ambiguous.state,'unmatched');assert.equal(ambiguous.match,null);
 const mismatch=await findCricketDataCandidate({...primary,competition:'Different tournament'},'test-series-mismatch-key','21600',(async()=>Response.json({status:'success',data:[{...example,id,seriesName:'T20 Series'}]})) as typeof fetch);
 assert.equal(mismatch.state,'unmatched');
});
test('match_info requests are deduplicated and normalized without leaking the key',async()=>{
 const id='71d2e64a-b64c-4f36-ae62-7887d9124983';let calls=0;
 const provider=(async(input:RequestInfo|URL)=>{calls++;const url=new URL(String(input));assert.equal(url.pathname,'/v1/match_info');assert.equal(url.searchParams.get('id'),id);return Response.json({status:'success',data:{...example,id,venue:'Benoni ground',tossWinner:'India Women',tossChoice:'bat'},info:{hitsToday:1,hitsLimit:100}})}) as typeof fetch;
 const results=await Promise.all(Array.from({length:20},()=>cachedCricketDataMatchInfo(id,'test-match-info-key',provider)));
 assert.equal(calls,1);assert.ok(results.every(result=>result.state==='ok'));assert.equal(results[0].match?.venue,'Benoni ground');assert.equal(results[0].toss,'India Women elected to bat.');assert.equal(results[0].quota?.remaining,99);assert.ok(!JSON.stringify(results).includes('test-match-info-key'));
});
test('CricketData quota blocks the 101st request within a UTC day',async()=>{
 const key='test-daily-limit-key';let calls=0;
 const provider=(async()=>{calls++;return Response.json({status:'success',data:[example],info:{hitsToday:calls,hitsLimit:100}})}) as typeof fetch;
 for(let i=0;i<100;i++)assert.equal((await loadRealMatches(key,21600,provider)).state,'ok');
 assert.deepEqual(cricketDataQuota(key),{used:100,limit:100,remaining:0});
 const blocked=await loadRealMatches(key,21600,provider);assert.equal(blocked.state,'error');assert.equal(blocked.quota?.remaining,0);assert.equal(calls,100);
 const candidate=await findCricketDataCandidate(normalizeMatch(example)!,key,'21600',provider);assert.equal(candidate.state,'quota-exhausted');
});
