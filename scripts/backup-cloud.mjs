import {readFileSync,writeFileSync,renameSync} from 'node:fs';
import {join} from 'node:path';
import {homedir} from 'node:os';
import {encryptCredentials} from './credentials.mjs';
const configPath=join(homedir(),'daughter','standalone.json');
export async function cloud(){
  const original=readFileSync(configPath,'utf8');
  const config=JSON.parse(original.replace(/^\uFEFF/,''));
  const b=config.baidu;
  const dir=b.remoteDir || '/apps/daughter-backup';
  async function probe(){
    const q=new URLSearchParams({method:'list',dir,limit:'1',access_token:b.accessToken});
    const res=await fetch('https://pan.baidu.com/rest/2.0/xpan/file?'+q,{signal:AbortSignal.timeout(30000)});
    return (await res.json()).errno;
  }
  const code=await probe();
  if([-6,111,110].includes(code)|| (code===0&&Date.parse(b.expiresAt)<Date.now()+3600000)){
    const params=new URLSearchParams({grant_type:'refresh_token',refresh_token:b.refreshToken,client_id:b.appKey,client_secret:b.secretKey});
    const r=await fetch('https://openapi.baidu.com/oauth/2.0/token?'+params,{signal:AbortSignal.timeout(30000)});
    const v=await r.json();
    if(!v.access_token)throw Error('refresh failed: '+String(v.error).slice(0,40));
    b.accessToken=v.access_token;
    b.refreshToken=v.refresh_token||b.refreshToken;
    b.expiresAt=new Date(Date.now()+Number(v.expires_in||2592000)*1000).toISOString();
    const tmp=configPath+'.'+process.pid+'.tmp';
    writeFileSync(tmp,JSON.stringify(config,null,2)+'\n',{flag:'wx'});
    if(readFileSync(configPath,'utf8')!==original)throw Error('config changed during refresh');
    renameSync(tmp,configPath);
    encryptCredentials();
    const after=await probe();
    if(after!==0)throw Error('list after refresh: '+after);
    console.log('OAuth refreshed, list OK');
  }else if(code!==0)throw Error('list errno '+code);
  return {dir,token:b.accessToken};
}
