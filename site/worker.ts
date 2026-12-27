// This Worker serves the hosted UI and the optional live discovery endpoint.
// The original persistent Express match simulator is deployed separately.
import {cachedCatalog,cachedDiscovery,filterCatalog,configuredIds,catalogTtl,type Catalog} from '../shared/live-discovery';
import {cachedRealMatches,type RealFeed} from '../shared/real-matches';
import {cachedSportScores,cachedSportDetail,validFixtureDay,validateDetailId,utcDay,SPORTSCOREREFRESH,SPORTDETAILREFRESH,type SportDetail} from '../shared/sportscore';
import {normalizeRegion} from '../shared/regions';
import {assets} from 'site-assets';
type Env={CRICKET_API_KEY?:string;CRICKET_REFRESH_SECONDS?:string;YOUTUBE_API_KEY?:string;YOUTUBE_REGION?:string;YOUTUBE_CHANNEL_IDS?:string;YOUTUBE_LIVE_URL?:string};
type Asset={body:string;type:string};
const files=assets as Record<string,Asset>;
const json=(data:unknown,status=200,cacheControl='no-store')=>new Response(JSON.stringify(data),{status,headers:{'content-type':'application/json; charset=utf-8','cache-control':cacheControl}});
export default {
 async fetch(request:Request,env:Env){
  const url=new URL(request.url);
  if(request.method!=='GET'&&request.method!=='HEAD')return new Response('Method not allowed',{status:405});
  if(url.pathname==='/api/health')return json({status:'ok'});
  if(url.pathname==='/api/real-matches'){
   const day=url.searchParams.get('date');
   if(day!==null&&!validFixtureDay(day))return json({error:'Invalid or out-of-range fixture date'},400);
   const cache=(globalThis.caches as CacheStorage & {default?:Cache})?.default;
   const key=new Request(url.origin+'/_internal/sportscore-v2?date='+encodeURIComponent(day??'home:'+utcDay()));
   if(cache){try{const hit=await cache.match(key);if(hit)return json(await hit.json() as RealFeed)}catch{/* fall through */}}
   let feed=await cachedSportScores(day);
   // Keep the prior optional keyed adapter for failover of the default list only.
   if(feed.state==='error'&&!day&&env.CRICKET_API_KEY){const fallback=await cachedRealMatches(env.CRICKET_API_KEY,env.CRICKET_REFRESH_SECONDS);if(fallback.state==='ok'||fallback.state==='stale'){if(cache){try{await cache.put(key,json(fallback,200,'public, max-age='+fallback.refreshSeconds))}catch{/* render uncached result */}}return json(fallback)}}
   if(cache){try{await cache.put(key,json(feed,200,'public, max-age='+SPORTSCOREREFRESH))}catch{/* render uncached result */}}
   return json(feed);
  }
  if(url.pathname==='/api/real-match-detail'){
   const id=url.searchParams.get('id');if(!validateDetailId(id))return json({error:'Invalid match identifier'},400);
   const cache=(globalThis.caches as CacheStorage & {default?:Cache})?.default;
   const key=new Request(url.origin+'/_internal/sportscore-detail-v2?id='+encodeURIComponent(id!));
   if(cache){try{const hit=await cache.match(key);if(hit)return json(await hit.json() as SportDetail)}catch{/* fall through */}}
   const detail=await cachedSportDetail(id!,env.CRICKET_API_KEY,fetch,env.CRICKET_REFRESH_SECONDS);
   if(cache){try{await cache.put(key,json(detail,200,'public, max-age='+SPORTDETAILREFRESH))}catch{/* render uncached result */}}
   return json(detail);
  }
  if(url.pathname==='/api/video/live'){
   const region=normalizeRegion(url.searchParams.get('region')??env.YOUTUBE_REGION??'IN');
   if(!region)return json({error:'Invalid country or region code'},400);
   if(env.YOUTUBE_LIVE_URL)return json(await cachedDiscovery(env.YOUTUBE_API_KEY,region,env.YOUTUBE_CHANNEL_IDS,env.YOUTUBE_LIVE_URL));
   if(!env.YOUTUBE_API_KEY)return json(filterCatalog({state:'unconfigured',checkedAt:null,entries:[]},region));
   // Cache the global provider catalog; country availability is filtered per request.
   const cache=(globalThis.caches as CacheStorage & {default?:Cache})?.default;
   const key=new Request(url.origin+'/_internal/video-catalog-v2?channels='+encodeURIComponent(configuredIds(env.YOUTUBE_CHANNEL_IDS).join(',')));
   if(cache){try{const hit=await cache.match(key);if(hit)return json(filterCatalog(await hit.json() as Catalog,region))}catch{/* provider can still run */}}
   const catalog=await cachedCatalog(env.YOUTUBE_API_KEY,env.YOUTUBE_CHANNEL_IDS);
   if(cache&&catalog.state==='ok'){try{await cache.put(key,json(catalog,200,'public, max-age='+Math.floor(catalogTtl(catalog)/1000)))}catch{/* playback remains available */}}
   return json(filterCatalog(catalog,region));
  }
  if(url.pathname.startsWith('/api/')||url.pathname==='/ws')return json({error:'This hosted version serves the real match feed and video viewer. Run the full Express application for the simulator API.'},404);
  const file=files[url.pathname]??(url.pathname==='/'?files['/index.html']:undefined);
  if(!file)return new Response('Not found',{status:404});
  return new Response(request.method==='HEAD'?null:file.body,{headers:{
    'content-type':file.type,
    'cache-control':url.pathname.startsWith('/assets/')?'public,max-age=31536000,immutable':'no-cache',
    'referrer-policy':'strict-origin-when-cross-origin',
    'x-content-type-options':'nosniff'
  }});
 }
};
