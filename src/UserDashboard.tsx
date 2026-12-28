import type {ReactNode} from 'react';
import {CalendarDays,Clock,Globe2,LogOut,Radio,RefreshCw,Star,Trophy,WifiOff} from 'lucide-react';
import CountryPicker from './CountryPicker';
import {useRealMatchFeed} from './RealMatches';
import {displayMatchStatus,stableTeamId,type FavoriteTeam,type RealMatch} from '../shared/real-matches';
import {regionName} from '../shared/regions';

type Prediction={innings:number;over:number;bucket:string;points:number|null;actual?:number|null};
type Standing={position:number;points:number;correct:number;total:number}|null;

export default function UserDashboard({name,email,countryCode,countryDraft,onCountryChange,onSaveCountry,saving,favorites,favoritesLoading,predictions,standing,notifications,pendingFavoriteIds,onToggleNotifications,onRemoveFavorite,onOpenMatch,onSignOut}:{name:string;email:string;countryCode:string|null;countryDraft:string;onCountryChange:(code:string)=>void;onSaveCountry:()=>void;saving:boolean;favorites:FavoriteTeam[];favoritesLoading:boolean;predictions:Prediction[];standing:Standing;notifications:boolean;pendingFavoriteIds:string[];onToggleNotifications:()=>void;onRemoveFavorite:(teamId:string,name:string)=>void;onOpenMatch:(match:RealMatch)=>void;onSignOut:()=>void}){
 const {feed,loading,refresh}=useRealMatchFeed();
 const followed=new Set(favorites.map(team=>team.teamId));
 const relevant=(feed?.matches??[]).filter(match=>match.teams.some((team,index)=>followed.has(match.teamIds?.[index]??stableTeamId(team))));
 const live=relevant.filter(match=>match.state==='live'||match.state==='break');
 const upcoming=relevant.filter(match=>match.state==='upcoming');
 const results=relevant.filter(match=>match.state==='completed').sort((a,b)=>(b.startsAt??'').localeCompare(a.startsAt??'')).slice(0,5);
 const points=standing?.points??predictions.reduce((sum,prediction)=>sum+(prediction.points??0),0);
 const recentPredictions=[...predictions].sort((a,b)=>b.innings-a.innings||b.over-a.over).slice(0,5);
 function matchList(title:string,icon:ReactNode,matches:RealMatch[]){
  return <section className="card dashboard-section"><div className="card-title"><div className="title-icon"><span>{icon}</span></div><h2>{title}</h2><span className="subtle">{matches.length}</span></div>{matches.length?<div className="dashboard-match-list">{matches.map(match=><button type="button" className="dashboard-match" key={match.id} onClick={()=>onOpenMatch(match)}><span className={'match-state '+match.state}>{match.state==='break'?'PLAY PAUSED':match.state.toUpperCase()}</span><strong>{match.name}</strong><small>{displayMatchStatus(match)}</small></button>)}</div>:<p className="dashboard-empty">{favoritesLoading?'Loading saved favorite teams…':favorites.length?'No followed-team matches in this category right now.':'Follow a team from Live scores to personalize this dashboard.'}</p>}</section>
 }
 return <div className="user-dashboard">
  <div className="dashboard-heading"><div><p className="real-kicker">YOUR KRIKBUZZ DASHBOARD</p><h1>Welcome, {name}</h1><p>Personalized matches, predictions and account settings.</p></div><button type="button" className="outline-button" onClick={onSignOut}><LogOut size={16}/> Sign out</button></div>
  {feed&&(feed.state==='stale'||feed.state==='error')&&<div className="native-status" role="status">{feed.state==='stale'?<WifiOff size={17}/>:<WifiOff size={17}/>}<span>{feed.message}</span><button type="button" className="outline-button" disabled={loading} onClick={()=>void refresh()}><RefreshCw size={15}/> Retry</button></div>}
  <div className="dashboard-stat-grid"><div className="card dashboard-stat"><Trophy/><span>Prediction points</span><strong>{points}</strong></div><div className="card dashboard-stat"><Star/><span>Favorite teams</span><strong>{favoritesLoading?'…':favorites.length}</strong></div><div className="card dashboard-stat"><Radio/><span>Leaderboard position</span><strong>{standing?`#${standing.position}`:'Unranked'}</strong></div></div>
  {(favorites.length>0||favoritesLoading)&&<section className="card dashboard-section"><div className="card-title"><div className="title-icon"><Star size={18}/></div><h2>Favorite teams</h2></div>{favorites.length?<div className="dashboard-favorites">{favorites.map(favorite=><button type="button" className="dashboard-favorite" key={favorite.teamId} disabled={pendingFavoriteIds.includes(favorite.teamId)} onClick={()=>onRemoveFavorite(favorite.teamId,favorite.name)} aria-label={`Remove ${favorite.name} from favorites`}>★ {favorite.name}<span>{pendingFavoriteIds.includes(favorite.teamId)?'Saving…':'Remove'}</span></button>)}</div>:<p className="dashboard-empty" role="status">Loading saved favorite teams…</p>}</section>}
  <div className="dashboard-match-columns">{matchList('Live matches involving favorites',<Radio size={17}/>,live)}{matchList('Upcoming matches involving favorites',<CalendarDays size={17}/>,upcoming)}</div>
  {matchList('Recent favorite-team results',<Clock size={17}/>,results)}
  <section className="card dashboard-section"><div className="card-title"><div className="title-icon"><Trophy size={18}/></div><h2>Prediction history</h2><span className="subtle">{standing?`${standing.correct} exact · ${standing.total} total`:''}</span></div>{recentPredictions.length?<div className="dashboard-predictions">{recentPredictions.map(item=><div className="rank-row" key={item.innings+'-'+item.over}><span>Innings {item.innings} · Over {item.over}</span><b>{item.bucket} runs</b><strong>{item.points===null?'Pending':item.points+' pts'}</strong></div>)}</div>:<p className="dashboard-empty">Your demo-match predictions and points will appear here after you make a prediction.</p>}</section>
  <div className="dashboard-match-columns"><section className="card dashboard-section"><div className="card-title"><div className="title-icon"><Globe2 size={18}/></div><h2>Country &amp; region</h2></div><p className="dashboard-empty">Registered country: <strong>{countryCode?regionName(countryCode):'Not set'}</strong></p><CountryPicker value={countryDraft} onChange={onCountryChange} id="dashboard-country" label="Default viewing region"/><button type="button" className="primary" onClick={onSaveCountry} disabled={saving}>{saving?'Saving…':'Save region'}</button></section>
   <section className="card dashboard-section"><div className="card-title"><div className="title-icon"><Radio size={18}/></div><h2>Notifications</h2></div><p className="dashboard-empty">Browser alerts are opt-in. The current service supports simulated demo-match wickets and results; real-fixture alerts are not configured.</p><button type="button" className="outline-button" onClick={onToggleNotifications}>{notifications?'Turn off demo alerts':'Enable demo alerts'}</button></section></div>
  <section className="card dashboard-section dashboard-account"><div><h2>Account</h2><p>{email}</p></div><span>Changes to favorites sync to this signed-in account.</span></section>
 </div>
}
