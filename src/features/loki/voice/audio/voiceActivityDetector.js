// Energy-based activity detection, not a speech classifier. Times are milliseconds.
export function createActivityDetector({threshold=.018, minActiveMs=180, silenceMs=1200}={}) {
 let start=null,last=null,detected=false;
 return {sample(rms,now){
  if(rms>=threshold){if(start===null)start=now;last=now;if(now-start>=minActiveMs)detected=true;}
  else if(!detected)start=null;
  return {detected,ended:detected&&last!==null&&now-last>=silenceMs};
 }};
}
export function rmsOf(samples){let sum=0;for(const x of samples){const v=(x-128)/128;sum+=v*v;}return samples.length?Math.sqrt(sum/samples.length):0;}
