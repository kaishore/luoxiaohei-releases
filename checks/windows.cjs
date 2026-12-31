'use strict';
// Public, black-box acceptance probe for an installed Windows distribution.
// Exercise the user-facing controls with an isolated profile on a disposable runner.
const assert=require('node:assert/strict');
const path=require('node:path');
const fs=require('node:fs');
const os=require('node:os');
const { _electron:electron }=require('playwright-core');
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const upgrade=process.env.TEST_UPGRADE==='yes';
const previous=process.argv[2]==='previous';
const note={id:'upgrade-test',text:'小黑的测试便签',format:'',pin:true,updated:1798257600000};
const task={id:'plan',kind:'alarm',text:'小黑的测试日程',at:2082758400000,pin:false};
const fixture={focusMinutes:37,automaticUpdates:false,notePages:[note],journalItems:[task]};
function verifyProfile(file,version){
  const prefs=JSON.parse(fs.readFileSync(file,'utf8'));
  assert.equal(prefs.welcomeSeen,true);
  assert(prefs.guideStamp.startsWith(version+'-'));
  for(const [name,expected] of Object.entries(fixture))assert.deepEqual(prefs.values[name],expected);
}
async function test(){
  const exe=process.env.PET_EXE;
  const profile=upgrade?path.join(process.env.RUNNER_TEMP,'pet-upgrade'):fs.mkdtempSync(path.join(os.tmpdir(),'pet-verification-'));
  const file=path.join(profile,'preferences.json');
  if(previous){
    assert(upgrade);
    fs.mkdirSync(profile);
    fs.writeFileSync(file,JSON.stringify({values:fixture}),{flag:'wx'});
  }else if(upgrade)verifyProfile(file,'0.10.3');
  const errors=[];
  const instance=await electron.launch({executablePath:exe,args:['--user-data-dir='+profile],timeout:45000});
  instance.on('window',p=>p.on('pageerror',e=>errors.push(e.name)));
  async function windowFor(name){
    for(let n=0;n<200;n++){
      const page=instance.windows().find(p=>p.url().split(/[/?#]/).includes(name+'.html'));
      if(page){page.setDefaultTimeout(12000);return page;}
      await pause(100);
    }
    throw new Error('Missing window '+name);
  }
  try{
    const facts=await instance.evaluate(({app})=>({version:app.getVersion(),platform:process.platform,arch:process.arch}));
    assert.deepEqual(facts,{version:previous?'0.10.3':process.env.PET_VERSION,platform:'win32',arch:'x64'});
    console.log('Running',facts);
    const guide=await windowFor('welcome'),pet=await windowFor('pet');
    await guide.waitForFunction(()=>document.querySelector('#film')?.currentTime>0);
    if(previous){
      await guide.locator('#confirm').click();
      for(let n=0;n<60 && !JSON.parse(fs.readFileSync(file,'utf8')).welcomeSeen;n++)await pause(100);
      verifyProfile(file,'0.10.3');
      const setup=path.join(process.env.RUNNER_TEMP,'pet-setup.exe');
      const {spawnSync}=require('node:child_process');
      const attempt=spawnSync(setup,['/S'],{windowsHide:true,timeout:40000});
      assert.equal(attempt.status,32,'Installation must refuse an active companion');
      assert.equal(await instance.evaluate(({app})=>app.getVersion()),'0.10.3');
      assert.equal(fs.readFileSync(path.join(path.dirname(exe),'xiaohei-companion-runtime'),'utf8').trim(),'0.10.3');
      verifyProfile(file,'0.10.3');
      console.log('Blocked installation over the running baseline and preserved the previous app and profile.');
      console.log('Verified preferences, note, schedule and update opt-out on the 0.10.3 installation.');
      return;
    }
    if(upgrade)await guide.locator('#chapters .on').filter({hasText:'他会做的事'}).waitFor();
    assert.equal(await guide.locator('#chapters button').count(),9);
    await guide.locator('#pause').click();
    await guide.locator('#progress').focus();
    await guide.keyboard.press('ArrowRight');
    await guide.waitForFunction(()=>{const v=document.querySelector('#film');return v.paused && !v.seeking && v.currentTime>=2;});
    await guide.locator('#work-lessons').click();
    assert.equal(await guide.locator('#chapters button').count(),9);
    await guide.getByRole('button',{name:'番茄钟',exact:true}).click();
    await guide.waitForFunction(()=>document.querySelector('#film').currentTime>0);
    await guide.locator('#pause').click();
    await guide.locator('#pet-lessons').click();
    await guide.waitForFunction(()=>{const v=document.querySelector('#film');return v.paused && !v.seeking && v.currentTime>=2;});
    await guide.locator('#work-lessons').click();
    await guide.getByRole('button',{name:'打开番茄钟'}).click();
    const focus=await windowFor('focus');
    assert.equal(await focus.locator('#focus-action').innerText(),'开始专注');
    if(upgrade){
      await focus.waitForFunction(()=>document.querySelector('#focus-minutes')?.value==='37');
      verifyProfile(file,process.env.PET_VERSION);
      console.log('In-place upgrade preserved the test profile and showed the expected timer duration.');
    }
    assert(guide.isClosed());
    await focus.locator('[data-close]').click();
    console.log('Decoded local media, resumed paused chapters and opened an idle timer.');
    await pet.waitForFunction(()=>document.querySelector('#pet')?.dataset.pose==='rest' &&
      !document.body.hasAttribute('data-awaiting-arrival') && !document.querySelector('#pet').dataset.swimming);
    async function point(selector){
      const item=pet.locator(selector);
      await item.waitFor({state:'visible'});
      await pause(240);
      const b=await item.boundingBox();
      assert(b && b.width>0 && b.height>0,selector);
      return [b.x+b.width/2,b.y+b.height/2];
    }
    await pet.mouse.move(...await point('#pet'));
    await pet.mouse.down({button:'right'});
    await pet.mouse.move(...await point('.mk[data-id=care] .hit'),{steps:10});
    await pet.mouse.move(...await point('.it[data-id=chin]'),{steps:12});
    await pet.locator('.it[data-id=chin][data-sweep]').waitFor();
    await pet.mouse.up({button:'right'});
    await pet.locator('#pet[data-pose=chin]').waitFor();
    // Measure the contact during the stroke. It deliberately fades within
    // a fraction of a second after the last movement.
    const animal=pet.locator('#pet');
    await pet.locator('#pet[data-care-phase=watch]').waitFor();
    await pause(480);
    const b=await animal.boundingBox();
    const k=b.width/64,x=b.x+b.width/2,y=b.y+b.height-28*k;
    await animal.evaluate(node=>{
      const phases=[node.dataset.carePhase];
      const observe=new MutationObserver(()=>phases.push(node.dataset.carePhase));
      observe.observe(node,{attributes:true,attributeFilter:['data-care-phase']});
      window.readStroke=()=>{observe.disconnect();return phases;};
    });
    await pet.mouse.move(x-4*k,y);
    await pet.mouse.down();
    await pause(90);
    for(const dx of [-2,1,4,6,4,2,-1,-4,0,5,8,4,1,-4,-8,-6]){
      await pet.mouse.move(x+dx*k,y);
      await pause(32);
    }
    await pet.mouse.up();
    await pet.locator('#pet[data-care-phase=watch]').waitFor();
    const phases=await pet.evaluate(()=>window.readStroke());
    console.log('Observed chin states',phases);
    assert(phases.includes('scratch') && phases.at(-1)==='watch');
    await pet.evaluate(()=>{
      const pet=document.querySelector('#pet'),button=document.querySelector('#care-stow');
      const events=window.stowTrace=[];
      for(const type of ['pointerdown','pointercancel','pointerup','click']){
        button.addEventListener(type,event=>events.push([type,event.isTrusted]));
      }
      const observer=new MutationObserver(()=>{
        const state=[pet.dataset.pose,pet.dataset.carePhase||'-',button.hidden].join(' ');
        if(events.at(-1)!==state)events.push(state);
      });
      observer.observe(pet,{attributes:true,attributeFilter:['data-care-phase','data-pose']});
      window.stopWatching=()=>observer.disconnect();
    });
    const [ux,uy]=await point('#care-stow');
    const target=await instance.evaluate(({BrowserWindow,screen,powerMonitor},p)=>{
      const w=BrowserWindow.getAllWindows().find(w=>w.webContents.getURL().endsWith('/pet.html'));
      const box=w.getContentBounds();
      return {screen:screen.dipToScreenPoint({x:box.x+p.x,y:box.y+p.y}),root:w.getNativeWindowHandle().readBigUInt64LE().toString(),
        idle:powerMonitor.getSystemIdleTime()};
    },{x:Math.round(ux),y:Math.round(uy)});
    console.log('System idle before native click',target.idle);
    require('node:child_process').execFileSync('pwsh.exe',['-NoProfile','-NonInteractive','-File',
      path.join(__dirname,'press.ps1'),String(target.screen.x),String(target.screen.y),target.root],
      {stdio:'inherit',timeout:30000,windowsHide:true});
    try{
      await pet.locator('#pet[data-pose=rest]').waitFor();
      await pet.locator('#care-stow').waitFor({state:'hidden'});
    }finally{
      const trace=await pet.evaluate(()=>{window.stopWatching();return window.stowTrace;});
      console.log('Stow trace',JSON.stringify(trace));
      assert(trace.some(event=>event[0]==='click' && event[1]===true));
    }
    console.log('Right-button selection, chin contact and release passed.');
    await pet.locator('#pet').click({button:'right'});
    const actions=pet.locator('.mk[data-id=act]');
    await actions.focus();
    await pet.keyboard.press('ArrowRight');
    await pet.locator('.it[data-id=sleep]:focus').waitFor();
    await pet.keyboard.press('ArrowRight');
    await pet.locator('.it[data-id=jump]:focus').waitFor();
    await pet.keyboard.press('Escape');
    await pet.locator('.sheet').waitFor({state:'hidden'});
    await pet.keyboard.press('Escape');
    await pet.locator('.mk').first().waitFor({state:'hidden'});
    if(process.env.PET_PUBLISHED==='true'){
      await pet.locator('#pet').click({button:'right'});
      await pet.locator('.mk[data-id=more] .hit').click();
      await pet.locator('.it[data-id=set]').click();
      const settings=await windowFor('settings');
      await settings.locator('nav [data-page=about]').click();
      if(upgrade)assert.equal(await settings.locator('#update-auto').isChecked(),false);
      await settings.locator('#update-action').click();
      await settings.locator('#update-status').filter({hasText:'已是最新版本'}).waitFor({timeout:35000});
      console.log('The installed application reached the live update service and reported current.');
    }
    assert.deepEqual(errors,[]);
    console.log('Keyboard navigation and dismissal passed.');
  }finally{await instance.close();}
  if(upgrade)verifyProfile(file,process.env.PET_VERSION);
}
test().catch(e=>{console.error(e);process.exitCode=1;});
