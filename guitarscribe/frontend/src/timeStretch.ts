/**
 * Slower (or faster) playback at the original pitch: waveform-similarity overlap-add.
 * Short pieces of the recording are laid down at a new spacing; each piece may slide a few milliseconds
 * so its waves line up with the piece before it. Piece k is centred on output time k·hop and on song time
 * from + k·hop·rate, so beats stay on the song clock. Output is made on demand, a chunk at a time.
 */
const HOP_SECONDS=.035,SLIDE_SECONDS=.014,COARSE=8;

export function createStretcher(channels:Float32Array[],sampleRate:number,rate:number,from:number,to:number){
  const hop=Math.round(HOP_SECONDS*sampleRate),slide=Math.round(SLIDE_SECONDS*sampleRate),begin=from*sampleRate;
  const length=Math.max(0,Math.round((to-from)*sampleRate/rate)),size=channels[0]?.length??0;
  // Rising half of a Hann window; the falling half is its complement, so two halves always add up to one.
  const rise=Float32Array.from({length:hop},(_,i)=>.5-.5*Math.cos(Math.PI*(i+.5)/hop));
  // Both channels take part in the match without opposite-phase stereo cancelling out.
  const read=(into:Float32Array,start:number)=>{
    for(let i=0;i<into.length;i++){const p=start+i;into[i]=p<0||p>=size?0:channels[0][p]+(channels[1]?.[p]??0)*.5;}
    return into;
  };
  const wanted=new Float32Array(hop),around=new Float32Array(hop+2*slide);
  const likeness=(shift:number,step:number)=>{
    let cross=0,energy=0;
    for(let i=0;i<hop;i+=step){const v=around[shift+i];cross+=wanted[i]*v;energy+=v*v;}
    return energy>1e-9?cross/Math.sqrt(energy):0;
  };
  const settle=(previous:number,target:number)=>{
    // The piece before would naturally go on like this; find the closest-sounding start near the target.
    read(wanted,previous);read(around,target-hop-slide);
    let best=slide,score=likeness(slide,COARSE)+1e-9;
    for(let s=0;s<=2*slide;s+=COARSE){const v=likeness(s,COARSE);if(v>score){score=v;best=s;}}
    const low=Math.max(0,best-COARSE+1),high=Math.min(2*slide,best+COARSE-1);score=likeness(best,2)+1e-9;
    for(let s=low;s<=high;s++){const v=likeness(s,2);if(v>score){score=v;best=s;}}
    return target+best-slide;
  };
  let index=0,centre=Math.round(begin),made=0,ready:Float32Array[]=[],used=0;
  const advance=()=>{
    index++;
    const next=settle(centre,Math.round(begin+index*hop*rate));
    ready=channels.map(source=>{const out=new Float32Array(hop);
      for(let i=0;i<hop;i++){const a=centre+i,b=next-hop+i;
        out[i]=(a>=0&&a<size?source[a]:0)*(1-rise[i])+(b>=0&&b<size?source[b]:0)*rise[i];}
      return out;});
    centre=next;used=0;
  };
  /** The next frames of output for every channel (fewer at the end), or null when the range is finished. */
  return (frames:number):Float32Array[]|null=>{
    const count=Math.min(frames,length-made);if(count<=0||!channels.length)return null;
    const out=channels.map(()=>new Float32Array(count));
    for(let at=0;at<count;){
      if(!ready.length||used===hop)advance();
      const take=Math.min(count-at,hop-used);
      out.forEach((target,c)=>target.set(ready[c].subarray(used,used+take),at));
      at+=take;used+=take;
    }
    made+=count;return out;
  };
}
