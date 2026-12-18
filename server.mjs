import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {resolve} from 'node:path';
import {createDesk, repository} from './lib/desk.mjs';
import {livePlatform, check, DeskError} from './lib/platform.mjs';
import {listEgoProfiles as readEgoProfiles, makeEgoLauncher} from './lib/ego.mjs';
import {recognize} from './ocr/index.mjs';
import {cover} from './lib/covers.mjs';

const root=fileURLToPath(new URL('./',import.meta.url));
const routes=['/api/scan','/api/store','/api/stores','/api/quickOpen','/api/review','/api/submit','/api/pairReview','/api/pairSubmit','/api/orderReview','/api/orderSubmit','/api/bindings','/api/reminders','/api/release',
  '/api/refundMark','/api/refundOpen','/api/refundHistory','/api/egoLogin'];
const files={
  'index.html':'text/html','app.js':'text/javascript','ui.js':'text/javascript','batch.js':'text/javascript',
  'order-check.js':'text/javascript','order-view.js':'text/javascript','order-rules.js':'text/javascript','order.css':'text/css',
  'refunds.js':'text/javascript','refund-model.js':'text/javascript','refunds.css':'text/css',
  'refund-history.js':'text/javascript','refund-import.js':'text/javascript',
  'amounts.js':'text/javascript','purchase.js':'text/javascript','style.css':'text/css','batch.css':'text/css',
  'icon.svg':'image/svg+xml','chrome.png':'image/png','ego.png':'image/png','safari.png':'image/png',
};
async function body(req) {
  check(req.headers['content-type']?.split(';')[0]==='application/json','需要 JSON 格式。',415);
  const chunks=[]; let length=0;
  for await(const chunk of req) {
    length+=chunk.length;
    check(length<=23*1024*1024,'本次截图合计最多 16 MB。',413);
    chunks.push(chunk);
  }
  try {
    const input=JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (!input || typeof input!=='object' || Array.isArray(input)) throw new Error();
    return input;
  } catch { throw new DeskError('本次资料格式不正确，请重新核对。',400); }
}
export function makeServer({desk,art=cover,localTest=false,listEgoProfiles=readEgoProfiles}) {
  let knownIDs=new Set();
  return createServer(async(req,res)=>{
    const local=`127.0.0.1:${req.socket.localPort}`;
    res.setHeader('Cache-Control','no-store');
    res.setHeader('X-Content-Type-Options','nosniff');
    res.setHeader('Referrer-Policy','no-referrer');
    res.setHeader('Cross-Origin-Resource-Policy','same-origin');
    res.setHeader('Content-Security-Policy',"default-src 'none'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'");
    function send(status,data,mime='application/json; charset=utf-8') {
      res.writeHead(status,{'Content-Type':mime});
      res.end(Buffer.isBuffer(data)?data:JSON.stringify(data));
    }
    try {
      check(req.headers.host===local,'请从本机地址打开游戏采购台。',403);
      const {pathname:path,searchParams}=new URL(req.url,`http://${local}`);
      if (req.method==='GET') {
        if(path==='/health') return send(200,{service:localTest?'steam-desk-test':'steam-desk'});
        if(path==='/api/egoProfiles') return send(200,{profiles:await listEgoProfiles()});
        if(path==='/api/platformOwners') return send(200,await desk.platformOwners());
        if(path==='/api/platformAccounts') return send(200,await desk.platformAccounts(searchParams.get('owner')));
        if (path==='/api/state') {
          const data=await desk.state(searchParams.has('refresh'));
          knownIDs=new Set(data.accounts.flatMap(a=>a.games.map(g=>g.appid)));
          return send(200,{...data,localTest});
        }
        const id=/^\/cover\/(\d+)$/.exec(path)?.[1];
        if(id && knownIDs.has(id)) {
          const image=await art(id);
          if (image) { res.setHeader('Cache-Control','private, max-age=21600'); return send(200,image,'image/jpeg'); }
          res.setHeader('Cache-Control','private, max-age=60');
          return send(200,await readFile(resolve(root,'public/icon.svg')),'image/svg+xml');
        }
        const file=path==='/'?'index.html':path.slice(1);
        if (Object.hasOwn(files,file)) return send(200,await readFile(resolve(root,'public',file)),files[file]);
      }
      if (req.method==='POST' && routes.includes(path)) {
        check(req.headers.origin===`http://${local}` && req.headers['x-steam-desk']==='local','请在游戏采购台内完成操作。',403);
        const started=Date.now();
        const input=await body(req);
        // 1.2.0 的页面会在本机判断在途金额，第二次请求发不出来。保留旧页两张图，重新核对后兼容续办。
        if(path==='/api/orderReview')return send(200,await desk.orderReview(input,{legacyPage:input.clientSteps===undefined}));
        if(path==='/api/orderSubmit')return send(200,await desk.orderSubmit(input,()=>!res.destroyed && Date.now()-started<68000));
        const output=await desk[path.slice(5)](input);
        return send(200,output);
      }
      send(404,{message:'无此页面'});
    } catch(error) {
      if(error instanceof DeskError) send(error.status,{message:error.message,code:error.code});
      else send(500,{message:'暂时无法完成操作，请同步平台记录后再试。',code:'local'});
    }
  });
}
if (process.argv[1] && resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
  const storage=repository(resolve(root,'.local'));
  const desk=createDesk({platform:livePlatform(),storage,recognize,launch:makeEgoLauncher(storage)});
  const server=makeServer({desk});
  server.listen(17658,'127.0.0.1',()=>console.log('游戏采购台已启动 http://127.0.0.1:17658/'));
  for(const signal of ['SIGTERM','SIGINT']) process.once(signal,()=>server.close());
}
