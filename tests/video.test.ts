import test from 'node:test';
import assert from 'node:assert/strict';
import {youtubeId,replays,channels,officialChannelVideo,videoEmbedUrl,videoSourceUrl,activeChannelSchedule,teamChannelIds,channelIdsForRegion,channelsForCountry} from '../shared/video';
import {discoverLive,discoverCatalog,discoverConfiguredCatalog,filterCatalog} from '../shared/live-discovery';
import {normalizeRegion,regionCodes} from '../shared/regions';
test('validates official YouTube URLs and rejects lookalike domains',()=>{
 assert.equal(youtubeId('https://youtube.com/live/RCPa8gsowXc?feature=share'),'RCPa8gsowXc');
 assert.equal(youtubeId('https://youtu.be/RCPa8gsowXc'),'RCPa8gsowXc');
 assert.equal(youtubeId('https://www.youtube.com/watch?v=RCPa8gsowXc'),'RCPa8gsowXc');
 assert.equal(youtubeId('https://youtube.com.evil.invalid/watch?v=RCPa8gsowXc'),null);
 assert.equal(youtubeId('javascript:alert(1)'),null);
 assert.equal(youtubeId('https://youtube.com/channel/xyz'),null);
 assert.equal(new Set(replays.map(r=>r.id)).size,replays.length);assert.equal(replays.length,23);
 assert.equal(channels.length,19);assert.equal(regionCodes.length,249);
 assert.equal(normalizeRegion('gb'),'GB');assert.equal(normalizeRegion('XX'),null);
});
test('discovery without a provider key never labels replays as live',async()=>{
 const data=await discoverLive(undefined,'ZA');assert.equal(data.state,'unconfigured');assert.equal(data.region,'ZA');assert.equal(data.videos.length,0);assert.equal(data.upcoming.length,0);
});
test('worldwide catalog verifies official live and scheduled metadata; country filters use same catalog',async()=>{
 const valid='Live0000001',blocked='Block000001',archived='Archv000001',unofficial='Unoff000001',scheduled='Sched000001',privateVideo='Privt000001';
 const start=new Date(Date.now()+3600_000).toISOString();
 const base={status:{embeddable:true,privacyStatus:'public'},snippet:{title:'Test official stream',channelId:channels[0].id,liveBroadcastContent:'live'},liveStreamingDetails:{actualStartTime:'2026-12-26T00:00:00Z'}};
 let calls=0;
 const provider=(async(input:RequestInfo|URL)=>{
  calls++;const url=new URL(String(input));assert.equal(url.origin,'https://www.googleapis.com');
  if(url.pathname.endsWith('/search')){assert.ok(['live','upcoming'].includes(url.searchParams.get('eventType')!));assert.equal(url.searchParams.get('videoEmbeddable'),'true');assert.equal(url.searchParams.has('regionCode'),false);return Response.json({items:[valid,blocked,archived,unofficial,scheduled,privateVideo].map(videoId=>({id:{videoId}}))})}
  return Response.json({items:[{...base,id:valid},{...base,id:blocked,contentDetails:{regionRestriction:{blocked:['IN'],allowed:['GB','IN']}}},{...base,id:archived,liveStreamingDetails:{...base.liveStreamingDetails,actualEndTime:'2026-12-26T10:00:00Z'}},{...base,id:unofficial,snippet:{...base.snippet,channelId:'unknown'}},{...base,id:scheduled,snippet:{...base.snippet,liveBroadcastContent:'upcoming'},liveStreamingDetails:{scheduledStartTime:start},contentDetails:{regionRestriction:{allowed:['GB']}}},{...base,id:privateVideo,status:{embeddable:true,privacyStatus:'private'}}]});
 }) as typeof fetch;
 const catalog=await discoverCatalog('dummy-key',[channels[0].id],provider);assert.equal(calls,3);
 const india=filterCatalog(catalog,'IN'),uk=filterCatalog(catalog,'GB'),usa=filterCatalog(catalog,'US');
 assert.equal(india.state,'live');assert.deepEqual(india.videos.map(v=>v.id),[valid]);assert.equal(india.upcoming.length,0);
 assert.deepEqual(uk.videos.map(v=>v.id),[valid,blocked]);assert.equal(uk.upcoming[0].id,scheduled);assert.equal(uk.upcoming[0].kind,'upcoming');assert.equal(uk.upcoming[0].scheduledAt,start);
 assert.deepEqual(usa.videos.map(v=>v.id),[valid]);assert.equal(usa.upcoming.length,0);assert.equal(calls,3);
});
test('provider failure or empty results keep the replay fallback honest',async()=>{
 const error=await discoverLive('dummy','IN',[channels[0].id],(async()=>new Response('quota exceeded',{status:403})) as typeof fetch);assert.equal(error.state,'error');
 const none=await discoverLive('dummy','IN',[channels[0].id],(async()=>Response.json({items:[]})) as typeof fetch);assert.equal(none.state,'none');
});

