import {channels,emptyDiscovery,MatchVideo,LiveResult,replays,youtubeId} from './video';
import {regionName} from './regions';
type ProviderFetch=typeof fetch;
type SearchItem={id?:{videoId?:string};snippet?:{channelId?:string}};
type Restrictions={allowed?:string[];blocked?:string[]};
type VideoItem={id?:string;snippet?:{title?:string;channelId?:string;channelTitle?:string;liveBroadcastContent?:string};status?:{embeddable?:boolean;privacyStatus?:string};liveStreamingDetails?:{actualStartTime?:string;actualEndTime?:string;scheduledStartTime?:string};contentDetails?:{regionRestriction?:Restrictions}};
export type Catalog={state:'ok'|'unconfigured'|'error';checkedAt:string|null;partial?:boolean;configured?:boolean;message?:string;entries:{video:MatchVideo;restriction?:Restrictions}[]};
const api='https://www.googleapis.com/youtube/v3/';
export const catalogTtl=(c:Catalog)=>c.configured?60_000:c.state==='error'||c.partial?15*60000:60*60000;
export const configuredIds=(value?:string)=>channels.filter(c=>!value||value.split(',').map(x=>x.trim()).includes(c.id)).map(c=>c.id);
/** Two quota-heavy searches per refresh, not one per visitor or every country.
 * Search is intentionally bounded; verified video details are the source of truth. */
