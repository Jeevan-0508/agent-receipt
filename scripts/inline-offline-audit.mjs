import {readFile,writeFile,rm} from 'node:fs/promises';
import {resolve,relative,isAbsolute} from 'node:path';
import {fileURLToPath} from 'node:url';
const temp=fileURLToPath(new URL('../apps/web/dist-audit-temp/',import.meta.url));
const dest=fileURLToPath(new URL('../apps/web/dist/audit.html',import.meta.url));
let html=await readFile(resolve(temp,'audit.html'),'utf8');
function pathFor(ref){
 if(!ref.startsWith('./assets/'))throw new Error('unexpected audit asset');
 const path=resolve(temp,ref),rel=relative(temp,path);
 if(rel.startsWith('..')||isAbsolute(rel))throw new Error('audit asset escape');return path;
}
const script=html.match(/<script type="module" crossorigin src="([^"]+)"><\/script>/);
const css=html.match(/<link rel="stylesheet" crossorigin href="([^"]+)">/);
if(!script||!css)throw new Error('offline audit build assets unavailable');
const js=(await readFile(pathFor(script[1]),'utf8')).replace(/<\/script/gi,'<\\/script');
const style=(await readFile(pathFor(css[1]),'utf8')).replace(/<\/style/gi,'<\\/style');
html=html.replace(script[0],()=>'<script type="module">'+js+'</script>').replace(css[0],()=>'<style>'+style+'</style>');
html=html.replace('<head>','<head>\n<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; script-src \'unsafe-inline\'; style-src \'unsafe-inline\'; connect-src \'none\'; img-src data:; font-src \'none\'; object-src \'none\'; base-uri \'none\'; form-action \'none\'">');
await writeFile(dest,html);await rm(temp,{recursive:true,force:true});console.log('Standalone offline audit HTML generated.');
