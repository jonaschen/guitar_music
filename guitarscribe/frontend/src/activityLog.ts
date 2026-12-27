// Practice-activity log: what the owner did and how it ended, so the app can be
// improved from real use. Each event is one GET whose query string the cloud
// gateway's request log keeps (readable while the VM is stopped). Never lyrics
// text or audio; the only free text is what the player types into a report.
// Failures never disturb practice.
export type ActivityEvent = {t:string} & Record<string,string|number|boolean|null|undefined>;

const tab=Math.random().toString(36).slice(2,6);
let job:string|null=null;

export function setActivityJob(id:string|null|undefined){job=id?id.slice(0,8):null;}

export function logActivity(event:ActivityEvent){void sendActivity(event);}

/** True once the event is recorded; a report tells the player when it is not. */
export async function sendActivity(event:ActivityEvent):Promise<boolean>{
  try {
    const clean:Record<string,unknown>={...event,sid:tab,...(job?{j:job}:{})};
    for(const [key,value] of Object.entries(clean)){
      if(value===undefined||value===null||value==='')delete clean[key];
      else if(typeof value==='string'&&value.length>300)clean[key]=value.slice(0,300)+'…';
    }
    const url=new URL('/backend/api/v1/activity',window.location.origin);
    url.searchParams.set('ev',JSON.stringify(clean));
    return (await fetch(url,{method:'GET',keepalive:true,cache:'no-store',credentials:'same-origin'})).ok;
  } catch { return false; /* logging must never break practice */ }
}
