// Keep response text as plain text; never render provider messages as HTML.
export const NOTICE_DURATION_MS = 6500;
export function voiceNoticeText(text, matches = []) {
 return [String(text || 'No response available.'), ...matches.map(x => `${x.name} — ${x.id}`)].join('\n');
}
export function createNoticeController(publish, clock = globalThis) {
 let timer, generation = 0;
 const clear = () => { generation++; clock.clearTimeout(timer); publish(''); };
 const show = text => { clear(); const id = generation; publish(String(text)); timer = clock.setTimeout(() => { if (id === generation) clear(); }, NOTICE_DURATION_MS); };
 const dispose = () => { generation++; clock.clearTimeout(timer); };
 return {show, clear, dispose};
}