test('configured authorized YouTube Live URL is verified and filtered by region',async()=>{
 const streamId='RCPa8gsowXc';
 const provider=(async(input:RequestInfo|URL)=>{
  const url=new URL(String(input));
  assert.ok(url.pathname.endsWith('/videos'));
  assert.equal(url.searchParams.get('id'),streamId);
  return Response.json({items:[{
   id:streamId,
   snippet:{title:'Authorized live cricket',channelTitle:'Site cricket channel',liveBroadcastContent:'live'},
   status:{embeddable:true,privacyStatus:'public'},
   liveStreamingDetails:{actualStartTime:'2026-12-26T23:00:00Z'},
   contentDetails:{regionRestriction:{allowed:['GB','IN'],blocked:['IN']}}
  }]});
 }) as typeof fetch;
 const catalog=await discoverConfiguredCatalog('dummy-key','https://youtube.com/live/'+streamId,provider);
 const india=filterCatalog(catalog,'IN'),uk=filterCatalog(catalog,'GB');
 assert.equal(india.state,'none');assert.equal(india.videos.length,0);
 assert.equal(uk.state,'live');assert.equal(uk.videos[0].configured,true);
 assert.equal(uk.videos[0].channel,'Site cricket channel');
 assert.match(uk.message,/configured YouTube broadcast is live/);
});
test('configured YouTube video is not called live when ended or not embeddable',async()=>{
 const catalog=await discoverConfiguredCatalog('dummy-key','https://youtu.be/RCPa8gsowXc',(async()=>Response.json({items:[{
  id:'RCPa8gsowXc',snippet:{liveBroadcastContent:'live'},
  status:{embeddable:false,privacyStatus:'public'},
  liveStreamingDetails:{actualStartTime:'2026-12-26T23:00:00Z'}
 }]})) as typeof fetch);
 const result=filterCatalog(catalog,'IN');
 assert.equal(result.state,'none');assert.equal(result.videos.length,0);
 assert.match(result.message,/public, embeddable, and currently broadcasting/);
});

test('match teams and countries resolve to regional official channels',()=>{
 assert.ok(teamChannelIds(['India','Australia']).includes('UCt2JXOLNxqry7B_4rRZME3Q'));
 assert.ok(teamChannelIds(['New Zealand','Australia']).includes('UCuKowzPg2-A0FcmyPa3yWug'));
 assert.ok(channelIdsForRegion('NZ').includes('UCuKowzPg2-A0FcmyPa3yWug'));
 assert.ok(channelIdsForRegion('GB').includes('UCz1D0n02BR3t51KuBOPmfTQ'));
 assert.ok(channelsForCountry('GB').some(channel=>channel.name==='England & Wales Cricket Board'));
 assert.ok(!channelsForCountry('IN').some(channel=>channel.name==='England & Wales Cricket Board'));
});
test('curated replays require a verified official channel and are region-filtered',async()=>{
 const replay=replays.find(video=>video.id==='RCPa8gsowXc')!,source=channels.find(channel=>channel.name===replay.channel)!;
 const provider=(async(input:RequestInfo|URL)=>{
  const url=new URL(String(input));
  if(url.pathname.endsWith('/search'))return Response.json({items:[]});
  assert.ok(url.searchParams.get('id')?.split(',').includes(replay.id));
  return Response.json({items:[{id:replay.id,snippet:{channelId:source.id},status:{embeddable:true,privacyStatus:'public'},contentDetails:{regionRestriction:{allowed:['GB'],blocked:['IN']}}}]});
 }) as typeof fetch;
 const catalog=await discoverCatalog('dummy-key',[source.id],provider);
 assert.deepEqual(filterCatalog(catalog,'GB').replays.map(video=>video.id),[replay.id]);
 assert.deepEqual(filterCatalog(catalog,'IN').replays,[]);
});
test('keyless official channel player uses permitted YouTube origins and keeps live status unverified',()=>{
 const c=channels.find(c=>c.name==='New Zealand Cricket')!;
 const v=officialChannelVideo(c), url=new URL(videoEmbedUrl(v,'https://krikbuzz.example'));
 assert.equal(v.kind,'channel');assert.match(v.detail,/not verified/);
 assert.equal(url.origin,'https://www.youtube.com');assert.equal(url.pathname,'/embed/live_stream');assert.equal(url.searchParams.get('channel'),c.id);
 assert.equal(url.searchParams.get('origin'),'https://krikbuzz.example');
 assert.equal(url.searchParams.get('enablejsapi'),'1');
 assert.equal(videoSourceUrl(v),'https://www.youtube.com/channel/'+c.id+'/live');
 assert.throws(()=>videoEmbedUrl({...v,id:'unknown-channel'},'https://krikbuzz.example'));
 const replay=replays.find(r=>r.id==='mDdilSLrTjw')!;
 assert.equal(replay.kind,'replay');
 assert.equal(new URL(videoEmbedUrl(replay,'https://krikbuzz.example')).pathname,'/embed/mDdilSLrTjw');
 assert.equal(new URL(videoSourceUrl(replay)).searchParams.get('v'),replay.id);
});
test('official schedule entries never claim verified live video and expire',()=>{
 const rows=activeChannelSchedule(Date.parse('2026-12-26T17:00:00Z'));
 assert.equal(rows.length,3);assert.equal(rows[0].startsAt,'2026-12-26T23:00:00Z');
 assert.ok(rows.every(m=>m.sourceUrl.startsWith('https://www.nzc.nz/')));
 assert.equal(activeChannelSchedule(Date.parse('2026-12-28T00:00:00Z')).length,0);
});
