import {useId,useMemo,useState} from 'react';
import {countryOptions,normalizeRegion} from '../shared/regions';

const flag=(code:string)=>String.fromCodePoint(...[...code].map(char=>127397+char.charCodeAt(0)));

export default function CountryPicker({value,onChange,label='Country / Viewing Region',required=false,id:providedId}:{value:string|null|undefined;onChange:(countryCode:string)=>void;label?:string;required?:boolean;id?:string}){
 const generatedId=useId(),id=providedId??'country-'+generatedId.replace(/:/g,''),listId='country-options-'+id.replace(/:/g,'');
 const [query,setQuery]=useState(''),[open,setOpen]=useState(false),[activeIndex,setActiveIndex]=useState(0);
 const selected=normalizeRegion(value);
 const filtered=useMemo(()=>countryOptions.filter(country=>country.name.toLowerCase().includes(query.trim().toLowerCase())||country.code.toLowerCase().includes(query.trim().toLowerCase())),[query]);
 const display=selected?countryOptions.find(country=>country.code===selected):undefined;
 const choose=(code:string)=>{onChange(code);setQuery('');setOpen(false);setActiveIndex(0)};
 return <div className="country-select-wrap">
  <label className="country-select-label" htmlFor={id}>{label}
   <input id={id} type="text" role="combobox" aria-label={label} aria-autocomplete="list" aria-expanded={open} aria-controls={listId} autoComplete="country-name" required={required} value={open?query:display?`${flag(display.code)} ${display.name}`:''} placeholder="Search countries…" onFocus={()=>{setQuery('');setOpen(true)}} onChange={event=>{setQuery(event.target.value);setOpen(true);setActiveIndex(0)}} onKeyDown={event=>{
    if(event.key==='ArrowDown'){event.preventDefault();setOpen(true);setActiveIndex(index=>Math.min(index+1,filtered.length-1))}
    else if(event.key==='ArrowUp'){event.preventDefault();setActiveIndex(index=>Math.max(0,index-1))}
    else if(event.key==='Enter'&&open&&filtered[activeIndex]){event.preventDefault();choose(filtered[activeIndex].code)}
    else if(event.key==='Escape'){setOpen(false);setQuery('')}
   }} onBlur={()=>setTimeout(()=>setOpen(false),120)}/>
  </label>
  {open&&<ul className="country-select-options" id={listId} role="listbox" aria-label={label}>
   {filtered.length?filtered.slice(0,30).map((country,index)=><li key={country.code} role="presentation"><button type="button" role="option" aria-selected={country.code===selected} className={index===activeIndex?'active':''} onMouseDown={event=>event.preventDefault()} onClick={()=>choose(country.code)}><span aria-hidden="true">{flag(country.code)}</span>{country.name}<small>{country.code}</small></button></li>):<li className="country-no-results" role="option" aria-selected="false">No countries match your search</li>}
  </ul>}
 </div>
}
