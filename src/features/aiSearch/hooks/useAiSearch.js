import { useLayoutEffect, useMemo, useRef, useSyncExternalStore } from 'react';
import { aiSearch, isCanceled } from '../services/aiSearchService';
import { search as searchLocations } from '../../navigation/services/locationService';
import { useAuth } from '../../login/context/AuthContext';
import { authScope, createSearchController } from '../state/searchController';

const keywordSearch = async query => (await searchLocations(query,{limit:5})).map(loc=>({
  id:String(loc.id),category:'location',reason:'Matches your keywords',confidence:null,item:loc,
}));

export default function useAiSearch() {
  const auth=useAuth();
  const scope=authScope(auth);
  const credential=useRef({scope,token:auth.session?.access_token});
  useLayoutEffect(()=>{credential.current={scope,token:auth.session?.access_token};},[scope,auth.session?.access_token]);
  // A scope change renders a fresh store immediately, before effects run.
  const store=useMemo(()=>createSearchController({scope,request:(query,options)=>{
    const current=credential.current;
    if(current.scope!==scope || (scope.startsWith('user:')&&!current.token)) {
      return Promise.reject(new Error('Search access changed. Please try again.'));
    }
    return aiSearch(query,{...options,accessToken:scope.startsWith('user:')?current.token:null});
  },keywordSearch,isCanceled,
    online:()=>typeof navigator==='undefined'||navigator.onLine}),[scope]);
  useLayoutEffect(()=>()=>store.reset(),[store]);
  const state=useSyncExternalStore(store.subscribe,store.getSnapshot,store.getSnapshot);
  return {...state,submit:store.submit,select:store.select,retry:store.retry,close:store.close,
    reset:store.reset,showNotice:store.showNotice,selectionGuard:store.selectionGuard,scope};
}
