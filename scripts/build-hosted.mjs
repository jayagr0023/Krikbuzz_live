import {spawnSync} from 'node:child_process';
import {rmSync,mkdirSync,readdirSync,readFileSync,copyFileSync} from 'node:fs';
import {resolve,relative,extname} from 'node:path';
import {build} from 'esbuild';
const client=resolve('.site-client');
rmSync(client,{recursive:true,force:true});
const result=spawnSync(process.execPath,['node_modules/vite/bin/vite.js','build','--outDir',client],{stdio:'inherit',env:{...process.env,VITE_PREVIEW:'true'}});
if(result.status!==0)process.exit(result.status||1);
const types={'.html':'text/html; charset=utf-8','.js':'application/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.svg':'image/svg+xml','.webmanifest':'application/manifest+json','.json':'application/json'};
const assets={};
function walk(dir){for(const entry of readdirSync(dir,{withFileTypes:true})){const p=resolve(dir,entry.name);if(entry.isDirectory())walk(p);else{const path='/'+relative(client,p).replaceAll('\\','/');if(!types[extname(path)])throw Error('Unsupported hosted asset '+path);assets[path]={body:readFileSync(p,'utf8'),type:types[extname(path)]}}}}
walk(client);
rmSync('dist/server',{recursive:true,force:true});rmSync('dist/.openai',{recursive:true,force:true});mkdirSync('dist/server',{recursive:true});mkdirSync('dist/.openai',{recursive:true});
await build({entryPoints:['site/worker.ts'],bundle:true,platform:'browser',format:'esm',target:'es2022',outfile:'dist/server/index.js',minify:true,plugins:[{name:'site-assets',setup(b){b.onResolve({filter:/^site-assets$/},()=>({path:'site-assets',namespace:'site-virtual'}));b.onLoad({filter:/.*/,namespace:'site-virtual'},()=>({contents:'export const assets = '+JSON.stringify(assets),loader:'js'}))}}]});
copyFileSync('.openai/hosting.json','dist/.openai/hosting.json');rmSync(client,{recursive:true,force:true});
console.log('Hosted Worker built with '+Object.keys(assets).length+' UI assets');
