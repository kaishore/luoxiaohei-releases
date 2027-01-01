'use strict';
const assert=require('node:assert/strict');
const path=require('node:path'),fs=require('node:fs');
const {setTimeout:pause}=require('node:timers/promises');
const exec=require('node:util').promisify(require('node:child_process').execFile);

module.exports=async function automatic({instance,settings,file,windowFor}){
  const sync=fs.mkdtempSync(path.join(process.env.RUNNER_TEMP,'drag-'));
  await settings.locator('nav [data-page=notes]').click();
  const opt=settings.locator('#auto-selection'),status=settings.locator('#selection-status');
  await opt.waitFor();
  assert(!await opt.isChecked());
  assert.notEqual(JSON.parse(fs.readFileSync(file,'utf8')).autoSelection,true);
  await opt.click();
  await status.filter({hasText:'已开启'}).waitFor();
  assert.equal(JSON.parse(fs.readFileSync(file,'utf8')).autoSelection,true);
  const fixture=exec('powershell.exe',['-NoProfile','-NoLogo','-NonInteractive','-STA','-File',
    path.join(__dirname,'automatic.ps1'),'-Sync',sync],{windowsHide:false,timeout:85000});
  const awaitFile=async name=>{
    const target=path.join(sync,name);
    for(let n=0;n<400;n++){
      if(fs.existsSync(target)&&fs.statSync(target).size)return fs.readFileSync(target,'utf8');
      await pause(50);
    }
    throw new Error('No fixture signal '+name);
  };
  const state=()=>instance.evaluate(({BrowserWindow})=>{
    const w=BrowserWindow.getAllWindows().find(w=>w.webContents.getURL().endsWith('/peek.html'));
    return w && {visible:w.isVisible(),focus:w.isFocused(),focusable:w.isFocusable(),bounds:w.getBounds()};
  });
  try{
    const signal=await Promise.race([awaitFile('drag'),fixture]);
    const [x,y]=signal.split(' ').map(Number);
    const p=await instance.evaluate(({screen},pos)=>screen.screenToDipPoint(pos),{x,y});
    const card=await windowFor('peek');
    await card.locator('#output').filter({hasText:'中午'}).waitFor({timeout:20000});
    assert(!/Skip|跳过|这一行/i.test(await card.locator('#output').innerText()));
    const s=await state();
    assert(s.visible && !s.focus && !s.focusable);
    const b=s.bounds;
    assert(b.width===334 && b.height>=76 && b.height<=248);
    assert(p.x>=b.x-10 && p.x<=b.x+b.width+10 && Math.min(Math.abs(p.y-b.y),Math.abs(p.y-b.y-b.height))<48,
      'The translation must be next to the selected line');
    assert(!fs.readFileSync(file,'utf8').includes('Please send me'));
    console.log('Automatic nearby translation after a real mouse drag',JSON.stringify({pointer:p,card:b}));
    fs.writeFileSync(path.join(sync,'shown'),'ok');
    await Promise.race([awaitFile('click'),fixture]);
    await card.waitForFunction(()=>!document.querySelector('#output').textContent);
    assert.equal((await state()).visible,false);
    fs.writeFileSync(path.join(sync,'hidden'),'ok');
    const next=await Promise.race([awaitFile('word'),fixture]);
    const [wx,wy]=next.split(' ').map(Number);
    const wordPoint=await instance.evaluate(({screen},pos)=>screen.screenToDipPoint(pos),{x:wx,y:wy});
    await card.locator('#output').filter({hasText:/^文件$/}).waitFor({timeout:16000});
    const after=await state();
    assert(after.visible && !after.focus && !after.focusable);
    const box=after.bounds;
    assert(wordPoint.x>=box.x-10 && wordPoint.x<=box.x+box.width+10 &&
      Math.min(Math.abs(wordPoint.y-box.y),Math.abs(wordPoint.y-box.y-box.height))<48);
    console.log('Automatic single word translated as 文件',JSON.stringify({pointer:wordPoint,card:box}));
    fs.writeFileSync(path.join(sync,'translated'),'ok');
    console.log((await fixture).stdout.trim());
  }finally{
    if(fixture.child.exitCode===null)fixture.child.kill();
    await fixture.catch(e=>console.error(e.stdout||"",e.stderr||e.message));
    fs.rmSync(sync,{recursive:true,force:true});
  }
  await settings.bringToFront();
  await instance.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows().find(
    w=>w.webContents.getURL().endsWith('/settings.html')).focus());
  await opt.click();
  await settings.waitForFunction(()=>!document.querySelector('#auto-selection').disabled && !document.querySelector('#auto-selection').checked);
  assert.notEqual(JSON.parse(fs.readFileSync(file,'utf8')).autoSelection,true);
  assert.equal(await state(),undefined);
  console.log('Automatic selection opt-in and opt-out passed with no selection stored.');
};
