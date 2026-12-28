import {useEffect,useRef,useState} from 'react';
import {CalendarDays,Clock,ExternalLink,Film,Globe2,Play,Radio,RefreshCw,Search,ShieldCheck} from 'lucide-react';
import {MatchVideo,LiveResult,channelsForCountry,emptyDiscovery,activeChannelSchedule,videoSourceUrl} from '../shared/video';
import {displayMatchStatus} from '../shared/real-matches';
import {useRealMatchFeed} from './RealMatches';
import type {RealMatch} from '../shared/real-matches';
import {normalizeRegion,regionName} from '../shared/regions';
import CountryPicker from './CountryPicker';

const initialRegion=(countryCode?:string|null)=>{try{return normalizeRegion(countryCode)??normalizeRegion(localStorage.getItem('kb-watch-region'))??(Intl.DateTimeFormat().resolvedOptions().timeZone==='Asia/Kolkata'||Intl.DateTimeFormat().resolvedOptions().timeZone==='Asia/Calcutta'?'IN':normalizeRegion(new Intl.Locale(navigator.language).region))??'IN'}catch{return normalizeRegion(countryCode)??'IN'}};
const matchesFixture=(video:MatchVideo,match:RealMatch)=>{
 const norm=(value:string)=>value.toLowerCase().replace(/[^a-z0-9 ]/g,' ').replace(/\s+/g,' ').trim();
 const title=' '+norm(video.title)+' ';
 return match.teams.every(team=>title.includes(' '+norm(team)+' '));
};

