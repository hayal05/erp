import {createContext,useContext,useEffect,useRef,useState,useCallback} from 'react';
import {get} from './client.js';

const RequestUnreadContext=createContext({counts:null,refreshUnread:async()=>{}});
export function RequestUnreadProvider({pathname,visit,children}){
  const [counts,setCounts]=useState(null),latest=useRef(0),mounted=useRef(false);
  const refreshUnread=useCallback(async signal=>{
    const ticket=++latest.current;
    try{
      const result=await get('/requests/unread-count',undefined,{signal});
      if(mounted.current&&ticket===latest.current)setCounts(result);
    }catch(e){if(mounted.current&&ticket===latest.current&&e.name!=='AbortError')setCounts(null);}
  },[]);
  useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;latest.current++;};},[]);
  useEffect(()=>{
    const ctrl=new AbortController();
    refreshUnread(ctrl.signal);
    const refreshVisible=()=>{if(document.visibilityState!=='hidden')refreshUnread(ctrl.signal);};
    window.addEventListener('focus',refreshVisible);document.addEventListener('visibilitychange',refreshVisible);
    // Low-frequency, jittered visible-tab refresh, not a permanent push connection.
    const timer=setInterval(refreshVisible,120000+Math.floor(Math.random()*30000));
    return()=>{ctrl.abort();clearInterval(timer);window.removeEventListener('focus',refreshVisible);document.removeEventListener('visibilitychange',refreshVisible);};
  },[pathname,visit,refreshUnread]);
  return <RequestUnreadContext.Provider value={{counts,refreshUnread}}>{children}</RequestUnreadContext.Provider>;
}
export const useRequestUnread=()=>useContext(RequestUnreadContext);
export const unreadLabel=count=>count>99?'99+':String(count);
export function RequestNavBadge(){
  const {counts}=useRequestUnread();
  return counts?.total>0?<span className="request-nav-badge" aria-label={counts.total+' unread requests'}>{unreadLabel(counts.total)}</span>:null;
}
