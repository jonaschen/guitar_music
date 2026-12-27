import type {KeyboardEvent} from 'react';

/** iPhones turn Shift on by themselves at the start of a sentence, and the next key then says shiftKey. Only a Shift key that was pressed counts. */
let held=false;
if(typeof window!=='undefined'){
  window.addEventListener('keydown',e=>{if(e.key==='Shift')held=true;},true);
  window.addEventListener('keyup',e=>{if(e.key==='Shift')held=false;},true);
  window.addEventListener('blur',()=>{held=false;});
}
export const shiftHeld=(e:KeyboardEvent)=>e.shiftKey&&held;