export default function Watch({match,countryCode}:{match?:RealMatch;countryCode?:string|null}){
 const {feed:matchFeed,loading:matchesLoading,refresh:refreshMatches}=useRealMatchFeed();
 const [result,setResult]=useState<LiveResult|null>(null);
 const [checking,setChecking]=useState(true);
 const [region,setRegion]=useState(()=>initialRegion(countryCode));
 const [search,setSearch]=useState('');
 const [format,setFormat]=useState('All formats');
 const [team,setTeam]=useState('All teams');
 const [category,setCategory]=useState('All categories');
 const [sort,setSort]=useState('title');
 const [replayPage,setReplayPage]=useState(1);
 const [now,setNow]=useState(Date.now());
 const requestVersion=useRef(0);
 const active=useRef(true);
 const regionRef=useRef(region);
 regionRef.current=region;
 const liveMatches=(matchFeed?.matches??[]).filter(item=>item.state==='live'||item.state==='break');
 const changeRegion=(next:string)=>{regionRef.current=next;requestVersion.current++;setResult(null);setChecking(true);setRegion(next)};
 useEffect(()=>setReplayPage(1),[search,team,category,format,sort,region]);

 const check=async()=>{
  const selectedRegion=regionRef.current,version=++requestVersion.current;
  const valid=()=>active.current&&version===requestVersion.current&&selectedRegion===regionRef.current;
  setChecking(true);
  try{
   const response=await fetch('/api/video/live?region='+encodeURIComponent(selectedRegion),{headers:{Accept:'application/json'},cache:'no-store',signal:AbortSignal.timeout(20000)});
   if(!response.ok||!response.headers.get('content-type')?.includes('json'))throw Error('Live discovery endpoint unavailable');
   const data=await response.json() as LiveResult;
   if(!['live','none','unconfigured','error'].includes(data.state)||!Array.isArray(data.videos)||!Array.isArray(data.upcoming)||!Array.isArray(data.replays)||data.region!==selectedRegion)throw Error('Invalid live discovery response');
   if(valid())setResult(data);
  }catch{
   if(valid())setResult({...emptyDiscovery,state:'error',region:selectedRegion,message:'Live discovery is temporarily unavailable. Use the official broadcaster and channel links below.'});
  }finally{if(valid())setChecking(false)}
 };

 useEffect(()=>{
  active.current=true;
  try{localStorage.setItem('kb-watch-region',region)}catch{}
  void check();
  const timer=setInterval(()=>void check(),15*60*1000);
  return()=>{active.current=false;requestVersion.current++;clearInterval(timer)};
 },[region]);
 useEffect(()=>{const saved=normalizeRegion(countryCode);if(saved){regionRef.current=saved;setRegion(saved)}},[countryCode]);
 useEffect(()=>{
  const timer=setInterval(()=>setNow(Date.now()),60000);
  return()=>clearInterval(timer);
 },[]);

 const eligibleProviders=channelsForCountry(region);
 const teamOptions=[...new Set((result?.replays??[]).flatMap(video=>video.teams??[]))].sort();
 const shownReplays=(result?.replays??[]).filter(video=>
  (format==='All formats'||video.matchType===format||video.format===format)&&
  (team==='All teams'||video.teams?.includes(team))&&
  (category==='All categories'||video.category===category)&&
  [video.title,video.detail,video.channel,...(video.teams??[])].join(' ').toLowerCase().includes(search.trim().toLowerCase())
 );
 const sortedReplays=[...shownReplays].sort((a,b)=>sort==='channel'?a.channel.localeCompare(b.channel)||a.title.localeCompare(b.title):sort==='format'?a.format.localeCompare(b.format)||a.title.localeCompare(b.title):a.title.localeCompare(b.title));
 const replayPageCount=Math.max(1,Math.ceil(sortedReplays.length/8));
 const currentReplayPage=Math.min(replayPage,replayPageCount);
 const pageReplays=sortedReplays.slice((currentReplayPage-1)*8,currentReplayPage*8);
 const schedule=activeChannelSchedule(now).filter(item=>eligibleProviders.some(channel=>channel.id===item.channelId));
 const selectedStream=match?result?.videos.find(video=>matchesFixture(video,match)):undefined;
 const liveMatchesWithStreams=liveMatches.flatMap(item=>{const stream=result?.videos.find(video=>matchesFixture(video,item));return stream?[{match:item,stream}]:[]});

 return <div className="watch-page">
  <div className="watch-heading">
   <div><h1>Cricket match links</h1><p>Verified public broadcasts and replays available in your selected country.</p></div>
   <div className="watch-controls">
    <div className="watch-region-control"><Globe2 size={17}/><CountryPicker value={region} label="Viewing region" onChange={changeRegion}/></div>
    <button className="outline-button watch-check" onClick={()=>void check()} disabled={checking}><RefreshCw size={17} className={checking?'spin':''}/>{checking?'Checking live links…':'Check for live matches'}</button>
   </div>
  </div>
  <div className={'watch-status '+(result?.state==='live'?'has-live':'')} role="status">
   <span className="watch-status-icon">{checking?<RefreshCw size={19} className="spin"/>:result?.state==='live'?<Radio size={19}/>:<Film size={19}/>}</span>
   <div><strong>{checking?'Checking verified broadcasts for '+regionName(region):result?.state==='live'?'Verified live links available for '+regionName(region):result?.state==='none'?'No verified live streams are currently available in your region.':result?.state==='error'?'Live-link check temporarily unavailable':'Browse regional cricket links'}</strong><p>{checking?'Checking public official streams and regional availability.':result?.message??emptyDiscovery.message}</p></div>
   {result?.checkedAt&&<small>Checked {new Date(result.checkedAt).toLocaleTimeString([], {hour:'2-digit',minute:'2-digit',timeZoneName:'short'})}</small>}
  </div>

  {match&&<section className="card watch-fixture">
   <div><span className="real-source">SELECTED MATCH</span><h2>{match.name}</h2><p>{displayMatchStatus(match)} · {match.format}</p>
    {selectedStream?<p>A verified public broadcast is available for this match in {regionName(region)}.</p>:result?.videos.length?<p>Official live broadcasts are available in {regionName(region)}, but none could be verified for this selected match.</p>:<p>No verified live stream is currently available for this match in {regionName(region)}.</p>}
   </div>
   <div className="broadcast-guide-actions">
    {selectedStream&&<a className="primary" href={videoSourceUrl(selectedStream)} target="_blank" rel="noopener noreferrer"><Play size={15}/> Open verified stream <ExternalLink size={14}/></a>}
   </div>
  </section>}

  <section className="card live-channel-panel" aria-label="Current live match links">
   <div className="live-channel-head"><div><h2><Radio size={21}/> Verified live match links</h2><p>Only matches with a public, embeddable broadcast verified for {regionName(region)} are listed. Score coverage stays worldwide.</p></div><button className="outline-button" onClick={()=>void refreshMatches()} disabled={matchesLoading}><RefreshCw size={16} className={matchesLoading?'spin':''}/> Refresh scores</button></div>
   {liveMatchesWithStreams.length?<div className="live-list">{liveMatchesWithStreams.map(({match:item,stream})=><article className="live-video" key={item.id}><Radio size={19}/><span><strong>{item.name}</strong><small>{displayMatchStatus(item)} · {item.competition??item.format} · Verified YouTube stream</small></span><a className="outline-button" href={videoSourceUrl(stream)} target="_blank" rel="noopener noreferrer">Open verified stream <ExternalLink size={14}/></a></article>)}</div>:<div className="official-empty"><div className="title-icon"><Clock size={22}/></div><div><strong>{matchesLoading?'Loading live matches…':matchFeed?.state==='error'?'Live scores are temporarily unavailable':result?.videos.length?`Official live broadcasts are available in ${regionName(region)}, but none could be matched to current fixtures.`:'No verified live streams are currently available in your region.'}</strong><p>{checking?'Checking regional broadcast availability.':result?.videos.length?'Browse the verified regional live broadcasts above.':'Browse verified replays and upcoming broadcasts below when available.'}</p></div></div>}
  </section>

  <div className="watch-layout">
   <div className="watch-main-links">
    <section className="card watch-official">
     <div className="card-title"><div className="title-icon green-icon"><Radio size={18}/></div><h2>Verified live YouTube links</h2></div>
     {result?.videos.length?<div className="live-list">{result.videos.map(video=><a className="live-video" href={videoSourceUrl(video)} target="_blank" rel="noopener noreferrer" key={video.id}><Radio size={19}/><span><strong>{video.title}</strong><small>{video.channel} · {video.detail} · {regionName(region)}</small></span><ExternalLink size={16}/></a>)}</div>:<div className="official-empty"><div className="title-icon"><Clock size={22}/></div><div><strong>No verified live streams are currently available in your region.</strong><p>{result?.message??emptyDiscovery.message}</p></div></div>}
     {result&&result.upcoming.length>0&&<div className="live-list">{result.upcoming.map(video=><a className="live-video" href={videoSourceUrl(video)} target="_blank" rel="noopener noreferrer" key={video.id}><CalendarDays size={19}/><span><strong>{video.title}</strong><small>{video.channel} · Scheduled {new Date(video.scheduledAt!).toLocaleString()}</small></span><ExternalLink size={16}/></a>)}</div>}
    </section>
    <section className="world-matches" aria-label="Upcoming cricket broadcasts">
     <div className="replay-title"><div><h2><CalendarDays size={23}/> Upcoming broadcasts</h2><p>Official schedules for {regionName(region)} · Times in {Intl.DateTimeFormat().resolvedOptions().timeZone.replace(/_/g,' ')}</p></div></div>
     {schedule.length>0&&<div className="upcoming-grid keyless-schedule">{schedule.map(item=><article className="card upcoming-card" key={item.title}><span className="upcoming-date"><CalendarDays size={16}/>{new Intl.DateTimeFormat(undefined,{dateStyle:'medium',timeStyle:'short'}).format(new Date(item.startsAt))}</span><strong>{item.title}</strong><span>Super Smash · NZC · {now<Date.parse(item.startsAt)?'Scheduled':'Scheduled start passed — check official coverage'}</span><a className="outline-button" href={'https://www.youtube.com/channel/'+encodeURIComponent(item.channelId)+'/live'} target="_blank" rel="noopener noreferrer"><ExternalLink size={15}/> Open NZC YouTube</a><a className="green" href={item.sourceUrl} target="_blank" rel="noopener noreferrer">Official NZC announcement <ExternalLink size={13}/></a></article>)}</div>}
     {result?.upcoming.length===0&&schedule.length===0&&<div className="card upcoming-empty"><CalendarDays size={22}/><div><strong>{checking?'Checking upcoming streams…':'No verified upcoming streams found'}</strong><p>Upcoming broadcasts are displayed only when the official source and region are confirmed.</p></div></div>}
    </section>
   </div>
   <aside className="watch-aside">
    <section className="card watch-official"><div className="card-title"><div className="title-icon"><Globe2 size={18}/></div><h2>Official channels in {regionName(region)}</h2></div>
     <p className="channel-availability-note">These are official channel pages, not confirmation of a live match. Match broadcasts are listed only when verified above.</p>
     {eligibleProviders.map(channel=><a className="provider-link channel-provider" href={channel.url} target="_blank" rel="noopener noreferrer" key={channel.id}><span className="provider-mark">{channel.mark}</span><span><strong>{channel.name}</strong><small>{channel.region} · Official channel · live status not guaranteed</small></span><ExternalLink size={16}/></a>)}
     {!eligibleProviders.length&&<p className="channel-availability-note">No official channel links are configured for this country yet.</p>}
    </section>
   </aside>
  </div>

  <section className="replay-library" aria-label="External links to cricket replays">
   <div className="replay-title"><div><h2>Verified replays &amp; highlights</h2><p>Only public, embeddable videos from official channels and allowed in {regionName(region)} are listed.</p></div><div className="replay-search"><Search size={18}/><input value={search} onChange={event=>setSearch(event.target.value)} aria-label="Search replays" placeholder="Search teams or match"/></div></div>
   <div className="world-filters"><label>Team<select value={team} onChange={event=>setTeam(event.target.value)}>{['All teams',...teamOptions].map(item=><option key={item}>{item}</option>)}</select></label><label>Category<select value={category} onChange={event=>setCategory(event.target.value)}>{['All categories','Men','Women','Domestic'].map(item=><option key={item}>{item}</option>)}</select></label><label>Format<select value={format} onChange={event=>setFormat(event.target.value)}>{['All formats','T20','ODI','Test','Full match','Super Over'].map(item=><option key={item}>{item}</option>)}</select></label><label>Sort by<select value={sort} onChange={event=>setSort(event.target.value)}><option value="title">Title A–Z</option><option value="channel">Channel A–Z</option><option value="format">Format A–Z</option></select></label><button className="outline-button reset-filters" onClick={()=>{setTeam('All teams');setCategory('All categories');setFormat('All formats');setSort('title');setSearch('')}}>Reset filters</button><span className="result-count" aria-live="polite">{sortedReplays.length} {sortedReplays.length===1?'match':'matches'}</span></div>
   {pageReplays.length?<><div className="replay-grid">{pageReplays.map(video=><a key={video.id} className="replay-card card" href={videoSourceUrl(video)} target="_blank" rel="noopener noreferrer"><div className="replay-info"><span className="replay-type">REPLAY / HIGHLIGHT</span><h3>{video.title}</h3><p>{video.detail}</p><small>{video.channel}{video.category?' · '+video.category:''}</small></div><ExternalLink size={17}/></a>)}</div><div className="replay-pagination"><span aria-live="polite">Showing {(currentReplayPage-1)*8+1}–{Math.min(currentReplayPage*8,sortedReplays.length)} of {sortedReplays.length}</span><div><button type="button" className="outline-button" disabled={currentReplayPage===1} onClick={()=>setReplayPage(page=>Math.max(1,page-1))} aria-label="Previous replay page">Previous</button><span>Page {currentReplayPage} of {replayPageCount}</span><button type="button" className="outline-button" disabled={currentReplayPage===replayPageCount} onClick={()=>setReplayPage(page=>Math.min(replayPageCount,page+1))} aria-label="Next replay page">Next</button></div></div></>:<div className="card empty">{result?.state==='unconfigured'?'Replay availability cannot be verified without the live discovery API key.':result?.state==='error'?'Regional replay availability could not be verified right now.':'No verified replays or highlights are currently available in your region.'}</div>}
  </section>
 </div>
}
