import {useLayoutEffect,useState,type RefObject} from 'react';

/** One chord in a bar, in pixels: where it starts, the width its beats give it, and the width its name needs (null: no name here). */
export type NameBox={left:number;slot:number;name:number|null};
/** Row from the top, and how far left of the chord's start the name is moved so that it stays inside the bar (0 or less). */
export type NamePlace={row:number;shift:number};
const GAP=4;
/** The last name of a bar may use this much of the space before the barline. */
export const NAME_OVERHANG=6;
/** Kept free at the end of a bar for its add button while editing. */
export const ADD_BUTTON=40;

/** Rows for the names of a bar where they do not all fit side by side, else null. Only names move; a chord keeps its start and its width. */
export function placeNames(boxes:NameBox[],bar:number):NamePlace[]|null{
  if(boxes.every(b=>b.name===null||b.name<=b.slot+.5))return null;
  const rows:{from:number;to:number}[][]=[];
  return boxes.map(b=>{
    if(b.name===null)return {row:0,shift:0};
    const from=Math.max(0,Math.min(b.left,bar-b.name)),to=from+b.name;
    let row=rows.findIndex(taken=>taken.every(t=>from>=t.to+GAP||to+GAP<=t.from));
    if(row<0){row=rows.length;rows.push([]);}
    rows[row].push({from,to});
    return {row,shift:from-b.left};
  });
}

export type NameSizes={bar:number;line:number;small:number;width:(name:string,below?:string|null)=>number};
/** How wide a bar and its chord names are on this screen; null until the sheet has been laid out. */
export function useNameSizes(sheet:RefObject<HTMLElement>):NameSizes|null{
  const [sizes,setSizes]=useState<{bar:number;size:number;font:string}|null>(null);
  useLayoutEffect(()=>{
    const element=sheet.current;if(!element)return;
    const read=()=>{
      const button=element.querySelector('.measure-chords > button[data-chord-id]');if(!button)return;
      // While a phrase is being written its bar is as wide as the page; the others are the measure.
      const bar=Math.min(...[...element.querySelectorAll('.measure-chords')].map(e=>e.clientWidth)),style=getComputedStyle(button),size=parseFloat(style.fontSize),font=style.fontFamily;
      if(bar>0)setSizes(old=>old&&old.bar===bar&&old.size===size&&old.font===font?old:{bar,size,font});
    };
    read();const observer=new ResizeObserver(read);observer.observe(element);return()=>observer.disconnect();
  },[sheet]);
  if(!sizes)return null;
  const {bar,size,font}=sizes;
  // The start line and the space on both sides of the name, as in styles.css.
  return {bar,line:Math.ceil(size*1.25),small:18,width:(name,below)=>Math.max(textWidth(name,`600 ${size}px ${font}`),below?textWidth(below,`400 14px ${font}`):0)+10};
}
const known=new Map<string,number>();let pen:CanvasRenderingContext2D|null=null;
function textWidth(text:string,font:string){
  const key=font+'|'+text;let width=known.get(key);
  if(width===undefined){pen??=document.createElement('canvas').getContext('2d')!;pen.font=font;width=pen.measureText(text).width;known.set(key,width);}
  return width;
}
