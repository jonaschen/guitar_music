import {createServer} from 'node:http';
import {readFileSync} from 'node:fs';
import {extname} from 'node:path';
import {answer,wav} from '../e2e/madeUpSong.ts';

// The built app and one made-up song, for a phone that cannot be told what to answer the way a Playwright page can.
const types:Record<string,string>={'.html':'text/html; charset=utf-8','.js':'text/javascript','.css':'text/css','.svg':'image/svg+xml','.json':'application/json','.woff2':'font/woff2','.woff':'font/woff'};
export function serve(port:number){
  const sound=wav(),saved:any[]=[];
  const server=createServer((req,res)=>{
    const url=new URL(req.url!,'http://x'),chunks:Buffer[]=[];req.on('data',c=>chunks.push(c));req.on('end',()=>{
      if(url.pathname.startsWith('/backend/')){
        const got=answer(url.pathname);if(!got)return void res.writeHead(url.pathname.endsWith('/activity')?204:404,{'content-type':'application/json'}).end(url.pathname.endsWith('/activity')?undefined:'{"detail":"not found"}');
        if('json' in got){if(req.method==='POST'&&url.pathname.endsWith('/revisions'))saved.push(JSON.parse(Buffer.concat(chunks).toString()));return void res.writeHead(200,{'content-type':'application/json'}).end(JSON.stringify(got.json));}
        // Safari only plays a recording that it can ask for in parts.
        const part=/^bytes=(\d+)-(\d*)$/.exec(req.headers.range??''),from=part?Number(part[1]):0,to=part?.[2]?Math.min(Number(part[2]),sound.length-1):sound.length-1;
        return void res.writeHead(part?206:200,{'content-type':'audio/wav','accept-ranges':'bytes','content-length':to-from+1,...part?{'content-range':`bytes ${from}-${to}/${sound.length}`}:{}}).end(sound.subarray(from,to+1));
      }
      const path=url.pathname==='/'||url.pathname.includes('..')?'/index.html':url.pathname;
      try{const body=readFileSync(new URL('../dist'+path,import.meta.url));res.writeHead(200,{'content-type':types[extname(path)]??'application/octet-stream'}).end(body);}catch{res.writeHead(404).end();}
    });
  });
  return new Promise<{saved:any[];close:()=>void}>(done=>server.listen(port,'127.0.0.1',()=>done({saved,close:()=>{server.closeAllConnections();server.close();}})));
}
