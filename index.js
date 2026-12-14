import 'dotenv/config';
import makeWASocket,{useMultiFileAuthState,DisconnectReason,downloadMediaMessage} from '@whiskeysockets/baileys';
import pino from 'pino';
import qr from 'qrcode-terminal';
import fs from 'node:fs';
import os from 'node:os';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {mkdtemp,rm} from 'node:fs/promises';
import path from 'node:path';
const exec=promisify(execFile), log=pino({level:'silent'});
fs.mkdirSync('media',{recursive:true});
const cfg={prefix:'.',mode:'private',...JSON.parse(fs.existsSync('settings.json')?fs.readFileSync('settings.json','utf8'):'{}')};
const save=()=>fs.writeFileSync('settings.json',JSON.stringify(cfg));
const brand='𝗦𝗮𝗻𝗷𝗼𝘆 𝗧𝗲𝗰𝗵𝗫 ⚡';
const menu='⚡ RAM MINI BOT\n.menu .alive .ping .uptime .runtime .system .help\n.play .song .video .ytmp3 .ytmp4 .ig .fb .tiktok .twitter\n.ytsearch .google .github .qr .shorturl\n.kick .promote .demote .group .tagall\n.block .unblock .public .private .restart .setmenu .setalive .setprefix .setname\n'+brand;
const mb=n=>(n/1048576).toFixed(1)+' MB';
function status(){const read=p=>{try{return fs.readFileSync(p,'utf8').trim()}catch{return ''}};const lim=Number(read('/sys/fs/cgroup/memory.max')||read('/sys/fs/cgroup/memory/memory.limit_in_bytes'));const used=Number(read('/sys/fs/cgroup/memory.current')||read('/sys/fs/cgroup/memory/memory.usage_in_bytes'));const d=fs.statfsSync('.');return '🟢 RAM MINI ALIVE\nRAM limit: '+(lim>0&&lim<1e15?mb(lim):'unknown')+'\nContainer RAM used: '+(used>0?mb(used):'unknown')+'\nProcess RAM: '+mb(process.memoryUsage().rss)+'\nFilesystem total: '+mb(d.blocks*d.bsize)+'\nFilesystem free: '+mb(d.bavail*d.bsize)+'\nCPU visible: '+os.availableParallelism()+'\nLoad: '+os.loadavg()[0].toFixed(2)+'\nUptime: '+Math.floor(process.uptime())+'s\nNode: '+process.version+'\n'+new Date().toLocaleString('en-IN',{timeZone:'Asia/Kolkata'})+' IST\n'+brand;}
let busy=false;
async function start(){const {state,saveCreds}=await useMultiFileAuthState('session');const s=makeWASocket({auth:state,logger:log,browser:['RAM Mini','Chrome','1.0']});s.ev.on('creds.update',saveCreds);s.ev.on('connection.update',({connection,lastDisconnect,qr:q})=>{if(q&&!process.env.PAIR_NUMBER)qr.generate(q,{small:true});if(connection==='open')console.log('Connected');if(connection==='close'&&lastDisconnect?.error?.output?.statusCode!==DisconnectReason.loggedOut)setTimeout(()=>start().catch(console.error),5000)});if(!state.creds.registered&&process.env.PAIR_NUMBER)setTimeout(async()=>{try{console.log('Pairing code:',await s.requestPairingCode(process.env.PAIR_NUMBER.replace(/\D/g,'')))}catch(e){console.error(e.message)}},3000);
s.ev.on('messages.upsert',async({messages,type})=>{if(type!=='notify')return;for(const m of messages){const j=m.key.remoteJid;if(!j||j==='status@broadcast'||!m.message)continue;const msg=m.message;const body=msg.conversation||msg.extendedTextMessage?.text||msg.videoMessage?.caption||'';if(!body.startsWith(cfg.prefix))continue;const [cmd,...args]=body.slice(cfg.prefix.length).trim().split(/\s+/);const arg=args.join(' '),sender=m.key.participant||j,owner=m.key.fromMe||sender.split('@')[0]===process.env.OWNER_NUMBER;if(cfg.mode==='private'&&!owner)continue;const reply=text=>s.sendMessage(j,{text},{quoted:m});const video=async(name,caption)=>{const f='media/'+name+'.mp4';return fs.existsSync(f)?s.sendMessage(j,{video:{url:f},caption},{quoted:m}):reply(caption)};try{switch(cmd){
case 'menu':case 'help':await video('menu',menu);break;
case 'alive':await video('alive',status());break;
case 'system':await reply(status());break;
case 'uptime':case 'runtime':await reply(Math.floor(process.uptime())+' seconds');break;
case 'ping':{const t=Date.now();await reply('Pong!');await reply('Send latency: '+(Date.now()-t)+' ms');break;}
case 'public':case 'private':if(owner){cfg.mode=cmd;save();await reply(cmd+' mode');}break;
case 'setprefix':if(owner&&arg.length===1){cfg.prefix=arg;save();await reply('Prefix updated');}break;
case 'setname':if(owner&&arg){cfg.name=arg;save();await s.updateProfileName(arg);await reply('Updated');}break;
case 'restart':if(owner){await reply('Restart requested');process.exit(1)}break;
case 'setmenu':case 'setalive':if(owner){if(!msg.videoMessage){await reply('Send MP4 with command as caption');break;}const b=await downloadMediaMessage(m,'buffer',{}, {logger:log,reuploadRequest:s.updateMediaMessage});if(b.length>20*1024*1024)throw Error('Max 20 MB');fs.writeFileSync('media/'+cmd.slice(3)+'.mp4',b);await reply('Video saved');}break;
case 'google':case 'ytsearch':await reply((cmd==='google'?'https://www.google.com/search?q=':'https://www.youtube.com/results?search_query=')+encodeURIComponent(arg));break;
case 'github':await reply('https://github.com/'+encodeURIComponent(arg));break;
case 'block':case 'unblock':if(owner&&!j.endsWith('@g.us'))await s.updateBlockStatus(j,cmd);break;
case 'kick':case 'promote':case 'demote':case 'group':case 'tagall':if(owner&&j.endsWith('@g.us')){const meta=await s.groupMetadata(j);if(cmd==='tagall'){await s.sendMessage(j,{text:arg||'Group announcement',mentions:meta.participants.map(p=>p.id)});}else if(cmd==='group'){await s.groupSettingUpdate(j,arg==='close'?'announcement':'not_announcement');}else{const ids=msg.extendedTextMessage?.contextInfo?.mentionedJid||[];if(ids.length)await s.groupParticipantsUpdate(j,ids,cmd==='kick'?'remove':cmd);else await reply('Mention a member');}}break;
case 'play':case 'song':case 'video':case 'ytmp3':case 'ytmp4':case 'ig':case 'fb':case 'tiktok':case 'twitter':{if(busy){await reply('Download busy');break;}if(!arg){await reply('Send public media link you have permission to save, or song name');break;}const audio=['play','song','ytmp3'].includes(cmd);let input=arg;if(!/^https:\/\//i.test(input)){if(!audio)throw Error('HTTPS media link required');input='ytsearch1:'+input;}else{const u=new URL(input);if(!['youtube.com','youtu.be','instagram.com','facebook.com','fb.watch','tiktok.com','twitter.com','x.com'].some(h=>u.hostname===h||u.hostname.endsWith('.'+h)))throw Error('Unsupported site');}busy=true;let dir;try{dir=await mkdtemp(path.join(os.tmpdir(),'ram-mini-'));await reply('Downloading permitted media…');await exec('yt-dlp',['--no-playlist','--max-filesize','40M','--match-filter','duration <= 300','-o',path.join(dir,'media.%(ext)s'),...(audio?['-x','--audio-format','mp3']:['-f','b[height<=720][ext=mp4]']), '--',input],{timeout:120000});const f=fs.readdirSync(dir).find(x=>x.endsWith(audio?'.mp3':'.mp4'));if(!f)throw Error('No media downloaded');const file=path.join(dir,f);if(fs.statSync(file).size>40*1024*1024)throw Error('File too large');await s.sendMessage(j,audio?{audio:{url:file},mimetype:'audio/mpeg'}:{video:{url:file},caption:brand},{quoted:m});}finally{busy=false;if(dir)await rm(dir,{recursive:true,force:true});}break;}
default:await reply('Command not available yet. Use '+cfg.prefix+'menu');}}catch(e){await reply('Error: '+String(e.message).slice(0,180));}}});}
start().catch(console.error);
