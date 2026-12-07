import {mkdir,copyFile,cp,rm} from 'node:fs/promises';
await rm('dist',{recursive:true,force:true}); await mkdir('dist');
for(const f of ['index.html','style.css','app.js','audio.js','rtc.js','pcm.js'])await copyFile(f,`dist/${f}`);
await cp('vendor','dist/vendor',{recursive:true});

await copyFile('_headers','dist/_headers');
