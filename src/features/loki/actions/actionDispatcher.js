const protectedTypes = new Set(['SET_ORIGIN','SET_DESTINATION','START_NAVIGATION','OPEN_STAFF_PROFILE','OPEN_STAFF_DIRECTORY']);
const emptyTypes = new Set(['START_NAVIGATION','OPEN_STAFF_DIRECTORY','RETURN_TO_MAP']);
const locationTypes = new Set(['SHOW_LOCATION','SET_ORIGIN','SET_DESTINATION']);
const fail = message => ({ok:false,message});
export async function dispatchAction(response,{authenticated=false,handlers={},current=()=>true,confirmed=false,inputMode="text"}={}) {
  if (!current() || response?.provider !== 'loki' || response.status !== 'interpreted') return fail('No executable command.');
  const action=response.action, type=action?.type, p=action?.payload;
  if (!p || typeof p!=='object' || Array.isArray(p)) return fail('Invalid action.');
  const keys=Object.keys(p);
  const valid=emptyTypes.has(type)?keys.length===0:locationTypes.has(type)?keys.length===1&&typeof p.location_id==='string'&&p.location_id.length>0&&p.location_id.length<=200:type==='SHOW_FLOOR'?keys.length===1&&Number.isInteger(p.floor)&&p.floor>=1&&p.floor<=6:type==='OPEN_STAFF_PROFILE'?keys.length===1&&p.staff&&typeof p.staff==='object'&&!Array.isArray(p.staff)&&typeof p.staff.name==='string'&&p.staff.name.trim().length>0&&['string','number'].includes(typeof p.staff.id)&&(p.staff.room_code==null||typeof p.staff.room_code==='string'):false;
  if (!valid || !Object.hasOwn(handlers,type)) return fail('Unsupported or invalid action.');
  if (protectedTypes.has(type)&&!authenticated) return fail('Please sign in first.');
  if (type==='START_NAVIGATION'&&!confirmed&&!(inputMode==='voice'&&response.requires_confirmation===false)) return fail('Confirm starting navigation first.');
  if (!current()) return fail('Command expired.');
  try { return await handlers[type](p,current); } catch { return fail('Action could not be completed.'); }
}
