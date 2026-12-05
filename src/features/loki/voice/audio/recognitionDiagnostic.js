import {recognize} from '../recognition/controller.js';
// No transcript content is retained in the report or sent to the command API.
export function testRecognition(onReport,env=globalThis){
 const origin=env.performance.now();
 const report={mode:'recognition',status:'initializing',supported:!!(env.SpeechRecognition||env.webkitSpeechRecognition),events:[],transcriptLength:0,confidence:null};
 const publish=()=>onReport({...report,events:report.events.map(e=>({...e}))});
 const finish=(status,error)=>{report.status=status;if(error)report.error=error;publish()};
 return recognize({onEvent(name,detail){if(report.events.length<40)report.events.push({ms:Math.round(env.performance.now()-origin),name,...(detail?{detail}:{})});if(name==='recognition_requested')report.status='listening';if(name==='cancelled')report.status='cancelled';publish()},onFinal(text,confidence){report.transcriptLength=text.length;report.confidence=Number.isFinite(confidence)?confidence:null;finish('complete')},onFailure:error=>finish('failed',error),onEnd:()=>finish('failed','ended_without_result')},env);
}
