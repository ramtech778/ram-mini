import {spawnSync} from 'node:child_process';
import fs from 'node:fs';
console.log('Node:',process.version);
for(const cmd of ['ffmpeg','yt-dlp']){const r=spawnSync(cmd,['-version'],{encoding:'utf8'});console.log(cmd,r.error?'NOT FOUND':'Installed');}
for(const f of ['media/menu.mp4','media/alive.mp4'])console.log(f,fs.existsSync(f)?'OK':'MISSING');
