export type Bucket='0-5'|'6-10'|'11+';
export const TEAMS = [{code:'IND',name:'India',flag:'🇮🇳',color:'#2773c2',players:['Rohit Sharma','Shubman Gill','Virat Kohli','Suryakumar Yadav','Hardik Pandya','Rishabh Pant','Ravindra Jadeja','Kuldeep Yadav','Jasprit Bumrah','Mohammed Siraj','Arshdeep Singh']},{code:'AUS',name:'Australia',flag:'🇦🇺',color:'#e8b934',players:['Travis Head','David Warner','Mitchell Marsh','Glenn Maxwell','Marcus Stoinis','Matthew Wade','Tim David','Pat Cummins','Mitchell Starc','Adam Zampa','Josh Hazlewood']}];
export type Batter={name:string;runs:number;balls:number;fours:number;sixes:number;out:boolean};
export type Bowler={name:string;runs:number;balls:number;wickets:number};
export type Score={runs:number;wickets:number;legalBalls:number;overs:string;runRate:number;innings:number;cycleId:number;batting:number;target:number|null;requiredRate:number|null;batters:Batter[];bowlers:Bowler[];striker:number;nonStriker:number;nextBatter:number;overRuns:number;overAttempts:number;firstTotal:number|null;status:'live'|'innings_end'|'complete';result:string|null;lastWicket:string|null;partnership:number};
export type Ball={type:'ball';matchId:'demo';seq:number;cycleId:number;innings:number;over:number;ball:number;batter:string;bowler:string;runs:number;extras:number;totalRuns:number;isLegal:boolean;isWicket:boolean;outcome:string;score:Score;timestamp:string;overComplete:boolean;inningsComplete:boolean;settledRuns:number;commentary:string};
export type Prediction={userId:string;name:string;innings:number;over:number;bucket:Bucket;points:number|null;actual?:number|null};
export type Chat={id:string;name:string;text:string;timestamp:string};
export const overs=(n:number)=>Math.floor(n/6)+'.'+n%6;
export const bucket=(runs:number):Bucket=>runs<=5?'0-5':runs<=10?'6-10':'11+';
export const points=(guess:Bucket,actual:Bucket)=>guess===actual?10:Math.abs(['0-5','6-10','11+'].indexOf(guess)-['0-5','6-10','11+'].indexOf(actual))===1?3:0;
export function initial(innings=1,cycleId=1,batting=0,target:number|null=null):Score{return {runs:0,wickets:0,legalBalls:0,overs:'0.0',runRate:0,innings,cycleId,batting,target,requiredRate:target?target/20:null,batters:TEAMS[batting].players.map(name=>({name,runs:0,balls:0,fours:0,sixes:0,out:false})),bowlers:TEAMS[1-batting].players.slice(6).map(name=>({name,runs:0,balls:0,wickets:0})),striker:0,nonStriker:1,nextBatter:2,overRuns:0,overAttempts:0,firstTotal:target?target-1:null,status:'live',result:null,lastWicket:null,partnership:0}}
export function nextScore(s:Score):Score{if(s.status==='innings_end')return initial(s.innings+1,s.cycleId,1,s.runs+1);if(s.status==='complete')return initial(s.innings+1,s.cycleId+1);return s}
export function nextPrediction(s:Score){s=nextScore(s);return {innings:s.innings,over:Math.floor(s.legalBalls/6)+1+(s.overAttempts>0?1:0),available: Math.floor(s.legalBalls/6)+1+(s.overAttempts>0?1:0)<=20}}
export const outcomePool=['0','0','0','1','1','1','1','1','2','2','3','4','4','4','6','W','WD','NB','B','LB'];
export function commentaryOptions(b:Pick<Ball,'outcome'|'batter'|'bowler'|'runs'|'extras'>):string[]{const {outcome:o,batter, bowler}=b;
if(o==='W')return [`WICKET! ${bowler} dismisses ${batter}.`,`A breakthrough for ${bowler} — ${batter} is out!`];
if(o==='WD')return ['Wide ball! An extra run for the batting side.','The umpire signals a wide; one extra run.'];
if(o==='NB')return ['No-ball! One extra, and the delivery does not count.','No-ball from the bowler — the batting side adds one.'];
if(o==='B'||o==='LB')return [`One ${o==='B'?'bye':'leg-bye'} added to the total.`,`An extra run for the batting side: ${o==='B'?'bye':'leg-bye'}.`];
if(o==='0')return [`Dot ball. ${batter} cannot add to the total.`,`${bowler} keeps ${batter} scoreless on this delivery.`];
if(o==='4')return [`FOUR! ${batter} adds a boundary to the score.`,`A boundary from ${batter} — four more runs!`];
if(o==='6')return [`SIX! ${batter} adds six to the total.`,`${batter} scores a maximum! Six runs.`];
return [`${batter} takes ${o} run${o==='1'?'':'s'}.`,`${o} run${o==='1'?'':'s'} added by ${batter}.`]}
export function deliver(previous:Score,seq:number,outcome=outcomePool[Math.floor(Math.random()*outcomePool.length)],timestamp=new Date().toISOString()):Ball{
const s:Score=structuredClone(nextScore(previous));const over=Math.floor(s.legalBalls/6)+1,ball=s.legalBalls%6+1;
const batter=s.batters[s.striker],bowler=s.bowlers[(over-1)%s.bowlers.length];
const name=batter.name,bowlerName=bowler.name;
const isLegal=!['WD','NB'].includes(outcome),isWicket=outcome==='W',extras=['WD','NB','B','LB'].includes(outcome)?1:0,runs=/^[0-6]$/.test(outcome)?Number(outcome):0,totalRuns=runs+extras;
s.runs+=totalRuns;s.overRuns+=totalRuns;s.overAttempts++;s.partnership+=totalRuns;
if(isLegal){s.legalBalls++;batter.balls++;bowler.balls++}batter.runs+=runs;if(runs===4)batter.fours++;if(runs===6)batter.sixes++;
if(!['B','LB'].includes(outcome))bowler.runs+=totalRuns;
if(isWicket){batter.out=true;s.wickets++;bowler.wickets++;s.lastWicket=name;s.partnership=0;if(s.nextBatter<s.batters.length)s.striker=s.nextBatter++}
else if((runs+(['B','LB'].includes(outcome)?extras:0))%2===1)[s.striker,s.nonStriker]=[s.nonStriker,s.striker];
const overComplete=isLegal&&s.legalBalls%6===0, inningsComplete=s.legalBalls>=120||s.wickets===10||(s.target!==null&&s.runs>=s.target);
const settledRuns=s.overRuns;
if(overComplete){[s.striker,s.nonStriker]=[s.nonStriker,s.striker];s.overRuns=0;s.overAttempts=0}
s.overs=overs(s.legalBalls);s.runRate=s.legalBalls?+(s.runs*6/s.legalBalls).toFixed(2):0;
s.requiredRate=s.target===null?null:s.runs>=s.target?0:120>s.legalBalls?+((s.target-s.runs)*6/(120-s.legalBalls)).toFixed(2):null;
if(inningsComplete){s.status=s.batting===0?'innings_end':'complete';if(s.status==='complete')s.result=s.runs>=s.target!?`${TEAMS[s.batting].name} won by ${10-s.wickets} wickets`:s.runs===s.target!-1?'Match tied':`${TEAMS[1-s.batting].name} won by ${s.target!-1-s.runs} runs`}
const event:Ball={type:'ball',matchId:'demo',seq,cycleId:s.cycleId,innings:s.innings,over,ball,batter:name,bowler:bowlerName,runs,extras,totalRuns,isLegal,isWicket,outcome,score:s,timestamp,overComplete,inningsComplete,settledRuns,commentary:''};event.commentary=commentaryOptions(event)[0];return event}
export function facts(s:Score,balls:Ball[]){const batters=s.batters.filter(b=>b.balls>0||b.runs>0).sort((a,b)=>b.runs-a.runs),bowlers=s.bowlers.filter(b=>b.balls>0).sort((a,b)=>b.wickets-a.wickets||a.runs-b.runs);const recent=balls.filter(b=>b.innings===s.innings&&b.over===Math.max(1,Math.floor(s.legalBalls/6)));return {
score:`${TEAMS[s.batting].name} are ${s.runs}/${s.wickets} after ${s.overs} overs.`,
scorer:batters.length?`${batters[0].name} is the top scorer this innings with ${batters[0].runs} runs from ${batters[0].balls} balls.`:'No batter has faced a ball yet.',
bowler:bowlers.length?`${bowlers[0].name} leads the bowling figures with ${bowlers[0].wickets} wicket(s) for ${bowlers[0].runs} runs.`:'No bowler has completed a legal delivery yet.',
rate:`The current run rate is ${s.runRate.toFixed(2)} runs per over.`,
required:s.target?`${TEAMS[s.batting].name} need ${Math.max(0,s.target-s.runs)} runs from ${120-s.legalBalls} legal balls to win.`:'The chase has not started; no target has been set.',
wickets:`${s.wickets} wicket(s) have fallen in the current innings.`,
boundaries:`${s.batters.reduce((a,b)=>a+b.fours,0)} fours and ${s.batters.reduce((a,b)=>a+b.sixes,0)} sixes have been scored this innings.`,
partnership:`The current partnership has contributed ${s.partnership} runs.`,
recent:recent.length?`Over ${recent[0].over}: ${recent.map(b=>b.outcome).join(', ')} — ${recent.reduce((a,b)=>a+b.totalRuns,0)} runs.`:'No previous over is available.',
result:s.result??'The match is still in progress.',unknown:"I don't have enough verified match data to answer that question."}}
export function classify(q:string):keyof ReturnType<typeof facts>{q=q.toLowerCase();if(/top scor|highest scor|most runs|best batter/.test(q))return 'scorer';if(/top bowl|most wicket|best bowl/.test(q))return 'bowler';if(/required|need|target|chase/.test(q))return 'required';if(/run rate/.test(q))return 'rate';if(/wickets.*fallen|how many wicket/.test(q))return 'wickets';if(/boundar|six|four/.test(q))return 'boundaries';if(/partnership/.test(q))return 'partnership';if(/previous over|last over|recent over/.test(q))return 'recent';if(/result|won|winner/.test(q))return 'result';if(/score|how.*doing/.test(q))return 'score';return 'unknown'}
export function blocked(text:string){return /\b(fuck\w*|shit\w*|bitch\w*|idiot\w*|moron\w*|stupid|asshole\w*|bastard\w*|kill yourself|hate you|loser|dick\w*|retard\w*)\b/i.test(text)||/(.)\1{9,}/.test(text)}
