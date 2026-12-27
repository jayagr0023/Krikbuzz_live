import test from 'node:test';
import assert from 'node:assert/strict';
import {sportMatch,loadSportScores,cachedSportScores,cachedSportDetail,normalizeDetail,answerFromSportDetail,validFixtureDay,validateDetailId,utcDay} from '../shared/sportscore';
const start=new Date().toISOString();
const example={home:'Team A',away:'Team B',home_logo:'https://img.thesports.com/team/a.png',away_logo:'https://untrusted.example/a.png',competition:'T20 Series',url:'/cricket/match/team-a-vs-team-b/',time:start,status:'live',status_text:'1st innings (home)',home_innings:[{runs:144,wickets:7,overs:'17.2'}],away_innings:[{runs:0,wickets:0,overs:'0'}]};
test('normalize live provider data, legal overs, scoreless innings and state',()=>{
 const m=sportMatch(example)!;assert.equal(m.state,'live');assert.equal(m.format,'T20');assert.equal(m.innings.length,1);assert.equal(m.innings[0].legalBalls,104);assert.equal(m.innings[0].runRate,8.31);assert.equal(m.teamLogos?.[1],null);
 assert.equal(sportMatch({...example,status_text:'End of day'})?.state,'break');assert.equal(sportMatch({...example,status:'finished',result_text:'Team A won by 10 runs'})?.state,'completed');assert.equal(sportMatch({...example,status:'upcoming',status_text:'Not started',home_innings:[]})?.state,'upcoming');
 assert.equal(sportMatch({...example,url:'https://evil.example'}) ,null);assert.ok(validateDetailId(m.id));assert.equal(validateDetailId('https://spoof.example'),null);
 assert.equal(validFixtureDay(utcDay()),true);assert.equal(validFixtureDay('2026-02-30'),false);
});
test('home merges key-free live/fixtures responses and handles partial availability',async()=>{
 let calls=0;const provider=(async(input:RequestInfo|URL)=>{calls++;const u=new URL(String(input));assert.equal(u.hostname,'sportscore.com');assert.equal(u.searchParams.has('apikey'),false);return Response.json({sport:'cricket',matches:[example]})}) as typeof fetch;
 const result=await loadSportScores(null,provider);assert.equal(result.state,'ok');assert.equal(result.source,'SportScore');assert.equal(result.matches.length,1);assert.equal(calls,2);
 const partial=await loadSportScores(null,(async(input:RequestInfo|URL)=>String(input).includes('fixtures')?new Response('',{status:503}):Response.json({sport:'cricket',matches:[example]})) as typeof fetch);assert.equal(partial.state,'ok');assert.equal(partial.limited,true);
 const failed=await loadSportScores(null,(async()=>new Response('',{status:503})) as typeof fetch);assert.equal(failed.state,'error');assert.deepEqual(failed.matches,[]);
});
test('concurrent date requests share single cached provider response',async()=>{
 let calls=0;const provider=(async()=>{calls++;await new Promise(r=>setTimeout(r,5));return Response.json({sport:'cricket',matches:[example]})}) as typeof fetch;
 await Promise.all(Array.from({length:50},()=>cachedSportScores(utcDay(),provider)));assert.equal(calls,1);
});
test('scorecard validates exact fixture; only supported player fields and facts are returned',()=>{
 const m=sportMatch(example)!;const detail=normalizeDetail({sport:'cricket',match:{...example,current_bowler:'Bowler A',toss:{winner:'Team A',decision:'bat'},lineups:{home:['Batter A',{name:'Bowler A'}],away:{players:['Batter B']}},odds:{secret:'ignore'},scorecard:{innings:[{inning:1,extras:6,batting:[{name:'Batter A',runs:68,balls:44,fours:6,sixes:2,sr:'154.5',out:false,striker:true},{name:'Batter B',runs:30,balls:25,out:false}],bowling:[{name:'Bowler A',wickets:3,runs:19,overs:3.2,maidens:0,econ:'5.7',current:true}],partnerships:[{batsmen:['Batter A','Batter B'],runs:87,balls:60}]}]}}},m.id);
 assert.equal(detail.state,'ok');assert.equal(detail.innings[0].batting.length,2);assert.equal(detail.innings[0].batting[0].out,false);assert.equal(detail.innings[0].batting[0].onStrike,true);assert.equal(detail.innings[0].bowling[0].overs,'3.2');assert.equal(detail.innings[0].bowling[0].current,true);assert.equal(detail.currentBowler,'Bowler A');assert.equal(detail.ballByBall,null);assert.ok(!JSON.stringify(detail).includes('odds'));assert.match(answerFromSportDetail(m,detail,'Who is the top scorer?'),/Batter A — 68 runs/);assert.match(answerFromSportDetail(m,detail,'Who took the most wickets?'),/Bowler A — 3 wickets/);
 assert.equal(detail.toss,'Team A elected to bat.');assert.deepEqual(detail.playingXI,{home:['Batter A','Bowler A'],away:['Batter B']});assert.deepEqual(detail.innings[0].partnerships,[{batsmen:['Batter A','Batter B'],runs:87,balls:60}]);
 assert.equal(normalizeDetail({sport:'cricket',match:{...example,time:'2000-01-01T00:00:00Z'}},m.id).state,'mismatch');
});
test('normalize real delivery runs only when provider supplies a valid delivery list',()=>{
 const m=sportMatch(example)!;
 const detail=normalizeDetail({sport:'cricket',match:{...example,scorecard:{innings:[{inning:1,balls:[{over:17,ball:1,runs:0,commentary:'Dot ball'},{over:17,ball:2,runs:4},{over:17,ball:3,total_runs:1,wicket:true}]}]}}},m.id);
 assert.deepEqual(detail.ballByBall,[{over:'17',ball:'1',runs:0,wicket:false,commentary:'Dot ball'},{over:'17',ball:'2',runs:4,wicket:false,commentary:null},{over:'17',ball:'3',runs:1,wicket:true,commentary:null}]);
 const malformed=normalizeDetail({sport:'cricket',match:{...example,scorecard:{innings:[{inning:1,balls:[{over:17,result:'four'}]}]}}},m.id);
 assert.equal(malformed.ballByBall,null);
});
test('only requests CricketData for missing basic fields and preserves verified SportScore scores',async()=>{
 const id=sportMatch(example)!.id;let calls=0;
 const provider=(async(input:RequestInfo|URL)=>{calls++;const url=new URL(String(input));
  if(url.hostname==='sportscore.com')return Response.json({sport:'cricket',match:{...example,venue:'',toss:null}});
  if(url.pathname==='/v1/currentMatches')return Response.json({status:'success',data:[{id:'71d2e64a-b64c-4f36-ae62-7887d9124983',name:'Team A vs Team B',teams:['Team A','Team B'],matchType:'t20',seriesName:'T20 Series',dateTimeGMT:start,status:'In progress',matchStarted:true,matchEnded:false,score:[]}]});
  assert.equal(url.pathname,'/v1/match_info');return Response.json({status:'success',data:{id:'71d2e64a-b64c-4f36-ae62-7887d9124983',name:'Team A vs Team B',teams:['Team A','Team B'],matchType:'t20',seriesName:'T20 Series',dateTimeGMT:start,status:'In progress',matchStarted:true,matchEnded:false,venue:'Benoni ground',tossWinner:'Team A',tossChoice:'bat',score:[{inning:'Team A Inning 1',r:2,w:0,o:0.2}]}});
 }) as typeof fetch;
 const detail=await cachedSportDetail(id,'test-safe-merge-key',provider,'21600');
 assert.equal(detail.source,'SportScore');assert.equal(detail.state,'ok');assert.equal(detail.match?.venue,'Benoni ground');assert.equal(detail.toss,'Team A elected to bat.');assert.equal(detail.match?.innings[0].runs,144);assert.equal(detail.cricketDataSupplement?.state,'supplemented');assert.deepEqual(detail.cricketDataSupplement?.fields,['venue','toss']);assert.equal(calls,3);
});
test('sufficient SportScore detail skips CricketData; a CricketData fixture can load match_info directly',async()=>{
 const sufficientMatch={...example,venue:'Benoni',url:'/cricket/match/team-a-vs-team-c/'};const id=sportMatch(sufficientMatch)!.id;let sportCalls=0;
 const sufficient=await cachedSportDetail(id,'test-unused-key',(async(input:RequestInfo|URL)=>{sportCalls++;assert.equal(new URL(String(input)).hostname,'sportscore.com');return Response.json({sport:'cricket',match:{...sufficientMatch,toss_text:'Team A elected to bat.',scorecard:{innings:[{inning:1,batting:[{name:'Batter A',runs:50}],bowling:[]}]}}})}) as typeof fetch);
 assert.equal(sufficient.state,'ok');assert.equal(sportCalls,1);assert.equal(sufficient.cricketDataSupplement,undefined);
 const uuid='81d2e64a-b64c-4f36-ae62-7887d9124983';
 const direct=await cachedSportDetail('cricketdata:'+uuid,'test-direct-detail-key',(async(input:RequestInfo|URL)=>{const url=new URL(String(input));assert.equal(url.pathname,'/v1/match_info');assert.equal(url.searchParams.get('id'),uuid);return Response.json({status:'success',data:{id:uuid,name:'Team A vs Team B',teams:['Team A','Team B'],matchType:'t20',venue:'Benoni',dateTimeGMT:start,status:'In progress',matchStarted:true,matchEnded:false,score:[]}})}) as typeof fetch);
 assert.equal(direct.source,'CricketData.org');assert.equal(direct.state,'ok');assert.equal(direct.match?.venue,'Benoni');
});
