// Only the Atlassian HTTP APIs and SQL boundary are simulated. Never bundled into the Forge app.
import { SITE_PAGE_KEY } from '../src/domain/forge-keys';
import { createServer } from '../ui/node_modules/vite/dist/node/index.js';
import { dispatch } from '../src/resolvers/index.ts';
import { setStore, MemoryStore } from '../src/store/index.ts';
import { setAtlassian } from '../src/adapters/atlassian/client.ts';
import { fakeAtlassian } from './judge/fake-atlassian.ts';
import { ensureMainLab } from '../src/services/lab/labs.ts';

const store = new MemoryStore();
const mock = fakeAtlassian();
setAtlassian(mock.client);
setStore(store);
const main = await ensureMainLab(store);
await store.updateLabSettings('main',{...main.settings, jiraProjectId:'10300', jiraProjectKey:'LABQ', issueTypeId:'10001', serviceDeskId:'50', requestTypeId:'401', confluenceSpaceId:'7000', confluenceSpaceKey:'LABQ'},main.rowVersion);
const port = Number(process.env.ASFOUND_PORT || 5397);
const server = await createServer({
  root:'ui',server:{host:'127.0.0.1',port,strictPort:true},
  plugins:[{ name:'asfound-local',configureServer(s){
    s.middlewares.use('/__asfound',async(req,res)=>{
      if(req.method!=='POST' || req.headers['content-type']!=='application/json'|| req.headers.origin!==`http://127.0.0.1:${port}`){ res.writeHead(403).end(); return; }
      try {
        let raw='';
        req.setEncoding('utf8');
        for await(const data of req){ raw+=data; if(raw.length>5_000_000)throw new Error('Input too large'); }
        const {key,payload}=JSON.parse(raw);
        if(key==='lab.setup')throw new Error('Site setup requires Jira. Local integrations use the test project.');
        const result = await dispatch(key,payload,{moduleKey:SITE_PAGE_KEY,environmentType:'DEVELOPMENT'},'judge-account');
        res.setHeader('Content-Type','application/json');
        res.end(JSON.stringify(result));
      }catch(error){res.end(JSON.stringify({ok:false,error:{code:'local',message:String(error)}}));}
    });
  }}],
});
await server.listen();
server.printUrls();
