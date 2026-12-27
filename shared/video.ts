export type MatchVideo={id:string;title:string;channel:string;format:string;detail:string;kind:'live'|'replay'|'external'|'upcoming'|'channel';matchType?:'T20'|'ODI'|'Test';category?:'Men'|'Women'|'Domestic';teams?:string[];scheduledAt?:string;configured?:boolean};
export type LiveResult={state:'live'|'none'|'unconfigured'|'error';videos:MatchVideo[];upcoming:MatchVideo[];replays:MatchVideo[];region:string;checkedAt:string|null;message:string};
export type Provider={id:string;name:string;url:string;mark:string;region:'Global'|'Asia'|'Europe'|'Africa'|'Americas'|'Oceania';countryCodes?:string[]};
const channel=(id:string,name:string,mark:string,region:Provider['region'],handle?:string,countryCodes?:string[]):Provider=>({id,name,mark,region,...(countryCodes?{countryCodes}:{}),url:'https://www.youtube.com/'+(handle?'@'+handle:'channel/'+id)+'/streams'});
export const channels:Provider[]=[
 channel('UCt2JXOLNxqry7B_4rRZME3Q','International Cricket Council','ICC','Global','ICC'),
 channel('UCuKowzPg2-A0FcmyPa3yWug','New Zealand Cricket','NZC','Oceania','nzctv',['NZ']),
 channel('UCz1D0n02BR3t51KuBOPmfTQ','England & Wales Cricket Board','ECB','Europe','officialenglandcricket',['GB']),
 channel('UCkBY0aHJP9BwjZLDYxAQrKg','Cricket Australia','CA','Oceania','cricketcomau',['AU']),
 channel('UCiWrjBhlICf_L_RK5y6Vrxw','Pakistan Cricket','PCB','Asia','pakistancricket',['PK']),
 channel('UCJA-NQ4MtcRIog66wziD8fA','Sri Lanka Cricket','SLC','Asia','srilankacricket',['LK']),
 channel('UCzevPCfP7MtRqOB0ZkU5cwg','Cricket South Africa','CSA','Africa','cricketsatv',['ZA']),
 channel('UC2MHTOXktfTK26aDKyQs3cQ','Windies Cricket','CWI','Americas','windiescricket'),
 channel('UCY3N2mFyFf6RkaQbPdFj-dg','Cricket Ireland Live','CI','Europe','CricketIrelandLive',['IE']),
 channel('UC-PTVoMuQbduPiUguSVaqfA','Cricket Scotland','CS','Europe',undefined,['GB']),
 channel('UCIikhfeUgjUP3a75TS_3PBw','USA Cricket','USA','Americas',undefined,['US']),
 channel('UCtQjXG3rS5XmFfX-4mOA-MQ','Cricket Namibia','NAM','Africa',undefined,['NA']),
 channel('UC0gsMYK1dqQ5KqOQfavVNkg','Bangladesh Cricket Board','BCB','Asia','bcbtigercricket',['BD']),
 channel('UCdFZnFf0nGeync5_gLJvcfg','Afghanistan Cricket Board','ACB','Asia','ACBofficial',['AF']),
 channel('UClpu0IX_KhT4IlQzmEs76sg','Cricket Association of Nepal','CAN','Asia','cricketassociationofnepal',['NP']),
 channel('UCe-5I6Hd1Oxy9xke1a_LIaQ','Zimbabwe Cricket','ZC','Africa','zimbabwecricket431',['ZW']),
 channel('UCt_Ml23H70ncuMlAgbIGlKA','Caribbean Premier League','CPL','Americas','OfficialCPLT20'),
 channel('UCPDAFa3eTpUhugfKPuvxPww','The Hundred','100','Europe','thehundred'),
 channel('UC2t9imwIR7xlDfma3CmRKJQ','T Sports','TS','Asia','TSportsbd')
];
const teamChannels:Record<string,string[]>={
 INDIA:['UCiWrjBhlICf_L_RK5y6Vrxw','UCt2JXOLNxqry7B_4rRZME3Q'],
 PAKISTAN:['UCiWrjBhlICf_L_RK5y6Vrxw','UCt2JXOLNxqry7B_4rRZME3Q'],
 BANGLADESH:['UC2t9imwIR7xlDfma3CmRKJQ','UCt2JXOLNxqry7B_4rRZME3Q'],
 AUSTRALIA:['UCkBY0aHJP9BwjZLDYxAQrKg','UCt2JXOLNxqry7B_4rRZME3Q'],
 'NEW ZEALAND':['UCuKowzPg2-A0FcmyPa3yWug','UCt2JXOLNxqry7B_4rRZME3Q'],
 ENGLAND:['UCz1D0n02BR3t51KuBOPmfTQ','UCPDAFa3eTpUhugfKPuvxPww','UCt2JXOLNxqry7B_4rRZME3Q'],
 'SOUTH AFRICA':['UCzevPCfP7MtRqOB0ZkU5cwg','UCt2JXOLNxqry7B_4rRZME3Q'],
 'WEST INDIES':['UC2MHTOXktfTK26aDKyQs3cQ','UCt2JXOLNxqry7B_4rRZME3Q'],
 IRELAND:['UCY3N2mFyFf6RkaQbPdFj-dg','UCt2JXOLNxqry7B_4rRZME3Q'],
 SCOTLAND:['UC-PTVoMuQbduPiUguSVaqfA','UCt2JXOLNxqry7B_4rRZME3Q'],
 'SRI LANKA':['UCJA-NQ4MtcRIog66wziD8fA','UCt2JXOLNxqry7B_4rRZME3Q'],
 'USA':['UCIikhfeUgjUP3a75TS_3PBw','UCt2JXOLNxqry7B_4rRZME3Q'],
 NAMIBIA:['UCtQjXG3rS5XmFfX-4mOA-MQ','UCt2JXOLNxqry7B_4rRZME3Q'],
 ZIMBABWE:['UCe-5I6Hd1Oxy9xke1a_LIaQ','UCt2JXOLNxqry7B_4rRZME3Q']
};
export function teamChannelIds(teamNames:string[]):string[]{
 const ids=new Set<string>();
 for(const team of teamNames){const name=team.toUpperCase();for(const [key,value] of Object.entries(teamChannels))if(name.includes(key))value.forEach(id=>ids.add(id))}
 return [...ids];
}
export function channelIdsForRegion(region:string):string[]{
 return channelsForCountry(region).map(channel=>channel.id);
}
const replay=(id:string,title:string,source:string,format:string,detail:string,teams:string[],matchType?:MatchVideo['matchType'],category?:MatchVideo['category']):MatchVideo=>({id,title,channel:source,format,detail,teams,matchType,category,kind:'replay'});
export const replays:MatchVideo[]=[
 replay('RCPa8gsowXc','India vs New Zealand','New Zealand Cricket','Full match','3rd T20I · 2020 · Hamilton',['India','New Zealand'],'T20','Men'),
 replay('H3ftY4cyMT0','England Women vs Australia Women','England & Wales Cricket Board','Full match','2023 IT20 · Lord’s',['England','Australia'],'T20','Women'),
 replay('uO9cH5jpDGM','West Indies vs Ireland','Windies Cricket','Full match','International match replay',['West Indies','Ireland'],undefined,'Men'),
 replay('dXyJJ7Ur9wk','Sri Lanka vs England','Sri Lanka Cricket','Match replay','1st T20I · 2026',['Sri Lanka','England'],'T20','Men'),
 replay('ByP8M_s5ASo','Jamaica Tallawahs vs St Kitts & Nevis Patriots','Caribbean Premier League','Full match','CPL · 2019 · Port of Spain',['West Indies','Jamaica Tallawahs','St Kitts & Nevis Patriots'],'T20','Domestic'),
 replay('BIzCccTiCZc','Guyana Amazon Warriors vs Trinbago Knight Riders','Caribbean Premier League','Full match','CPL · 2018 final',['West Indies','Guyana Amazon Warriors','Trinbago Knight Riders'],'T20','Domestic'),
 replay('Oe93S1y-vkw','USA vs Papua New Guinea','USA Cricket','Match replay','ICC World Cricket League 2 · ODI',['USA','Papua New Guinea'],'ODI','Men'),
 replay('L1XBNmYXwUY','Scotland Women vs Netherlands Women','Cricket Scotland','Match replay','Women’s T20 International Tri-Series',['Scotland','Netherlands'],'T20','Women'),
 replay('Txq8RoclyKM','England vs New Zealand','England & Wales Cricket Board','Full match','International T20 · 2023',['England','New Zealand'],'T20','Men'),
 replay('SvznqM9F_Sk','South Africa Emerging Women vs Bangladesh Emerging Women','Cricket South Africa','Match replay','Emerging women’s international',['South Africa','Bangladesh'],undefined,'Women'),
 replay('3FwR8J-bEz0','Abbottabad vs Karachi Whites','Pakistan Cricket','Match replay','National T20 · 2023–24 final',['Pakistan','Abbottabad','Karachi Whites'],'T20','Domestic'),
 replay('L3K1-0jquqs','Ireland vs India','Cricket Ireland Live','Match replay','1st T20I',['Ireland','India'],'T20','Men'),
 replay('IA5BNsNu6fw','West Indies vs England','Windies Cricket','Full match','1st IT20 · 2022',['West Indies','England'],'T20','Men'),
 replay('A_KBu8q4iOY','England vs Sri Lanka','England & Wales Cricket Board','Full match','1st T20I · 2021',['England','Sri Lanka'],'T20','Men'),
 replay('sfSTPpVpExo','New Zealand vs Australia','New Zealand Cricket','Full match','1st T20I · 2021 · Christchurch',['New Zealand','Australia'],'T20','Men'),
 replay('QmyP2DlJCsk','West Indies vs England','Windies Cricket','Full day','1st Test · Day 1 · Barbados',['West Indies','England'],'Test','Men'),
 replay('ceaXPocPcg8','Sindh vs Balochistan','Pakistan Cricket','Match replay','National T20 · 2021 · Match 29',['Pakistan','Sindh','Balochistan'],'T20','Domestic'),
 replay('XzCRDNKqUAg','Australian One Day Cup','Cricket Australia','Multi-match stream','2025–26 · Round 4',['Australia'],'ODI','Domestic'),
 replay('LhDR57UXZ1w','Sri Lanka vs England','Sri Lanka Cricket','Match replay','3rd T20I · 2026',['Sri Lanka','England'],'T20','Men'),
 replay('FhrsojTq3nw','Castle Lite Series','Cricket Namibia','Match replay','T20 · Game 2',['Namibia'],'T20'),
 replay('2rM0xxFvPHc','New Zealand vs Australia','New Zealand Cricket','Full match','2nd T20I · 2021 · Dunedin',['New Zealand','Australia'],'T20','Men'),
 replay('mDdilSLrTjw','Seven Rings vs Citizens Bank','T Sports','Match replay','D3 Trophy · 26 Dec 2026 · Bangladesh',['Seven Rings','Citizens Bank'],'T20','Domestic'),
 replay('PJutG613i7E','India vs New Zealand: Super Over','New Zealand Cricket','Super Over','3rd T20I · 2020 · Hamilton',['India','New Zealand'],'T20','Men')
];
export const youtubeId=(raw:string):string|null=>{
 const value=raw.trim();if(/^[\w-]{11}$/.test(value))return value;
 try{
  const u=new URL(value); if(u.protocol!=='https:'&&u.protocol!=='http:')return null;
  const host=u.hostname.toLowerCase();let id:string|null=null;
  if(host==='youtu.be')id=u.pathname.split('/')[1]??null;
  else if(['youtube.com','www.youtube.com','m.youtube.com','youtube-nocookie.com','www.youtube-nocookie.com'].includes(host)){
   if(u.pathname==='/watch')id=u.searchParams.get('v');
   else if(/^\/(live|embed|shorts)\//.test(u.pathname))id=u.pathname.split('/')[2]??null;
  }
  return id&&/^[\w-]{11}$/.test(id)?id:null;
 }catch{return null}
};
export const watchUrl=(id:string)=>'https://www.youtube.com/watch?v='+encodeURIComponent(id);
// Only known official channels can use the broadcaster's permanent live-player URL.
export const officialChannelVideo=(provider:Provider):MatchVideo=>({id:provider.id,title:provider.name+' — official live channel',channel:provider.name,format:'Live channel',detail:'The official player will show a broadcast only when available. Match and live status are not verified.',kind:'channel'});
export function videoEmbedUrl(video:MatchVideo,origin:string):string{
 const channel=video.kind==='channel';
 if(channel?!channels.some(c=>c.id===video.id):!/^[\w-]{11}$/.test(video.id))throw Error('Invalid video source');
 const url=new URL('https://www.youtube.com/embed/'+(channel?'live_stream':video.id));
 if(channel)url.searchParams.set('channel',video.id);
 for(const [key,value] of Object.entries({autoplay:'1',mute:'1',playsinline:'1',enablejsapi:'1',origin,rel:'0'}))url.searchParams.set(key,value);
 return url.toString();
}
export function videoSourceUrl(video:MatchVideo):string{
 return video.kind==='channel'?'https://www.youtube.com/channel/'+encodeURIComponent(video.id)+'/live':watchUrl(video.id);
}
export type ScheduledChannelMatch={title:string;startsAt:string;endsAt:string;channelId:string;sourceUrl:string};
export const scheduledChannelMatches:ScheduledChannelMatch[]=[
 {title:'Central Hinds vs Wellington Blaze',startsAt:'2026-12-26T23:00:00Z',endsAt:'2026-12-27T03:00:00Z',channelId:'UCuKowzPg2-A0FcmyPa3yWug',sourceUrl:'https://www.nzc.nz/super-smash-squad-news-round-one/'},
 {title:'Otago Sparks vs Canterbury Magicians',startsAt:'2026-12-26T23:30:00Z',endsAt:'2026-12-27T03:30:00Z',channelId:'UCuKowzPg2-A0FcmyPa3yWug',sourceUrl:'https://www.nzc.nz/super-smash-squad-news-round-one/'},
 {title:'Central Stags vs Wellington Firebirds',startsAt:'2026-12-27T02:45:00Z',endsAt:'2026-12-27T06:45:00Z',channelId:'UCuKowzPg2-A0FcmyPa3yWug',sourceUrl:'https://www.nzc.nz/super-smash-squad-news-round-one/'}
];
export const activeChannelSchedule=(now=Date.now())=>scheduledChannelMatches.filter(m=>Date.parse(m.endsAt)>now);
export const channelsForCountry=(region:string)=>channels.filter(channel=>channel.region==='Global'||channel.countryCodes?.includes(region));
export const emptyDiscovery:LiveResult={state:'unconfigured',videos:[],upcoming:[],replays:[],region:'IN',checkedAt:null,message:'Automatic broadcast verification is unavailable without a YouTube API key. Official live streams and replay availability cannot be verified right now.'};
