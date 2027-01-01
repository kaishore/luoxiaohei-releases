'use strict';
// A disposable, offline Edge page receives a synthetic selection. No profile
// is reused and the helper is never pointed at another application.
const {chromium}=require('playwright-core');
const {execFile}=require('node:child_process');
const assert=require('node:assert/strict');
if(process.env.GITHUB_ACTIONS!=='true'||process.platform!=='win32')throw Error('Isolated Windows runner required');
const text='Please send me the document before noon.';
function select(){
  return new Promise((resolve,reject)=>{
    const proc=execFile(process.argv[2],[],{windowsHide:true,timeout:3500},(err,out)=>{
      if(err)return reject(err);
      try{resolve(JSON.parse(out));}catch{reject(Error('No selection response'));}
    });
    proc.stdin.end('1');
  });
}
(async()=>{
  const browser=await chromium.launch({headless:false,channel:'msedge',args:['--disable-background-networking']});
  try{
    const context=await browser.newContext({offline:true});
    const page=await context.newPage();
    await page.setContent('<title>Offline selection check</title><p>SKIP '+text+' SKIP</p><textarea></textarea><input type=password>');
    for(const tag of ['p','textarea','input']){
      await page.bringToFront();
      const field=page.locator(tag);
      await field.click();
      await field.evaluate((el,sample)=>{
        if(el.tagName==='P'){
          const range=new Range();range.setStart(el.firstChild,5);range.setEnd(el.firstChild,5+sample.length);
          const sel=getSelection();sel.removeAllRanges();sel.addRange(range);
        }else{el.value='SKIP '+sample+' SKIP';el.setSelectionRange(5,5+sample.length);}
      },text);
      await page.waitForTimeout(350);
      assert.equal(await page.evaluate(()=>document.hasFocus()),true);
      for(const phase of ['first','repeat']){
        const t0=performance.now();
        const before=await page.locator(tag).evaluate((el,sample)=>{
          const selected=el.tagName==='P'?getSelection().toString():el.value.slice(el.selectionStart,el.selectionEnd);
          return document.hasFocus() && selected===sample;
        },text);
        assert(before,'Edge fixture selection was lost');
        const item=await select();
        if(tag!=='input' && item.text!==text){
          // Never print any captured text, including failure cases. Sample
          // the same selection again to separate a cold start from no provider.
          const describe=it=>it.text===text?'match':it.text?'unexpected text':it.problem||'unknown';
          const elapsed=Math.round(performance.now()-t0);
          await page.waitForTimeout(180);
          const focused=await page.evaluate(()=>document.hasFocus());
          const next=focused?describe(await select()):'focus moved';
          console.log('Edge mismatch',tag,phase,describe(item),elapsed,'ms','second probe',next);
        }
        if(tag==='input')assert(!item.text && item.problem==='unavailable','Protected input was not rejected');
        else assert.equal(item.text===text,true,'Only the selection may be returned');
        console.log('Edge selection',tag,phase,item.text===text?'exact match':item.problem,Math.round(performance.now()-t0)+' ms');
      }
    }
  }finally{await browser.close();}
})().catch(err=>{console.error(err);process.exitCode=1;});
