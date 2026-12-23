#!/usr/bin/env node
// Full encrypted DGS1 ZIP. Keep the previous remote object until the new upload succeeds.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFileSync, readFileSync, rmSync, mkdtempSync, cpSync, lstatSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, basename } from "node:path";
import { encryptCredentials, encryptBuffer, readKey } from "./credentials.mjs";
import { cloud } from "./backup-cloud.mjs";

const home = join(homedir(),"daughter");
const record = data => appendFileSync(join(home,"log","backup.ndjson"),
  JSON.stringify({ts:new Date().toISOString(),...data})+"\n");
const md5 = buf => createHash("md5").update(buf).digest("hex");
let stage="auth";
async function run(){
  const {dir,token}=await cloud();
  stage="archive";
  encryptCredentials();
  const stamp=new Date(Date.now()+8*3600000).toISOString().slice(0,19).replace(/[-:]/g,"").replace("T","-");
  const name="daughter-"+stamp+".enc", path=dir+"/"+name;
  const temp=mkdtempSync(join(tmpdir(),"solaris-upload-"));
  let payload;
  try {
    const snapshot=join(temp,"home"), zip=join(temp,"home.zip");
    cpSync(home,snapshot,{recursive:true,filter:p=>!lstatSync(p).isSymbolicLink() && basename(p)!==".lock"});
    execFileSync("tar.exe",["-acf",zip,"-C",snapshot,"."],{windowsHide:true});
    payload=encryptBuffer(readFileSync(zip),readKey());
  } finally { rmSync(temp,{recursive:true,force:true,maxRetries:3}); }
  const blocks=[];
  for(let i=0;i<payload.length;i+=4194304) blocks.push(payload.subarray(i,i+4194304));
  const hashes=blocks.map(md5);
  const fields={path,size:String(payload.length),isdir:"0",rtype:"1",block_list:JSON.stringify(hashes)};
  async function post(method,extra){
    const q=new URLSearchParams({method,access_token:token});
    const res=await fetch("https://pan.baidu.com/rest/2.0/xpan/file?"+q,{
      method:"POST",body:new URLSearchParams({...fields,...extra}),signal:AbortSignal.timeout(60000)});
    const data=await res.json();
    if(data.errno!==0)throw Error("errno "+Number(data.errno));
    return data;
  }
  stage="precreate";
  let pre;
  for(let attempt=1;attempt<=4;attempt++){
    try{pre=await post(stage,{autoinit:"1"});break;}
    catch(e){
      if(attempt===4||!e.cause)throw e;
      await new Promise(resolve=>setTimeout(resolve,attempt*1500));
    }
  }
  if(!pre.uploadid || !Array.isArray(pre.block_list))throw Error("missing upload plan");
  const indices=[...pre.block_list];
  console.log(name,payload.length,indices.length,"blocks");
  stage="upload";
  async function worker(){
    while(indices.length){
      const i=Number(indices.shift());
      if(!blocks[i])throw Error("invalid block");
      const q=new URLSearchParams({method:"upload",access_token:token,type:"tmpfile",path,uploadid:pre.uploadid,partseq:String(i)});
      for(let attempt=1;;attempt++){
        try{
          const form=new FormData();
          form.append("file",new Blob([blocks[i]]),name);
          const res=await fetch("https://d.pcs.baidu.com/rest/2.0/pcs/superfile2?"+q,
            {method:"POST",body:form,signal:AbortSignal.timeout(120000)});
          const data=await res.json();
          if(data.md5!==hashes[i])throw Error("block "+i+" errno "+Number(data.error_code??data.errno));
          break;
        }catch(e){
          if(attempt>=4){indices.length=0;throw e;}
          await new Promise(resolve=>setTimeout(resolve,attempt*1500));
        }
      }
      if(i%20===0)console.log("uploaded",i);
    }
  }
  await Promise.all([worker(),worker(),worker()]);
  stage="create";
  const result=await post(stage,{uploadid:pre.uploadid});
  if(Number(result.size)!==payload.length||result.path!==path)throw Error("remote metadata mismatch");
  record({ok:true,file:path,size:payload.length,sha256:createHash("sha256").update(payload).digest("hex")});
  console.log("Backup OK",path);
}
try{await run();}catch(e){
  const reason=String(e.cause?.code??e.message).replace(/https?:\S+/g,"[URL]").slice(0,120);
  console.error(stage,reason);
  record({ok:false,stage,message:reason});
  process.exitCode=1;
}