export async function discoverCatalog(key:string|undefined,allowedIds=channels.map(c=>c.id),request:ProviderFetch=fetch):Promise<Catalog>{
 if(!key||!allowedIds.length)return {state:'unconfigured',checkedAt:null,entries:[]};
 const verified=channels.filter(c=>allowedIds.includes(c.id)),checkedAt=new Date().toISOString();
 if(!verified.length)return {state:'unconfigured',checkedAt:null,entries:[]};
 const get=async<T,>(path:string,params:Record<string,string>):Promise<T>=>{
  const url=new URL(api+path);Object.entries({...params,key}).forEach(([k,v])=>url.searchParams.set(k,v));const response=await request(url,{signal:AbortSignal.timeout(9000)});if(!response.ok)throw Error('Provider unavailable');return await response.json() as T;
 };
 try{
  const search=await Promise.allSettled(['live','upcoming'].map(eventType=>get<{items?:SearchItem[]}>('search',{part:'snippet',q:'cricket',type:'video',eventType,videoEmbeddable:'true',videoSyndicated:'true',videoCategoryId:'17',maxResults:'50',...(verified.length===1?{channelId:verified[0].id}:{})})));
  if(search.every(x=>x.status==='rejected'))throw Error('Search unavailable');
  const liveIds=search.flatMap(result=>result.status==='fulfilled'?(result.value.items??[]).filter(x=>!x.snippet?.channelId||verified.some(c=>c.id===x.snippet?.channelId)).map(x=>x.id?.videoId).filter((x):x is string=>!!x&&/^[\w-]{11}$/.test(x)):[]);
  const ids=[...new Set([...liveIds,...replays.map(video=>video.id)])];
  const batches=[];for(let i=0;i<ids.length;i+=50)batches.push(ids.slice(i,i+50));
  const details=await Promise.all(batches.map(batch=>get<{items?:VideoItem[]}>('videos',{part:'snippet,status,liveStreamingDetails,contentDetails',id:batch.join(',')})));
  const entries:Catalog['entries']=details.flatMap(d=>d.items??[]).flatMap(v=>{
   const replay=replays.find(item=>item.id===v.id);
   if(replay){
    const source=verified.find(channel=>channel.name===replay.channel&&channel.id===v.snippet?.channelId);
    if(!source||v.status?.embeddable!==true||v.status.privacyStatus!=='public')return [];
    return [{video:replay,restriction:v.contentDetails?.regionRestriction}];
   }
   const source=verified.find(c=>c.id===v.snippet?.channelId),stream=v.liveStreamingDetails;
   if(!source||!v.id||!liveIds.includes(v.id)||v.status?.embeddable!==true||v.status.privacyStatus!=='public'||!stream||stream.actualEndTime)return [];
   const live=v.snippet?.liveBroadcastContent==='live'&&!!stream.actualStartTime;
   const scheduled=stream.scheduledStartTime,upcoming=v.snippet?.liveBroadcastContent==='upcoming'&&!stream.actualStartTime&&!!scheduled&&Date.parse(scheduled)>Date.now();
   if(!live&&!upcoming)return [];
   return [{video:{id:v.id,title:v.snippet?.title||'Official cricket broadcast',channel:source.name,format:live?'Live broadcast':'Scheduled broadcast',detail:live?'Official channel · verified live':'Official channel · scheduled',kind:live?'live':'upcoming',...(scheduled?{scheduledAt:scheduled}:{})},restriction:v.contentDetails?.regionRestriction}];
  });
  return {state:'ok',checkedAt,partial:search.some(x=>x.status==='rejected'),entries};
 }catch{return {state:'error',checkedAt,entries:[]}}
}
export async function discoverConfiguredCatalog(key:string|undefined,sourceUrl:string,request:ProviderFetch=fetch):Promise<Catalog>{
 const checkedAt=new Date().toISOString(),id=youtubeId(sourceUrl);
 if(!id)return {state:'error',checkedAt,configured:true,message:'YOUTUBE_LIVE_URL must be a YouTube video or live URL.',entries:[]};
 if(!key)return {state:'unconfigured',checkedAt:null,configured:true,message:'Set YOUTUBE_API_KEY to verify the configured YouTube stream.',entries:[]};
 try{
  const url=new URL(api+'videos');
  Object.entries({part:'snippet,status,liveStreamingDetails,contentDetails',id,key}).forEach(([name,value])=>url.searchParams.set(name,value));
  const response=await request(url,{signal:AbortSignal.timeout(9000)});
  if(!response.ok)return {state:'error',checkedAt,configured:true,message:'YouTube could not verify the configured stream. Check the API key, enabled API, and quota.',entries:[]};
  const body=await response.json() as {items?:VideoItem[]};
  const item=body.items?.find(video=>video.id===id);
  if(!item)return {state:'error',checkedAt,configured:true,message:'The configured YouTube video was not found or is not accessible to the Data API.',entries:[]};
  const stream=item.liveStreamingDetails;
  if(item.status?.privacyStatus!=='public'||item.status.embeddable!==true||!stream||stream.actualEndTime){
   return {state:'ok',checkedAt,configured:true,message:'The configured video must be public, embeddable, and currently broadcasting to appear as live.',entries:[]};
  }
  const live=item.snippet?.liveBroadcastContent==='live'&&!!stream.actualStartTime;
  const scheduledAt=stream.scheduledStartTime;
  const upcoming=item.snippet?.liveBroadcastContent==='upcoming'&&!stream.actualStartTime&&!!scheduledAt&&Date.parse(scheduledAt)>Date.now();
  if(!live&&!upcoming)return {state:'ok',checkedAt,configured:true,message:'The configured YouTube video is not currently live. It will appear when its broadcast starts.',entries:[]};
  const video:MatchVideo={
   id,title:item.snippet?.title||'Configured YouTube cricket stream',
   channel:item.snippet?.channelTitle||'Configured YouTube channel',
   format:live?'Live broadcast':'Scheduled broadcast',
   detail:live?'Site-configured · verified live':'Site-configured · scheduled',
   kind:live?'live':'upcoming',configured:true,
   ...(scheduledAt?{scheduledAt}:{})
  };
  return {state:'ok',checkedAt,configured:true,entries:[{video,restriction:item.contentDetails?.regionRestriction}]};
 }catch{
  return {state:'error',checkedAt,configured:true,message:'Could not verify the configured YouTube stream. Check the server connection and try again.',entries:[]};
 }
}
export function filterCatalog(catalog:Catalog,region:string):LiveResult{
 const eligible=catalog.entries.filter(({restriction})=>!restriction?.blocked?.includes(region)&&(!restriction?.allowed||restriction.allowed.includes(region))).map(x=>x.video);
 const videos=eligible.filter(v=>v.kind==='live'),upcoming=eligible.filter(v=>v.kind==='upcoming'&&!!v.scheduledAt&&Date.parse(v.scheduledAt)>Date.now()).sort((a,b)=>Date.parse(a.scheduledAt!)-Date.parse(b.scheduledAt!));
 const availableReplays=eligible.filter(v=>v.kind==='replay');
 const state=catalog.state==='unconfigured'?'unconfigured':videos.length?'live':catalog.state==='error'||catalog.partial?'error':'none';
 const location=regionName(region);
 return {state,region,videos,upcoming,replays:availableReplays,checkedAt:catalog.checkedAt,message:catalog.message??(state==='unconfigured'?emptyDiscovery.message:state==='live'?(catalog.configured?'Your configured YouTube broadcast is live and embeddable for '+location+'.':'Official live broadcast'+(videos.length>1?'s':'')+' found for '+location+'. Availability may change on YouTube.'):state==='error'?'Some live sources could not be checked. Only replays verified for this region are shown.':'No eligible live broadcast found for '+location+' in the latest official-channel search. Only replays verified for this region are shown.')};
}
export async function discoverLive(key:string|undefined,region='IN',allowedIds=channels.map(c=>c.id),request:ProviderFetch=fetch):Promise<LiveResult>{
 return filterCatalog(await discoverCatalog(key,allowedIds,request),region);
}
let cached:{key:string;until:number;catalog:Catalog}|null=null;
let pending:{key:string;promise:Promise<Catalog>}|null=null;
let configuredCache:{key:string;until:number;catalog:Catalog}|null=null;
let configuredPending:{key:string;promise:Promise<Catalog>}|null=null;
export async function cachedCatalog(key:string|undefined,configuredChannels?:string):Promise<Catalog>{
 const ids=configuredIds(configuredChannels),cacheKey=(key??'')+':'+ids.join(',');
 if(!key||!ids.length)return {state:'unconfigured',checkedAt:null,entries:[]};
 if(cached?.key===cacheKey&&cached.until>Date.now())return cached.catalog;
 if(pending?.key===cacheKey)return pending.promise;
 const promise=discoverCatalog(key,ids).then(catalog=>{cached={key:cacheKey,until:Date.now()+catalogTtl(catalog),catalog};return catalog}).finally(()=>{if(pending?.promise===promise)pending=null});
 pending={key:cacheKey,promise};return promise;
}
export async function cachedDiscovery(key:string|undefined,region='IN',configuredChannels?:string,configuredLiveUrl?:string):Promise<LiveResult>{
 if(configuredLiveUrl){
  const videoId=youtubeId(configuredLiveUrl),cacheKey=(key??'')+':'+(videoId??configuredLiveUrl);
  if(configuredCache?.key===cacheKey&&configuredCache.until>Date.now())return filterCatalog(configuredCache.catalog,region);
  if(configuredPending?.key===cacheKey)return filterCatalog(await configuredPending.promise,region);
  const promise=discoverConfiguredCatalog(key,configuredLiveUrl).then(catalog=>{configuredCache={key:cacheKey,until:Date.now()+catalogTtl(catalog),catalog};return catalog}).finally(()=>{if(configuredPending?.promise===promise)configuredPending=null});
  configuredPending={key:cacheKey,promise};return filterCatalog(await promise,region);
 }
 return filterCatalog(await cachedCatalog(key,configuredChannels),region);
}
