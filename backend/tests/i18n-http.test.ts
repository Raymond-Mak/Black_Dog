import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createServer } from 'node:http';
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import Database from 'better-sqlite3';

async function listen(server: ReturnType<typeof createServer>) {
  await new Promise<void>(done => server.listen(0, '127.0.0.1', done));
  const addr = server.address(); assert(addr && typeof addr !== 'string'); return addr.port;
}
async function stop(child: ChildProcess) {
  if (child.exitCode !== null) return;
  await new Promise<void>(done => { child.once('exit', () => done()); child.kill(); });
}

test('HTTP language, translation cache and legacy database migration', {timeout: 45000}, async () => {
  const dir = mkdtempSync(join(tmpdir(),'black-dog-i18n-'));
  const backend = resolve(__dirname, '..');
  let calls = 0;
  const provider = createServer(async (req,res) => {
    let raw='';for await (const chunk of req) raw+=chunk;
    const payload=JSON.parse(raw);const system=payload.messages[0].content as string;
    const english=system.includes('[Black Dog output language: English]');calls++;
    const content=JSON.stringify({translation:english?'The posterior updates with new evidence.':'后验随新证据更新。'});
    res.writeHead(200,{'Content-Type':'application/json'});res.end(JSON.stringify({choices:[{message:{content}}]}));
  });
  const providerPort=await listen(provider);
  const allocator=createServer();const appPort=await listen(allocator);
  await new Promise<void>(done=>allocator.close(()=>done()));
  const base=`http://127.0.0.1:${appPort}/api`;
  let logs='';
  function start(){const p=spawn(process.execPath,['--import',resolve(backend,'node_modules/tsx/dist/loader.mjs'),resolve(backend,'src/server.ts')],{cwd:dir,env:{...process.env,PORT:String(appPort),LLM_PROVIDER:'openrouter',OPENROUTER_API_KEY:'test-local-only',OPENROUTER_BASE_URL:`http://127.0.0.1:${providerPort}/api/v1`,OPENROUTER_PROXY_URL:'',DEEPSEEK_API_KEY:'',BIGMODEL_API_KEY:'',JWT_SECRET:'local-language-test'}});p.stdout?.on('data',x=>logs+=x);p.stderr?.on('data',x=>logs+=x);return p;}
  let child=start();
  async function ready(){for(let i=0;i<100;i++){try{if((await fetch(base+'/health')).ok)return;}catch{}await delay(100);}throw new Error(logs);}
  let token='';
  async function api(path:string,lang='en',body?:unknown){const res=await fetch(base+path,{method:body===undefined?'GET':'POST',headers:{'Content-Type':'application/json','X-App-Language':lang,Authorization:'Bearer '+token},body:body===undefined?undefined:JSON.stringify(body)});return {status:res.status,data:await res.json() as any};}
  try {
    await ready();
    assert.match((await api('/auth/register','en',{username:'x',password:'x'})).data.error,/characters/);
    const auth=await api('/auth/register','en',{username:'bilingual_test',password:'test-password'});assert.equal(auth.status,201);token=auth.data.token;
    const pdf=readFileSync(resolve(__dirname,'fixtures/reader-language.pdf'));
    const upload=await api('/materials/upload','en',{filename:'reader-language.pdf',title:'中文资料标题',dataBase64:pdf.toString('base64')});
    assert.equal(upload.status,201,JSON.stringify(upload.data));
    const id=upload.data.material.id;
    assert.equal(upload.data.material.title,'中文资料标题');
    const selection={pageNumber:1,selectedText:'Bayes rule updates a prior belief.',rects:[]};
    const en=await api(`/materials/${id}/reader/translate`,'en',selection);
    assert.equal(en.status,201,JSON.stringify(en.data));assert.equal(en.data.item.targetLanguage,'en');assert.equal(en.data.cached,false);assert.match(en.data.item.translation,/posterior/);
    const zh=await api(`/materials/${id}/reader/translate`,'zh',selection);
    assert.equal(zh.data.item.targetLanguage,'zh');assert.equal(zh.data.cached,false);assert.equal(zh.data.item.translation,'后验随新证据更新。');
    const again=await api(`/materials/${id}/reader/translate`,'en',selection);
    assert.equal(again.data.cached,true);assert.equal(calls,2);
    const explicit=await api(`/materials/${id}/reader/translate`,'zh',{...selection,targetLanguage:'en'});
    assert.equal(explicit.data.cached,true);assert.equal(explicit.data.item.targetLanguage,'en');assert.equal(calls,2);
    assert.equal((await api(`/materials/${id}/reader/translate`,'en',{...selection,targetLanguage:'fr'})).status,400);
    const invalid=await api('/auth/login','en',{username:'bilingual_test',password:'wrong-password'});assert.equal(invalid.status,401);assert.equal(invalid.data.error,'Incorrect username or password.');
    // Recreate a pre-localization database: keep an old Chinese translation,
    // remove the new column, then restart the real app to run its migration.
    await stop(child);
    const db=new Database(join(dir,'data/app.db'));
    db.prepare("DELETE FROM pdf_reader_items WHERE target_language = 'en'").run();
    db.exec('ALTER TABLE pdf_reader_items DROP COLUMN target_language');db.close();
    child=start();await ready();
    const legacy=await api(`/materials/${id}/reader/items`,'en');
    assert.equal(legacy.data.length,1);assert.equal(legacy.data[0].translation,'后验随新证据更新。');assert.equal(legacy.data[0].targetLanguage,'zh');
    const after=await api(`/materials/${id}/reader/translate`,'en',selection);
    assert.equal(after.status,201);assert.equal(after.data.item.targetLanguage,'en');assert.equal(after.data.cached,false);
    assert.equal((await api(`/materials/${id}`)).data.title,'中文资料标题');
  } finally {await stop(child);provider.closeAllConnections();await new Promise<void>(done=>provider.close(()=>done()));rmSync(dir,{recursive:true,force:true});}
});
