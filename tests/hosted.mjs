import assert from 'node:assert/strict';
import worker from '../dist/server/index.js';
const origin='https://krikbuzz.example';
const response=await worker.fetch(new Request(origin+'/'),{});
assert.equal(response.status,200);const html=await response.text();assert.match(html,/Krikbuzz Live/);
const script=html.match(/src="(\/assets\/[^"]+\.js)"/)?.[1];assert.ok(script);
const scriptRes=await worker.fetch(new Request(origin+script),{});assert.equal(scriptRes.status,200);const content=await scriptRes.text();assert.match(content,/RCPa8gsowXc/);assert.match(content,/Cricket match links/);assert.match(content,/Open official broadcasters/);assert.match(content,/youtube\.com\/watch\?v=/);assert.match(content,/youtube\.com\/channel\//);assert.match(content,/mDdilSLrTjw/);
const api=await worker.fetch(new Request(origin+'/api/video/live'),{});assert.equal(api.status,200);assert.equal((await api.json()).state,'unconfigured');
const denied=await worker.fetch(new Request(origin+'/api/matches'),{});assert.equal(denied.status,404);
console.log('PASS: hosted Worker root, built JS, curated replay library, honest unconfigured discovery, separation from real simulator API.');
const country=await worker.fetch(new Request(origin+'/api/video/live?region=AU'),{});const result=await country.json();assert.equal(result.region,'AU');assert.deepEqual(result.upcoming,[]);
const bad=await worker.fetch(new Request(origin+'/api/video/live?region=XX'),{});assert.equal(bad.status,400);
console.log('PASS: country selection, honest upcoming result and invalid territory rejection.');
assert.match(content,/Live cricket scores/);assert.match(content,/Powered by SportScore/);assert.doesNotMatch(content,/Scores and video supplied by their respective providers|Player scorecard supplied by SportScore/);assert.doesNotMatch(content,/cricketpulse\.live\/embed\/live|widget\.crictimes\.org/);
const requestOriginal=globalThis.fetch;let providerCalls=0;
const startsAt=new Date().toISOString(),day=startsAt.slice(0,10);
const row={home:'Example A',away:'Example B',competition:'T20 Series',url:'/cricket/match/example-a-vs-example-b/',time:startsAt,status:'live',status_text:'1st innings (home)',home_innings:[{runs:45,wickets:2,overs:'5.2'}],away_innings:[{runs:0,wickets:0,overs:'0'}]};
try{
 globalThis.fetch=async input=>{providerCalls++;const url=new URL(String(input));assert.equal(url.hostname,'sportscore.com');return url.pathname.endsWith('/match/')?Response.json({sport:'cricket',match:{...row,scorecard:{innings:[{inning:1,batting:[{name:'Example Batter',runs:25,balls:20,fours:2,sixes:1,sr:'125'}],bowling:[]}]},odds:{private:'ignored'}}}):Response.json({sport:'cricket',matches:[row]})};
 const a=await worker.fetch(new Request(origin+'/api/real-matches'),{});const value=await a.json();assert.equal(value.source,'SportScore');assert.equal(value.matches.length,1);assert.equal(value.matches[0].state,'live');assert.equal(value.matches[0].innings[0].legalBalls,32);assert.equal(value.matches[0].innings.length,1);assert.equal(providerCalls,2);
 await worker.fetch(new Request(origin+'/api/real-matches'),{});assert.equal(providerCalls,2);
 const detail=await worker.fetch(new Request(origin+'/api/real-match-detail?id='+encodeURIComponent(value.matches[0].id)),{});assert.equal(detail.status,200);const d=await detail.json();assert.equal(d.innings[0].batting[0].name,'Example Batter');assert.ok(!JSON.stringify(d).includes('odds'));
 const badId=await worker.fetch(new Request(origin+'/api/real-match-detail?id=https://example.org'),{});assert.equal(badId.status,400);
 const invalidDate=await worker.fetch(new Request(origin+'/api/real-matches?date=not-a-date'),{});assert.equal(invalidDate.status,400);
 const dated=await worker.fetch(new Request(origin+'/api/real-matches?date='+day),{});assert.equal((await dated.json()).source,'SportScore');
}finally{globalThis.fetch=requestOriginal}
console.log('PASS: native match route, in-app scorecards, no external score embeds, validated fixtures and player data.');
const beforeCricketData=globalThis.fetch,cricketDataId='91d2e64a-b64c-4f36-ae62-7887d9124983';
try{
 globalThis.fetch=async input=>{const url=new URL(String(input));assert.equal(url.hostname,'api.cricapi.com');assert.equal(url.pathname,'/v1/match_info');assert.equal(url.searchParams.get('apikey'),'hosted-test-key');assert.equal(url.searchParams.get('id'),cricketDataId);return Response.json({status:'success',data:{id:cricketDataId,name:'Example A vs Example B',teams:['Example A','Example B'],matchType:'t20',venue:'Example Ground',dateTimeGMT:new Date().toISOString(),status:'In progress',matchStarted:true,matchEnded:false,score:[]}})};
 const supplement=await worker.fetch(new Request(origin+'/api/real-match-detail?id=cricketdata%3A'+cricketDataId),{CRICKET_API_KEY:'hosted-test-key'});
 assert.equal(supplement.status,200);const normalized=await supplement.json();assert.equal(normalized.source,'CricketData.org');assert.equal(normalized.match.venue,'Example Ground');assert.ok(!JSON.stringify(normalized).includes('hosted-test-key'));
}finally{globalThis.fetch=beforeCricketData}
console.log('PASS: hosted detail endpoint reads the server-side CricketData key and returns normalized, credential-free match info.');
