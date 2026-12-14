const get=async(url,options={})=>{const r=await fetch(url,{...options,signal:AbortSignal.timeout(15000)});if(!r.ok)throw Error('Metadata provider unavailable');return r.json();};
const idOK=x=>/^\d{1,10}$/.test(String(x))&&Number(x)>0;
const provider=(kind,parts)=>{if(process.env.ENABLE_AUTHORIZED_MEDIA!=='true')return '';const base=new URL(process.env.MEDIA_PROVIDER_URL||'https://vidsync.pro');if(base.protocol!=='https:')throw Error('HTTPS provider required');return '\nAuthorized provider (availability unverified): '+new URL('/embed/download/'+kind+'/'+parts.join('/'),base).href;};
export async function movieCommand(cmd,arg,reply,send){
 if(!arg)return reply('Enter a title or ID. TV: .tv title | season | episode; Anime: .anime title | episode');
 const [title,...nums]=arg.split('|').map(x=>x.trim());
 if(!title||nums.some(x=>!idOK(x)))return reply('Invalid title or episode number.');
 const anime=cmd==='anime'||cmd==='animemovie';
 if(cmd==='episode'){const p=arg.trim().split(/\s+/);if(p.length!==3||!p.every(idOK))return reply('Usage: .episode TMDB_ID SEASON EPISODE');return reply('TV episode: https://www.themoviedb.org/tv/'+p[0]+'/season/'+p[1]+'/episode/'+p[2]+provider('tv',p));}
 let item,caption,poster;
 if(anime){
 const query='query($search:String,$id:Int,$format:MediaFormat){Media(search:$search,id:$id,type:ANIME,format:$format){id title{romaji english} seasonYear averageScore episodes description(asHtml:false) coverImage{large} siteUrl}}';
 const data=await get('https://graphql.anilist.co',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({query,variables:{...(idOK(title)?{id:Number(title)}:{search:title}),...(cmd==='animemovie'?{format:'MOVIE'}:{})}})});
 item=data.data?.Media;if(!item)return reply('Anime not found.');
 if(nums.length>(cmd==='anime'?1:0))return reply('Invalid episode selection.');
 if(nums[0]&&item.episodes&&Number(nums[0])>item.episodes)return reply('Episode exceeds known count.');
 caption=[item.title.english||item.title.romaji,'AniList ID: '+item.id,'Year: '+(item.seasonYear||'Unknown'),'Rating: '+(item.averageScore??'Unknown')+'/100','Episodes: '+(item.episodes||'Unknown'),(item.description||'').replace(/<[^>]*>/g,'').slice(0,600),item.siteUrl].join('\n');
 if(cmd==='animemovie'||nums[0])caption+=provider('anime',[item.id,...nums]);else caption+='\nUse .anime '+item.id+' | EPISODE';
 poster=item.coverImage?.large;
 }else{
 const token=process.env.TMDB_TOKEN;if(!token)return reply('Owner must configure TMDB_TOKEN.');
 const kind=cmd==='tv'?'tv':'movie';if(nums.length>(kind==='tv'?2:0))return reply('Invalid season or episode selection.');
 const headers={Authorization:'Bearer '+token};
 const base='https://api.themoviedb.org/3/';
 if(idOK(title))item=await get(base+kind+'/'+title,{headers});else {const d=await get(base+'search/'+kind+'?include_adult=false&query='+encodeURIComponent(title),{headers});item=d.results?.[0];}
 if(!item)return reply('Title not found.');
 caption=[item.title||item.name,'TMDB ID: '+item.id,'Year: '+((item.release_date||item.first_air_date||'').slice(0,4)||'Unknown'),'Rating: '+(item.vote_average??'Unknown')+'/10',(item.overview||'').slice(0,600),'https://www.themoviedb.org/'+kind+'/'+item.id,'Official viewing options: https://www.themoviedb.org/'+kind+'/'+item.id+'/watch'].join('\n');
 if(kind==='movie'||nums.length===2)caption+=provider(kind,[item.id,...nums]);else caption+='\nUse .tv '+item.id+' | SEASON | EPISODE';
 if(item.poster_path)poster='https://image.tmdb.org/t/p/w500'+item.poster_path;
 }
 if(poster){try{return await send({image:{url:poster},caption});}catch{}}
 return reply(caption);
}
