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
const baseline='3.2.0';
const note={id:'upgrade-test',text:'明天下午三点到四点半，读书会',format:'',pin:true,updated:1798257600000};
const task={id:'plan',kind:'alarm',text:'小黑的测试日程',at:2082758400000,pin:false};
const linked={id:'timer-task',kind:'todo',text:'整理采访稿',at:0,pin:false,status:'open',priority:2,lead:-1};
const fixture={focusMinutes:37,automaticUpdates:false,notePages:[note],journalItems:[task,linked]};
function verifyProfile(file,version){
  const prefs=JSON.parse(fs.readFileSync(file,'utf8'));
  assert.equal(prefs.welcomeSeen,true);
  assert(prefs.guideStamp.startsWith(version+'-'));
  for(const [name,expected] of Object.entries(fixture))assert.deepEqual(prefs.values[name],expected);
}
async function testMusicMonitor(exe,mode){
  const {spawn}=require('node:child_process'),{once}=require('node:events');
  const helper=path.join(path.dirname(exe),'resources','app','MusicActivity.exe');
  assert(fs.existsSync(helper));
  const child=spawn(helper,[mode],{windowsHide:true,stdio:['pipe','pipe','ignore']});
  const deadline=setTimeout(()=>child.kill(),20000);
  try{
    const status=once(child,'close');
    let out='';
    child.stdout.on('data',data=>{
      out+=data;
      if(out.includes('\n')&&child.stdin.writable)child.stdin.end();
    });
    assert.equal((await status)[0],0);
    const lines=out.trim().split(/\r?\n/);
    assert(lines.length>0 && lines.length<25);
    for(const line of lines){
      assert.match(line,/^(?:silent|player|browser|other) (?:0|[6-9]\d|1\d{2}|200)$/);
      assert(mode==='all'||!line.startsWith('other '));
      assert(mode!=='players'||!line.startsWith('browser '));
    }
    console.log('Windows playback helper produced a bounded activity result and quit on EOF.',mode);
  }finally{clearTimeout(deadline);if(child.exitCode===null)child.kill();}
}
// Verify the complete input tree, excluding only the installer's two generated files.
function payloadDigest(root){
  const {createHash}=require('node:crypto');
  const names=[];
  function visit(dir){
    for(const entry of fs.readdirSync(dir,{withFileTypes:true})){
      const name=path.join(dir,entry.name);
      if(entry.isDirectory())visit(name);
      else{
        assert(entry.isFile());
        const key=path.relative(root,name).split(path.sep).join('/');
        if(key!=='.install-id' && key!=='Uninstall.exe')names.push(key);
      }
    }
  }
  visit(root);
  const summary=createHash('sha256');
  for(const name of names.sort()){
    summary.update(name+'\0','utf8');
    summary.update(createHash('sha256').update(fs.readFileSync(path.join(root,name))).digest());
  }
  return {count:names.length,sha256:summary.digest('hex')};
}
async function test(){
  const exe=process.env.PET_EXE;
  if(!previous){
    const tree=payloadDigest(path.dirname(exe));
    // Compare with the archive already verified by the download step.
    const tmp=process.env.RUNNER_TEMP;
    const out=fs.mkdtempSync(path.join(tmp,'unpack-'));
    const tool=path.join(process.env.ProgramFiles,'7-Zip','7z.exe');
    require('node:child_process').execFileSync(tool,['x',path.join(tmp,'pet-setup.exe'),'-o'+out,'-y'],{stdio:'ignore'});
    const roots=fs.readdirSync(out).map(name=>path.join(out,name))
      .filter(dir=>fs.existsSync(path.join(dir,path.basename(exe))));
    assert.equal(roots.length,1);
    const expected=payloadDigest(roots[0]);
    assert(expected.count>0 && tree.count===expected.count && tree.sha256===expected.sha256,'Installed files differ from the verified archive');
    console.log('Verified installed files against the downloaded archive.');
  }
  if(!previous)for(const mode of ['players','web','all'])await testMusicMonitor(exe,mode);
  const profile=upgrade?path.join(process.env.RUNNER_TEMP,'pet-upgrade'):fs.mkdtempSync(path.join(os.tmpdir(),'pet-verification-'));
  const file=path.join(profile,'preferences.json');
  if(previous){
    assert(upgrade);
    fs.mkdirSync(profile);
    fs.writeFileSync(file,JSON.stringify({values:fixture}),{flag:'wx'});
  }else if(upgrade)verifyProfile(file,baseline);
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
    assert.deepEqual(facts,{version:previous?baseline:process.env.PET_VERSION,platform:'win32',arch:'x64'});
    console.log('Running',facts);
    const guide=await windowFor('welcome'),pet=await windowFor('pet');
    await guide.waitForFunction(()=>document.querySelector('#film')?.currentTime>0);
    if(previous){
      await guide.locator('#confirm').click();
      for(let n=0;n<60 && !JSON.parse(fs.readFileSync(file,'utf8')).welcomeSeen;n++)await pause(100);
      verifyProfile(file,baseline);
      const setup=path.join(process.env.RUNNER_TEMP,'pet-setup.exe');
      const {spawnSync}=require('node:child_process');
      const attempt=spawnSync(setup,['/S'],{windowsHide:true,timeout:40000});
      assert.equal(attempt.status,32,'Installation must refuse an active companion');
      assert.equal(await instance.evaluate(({app})=>app.getVersion()),baseline);
      assert.equal(fs.readFileSync(path.join(path.dirname(exe),'xiaohei-companion-runtime'),'utf8').trim(),baseline);
      verifyProfile(file,baseline);
      console.log('Blocked installation over the running baseline and preserved the previous app and profile.');
      console.log('Verified preferences, note, schedule and update opt-out on the 3.2.0 installation.');
      return;
    }
    if(upgrade){
      await guide.locator('#chapters .on').filter({hasText:'吃饭和睡觉'}).waitFor();
      assert.equal(await guide.locator('#try').getAttribute('data-target'),'care');
      await guide.waitForFunction(()=>{const v=document.querySelector('#film');return v.currentSrc.endsWith('/lesson-07.mp4') && v.readyState>=2 && v.currentTime>0;});
      console.log('Verified care tutorial and menu destination after upgrade.');
      await guide.getByRole('button',{name:'他会做的事',exact:true}).click();
      await guide.waitForFunction(()=>{const v=document.querySelector('#film');return v.currentSrc.endsWith('/lesson-06.mp4') && v.currentTime>0;});
    }
    assert.equal(await guide.locator('#chapters button').count(),9);
    await guide.locator('#pause').click();
    await guide.locator('#progress').focus();
    await guide.keyboard.press('ArrowRight');
    await guide.waitForFunction(()=>{const v=document.querySelector('#film');return v.paused && !v.seeking && v.currentTime>=2;});
    await guide.locator('#work-lessons').click();
    assert.equal(await guide.locator('#chapters button').count(),10);
    await guide.getByRole('button',{name:'日程和待办',exact:true}).click();
    await guide.waitForFunction(()=>{const v=document.querySelector('#film');return v.currentSrc.endsWith('/work-plan.mp4') && v.readyState>=2 && v.currentTime>0;});
    const planDuration=await guide.locator('#film').evaluate(v=>v.duration);
    assert.equal(planDuration,31,'Unexpected length of the scheduling tutorial');
    console.log('Decoded local media for the scheduling tutorial',planDuration,'seconds.');
    await guide.getByRole('button',{name:'划词翻译',exact:true}).click();
    await guide.waitForFunction(()=>{const v=document.querySelector('#film');return v.currentSrc.endsWith('/work-translate.mp4') && v.currentTime>0;});
    await guide.getByRole('button',{name:'番茄钟',exact:true}).click();
    await guide.waitForFunction(()=>{const v=document.querySelector('#film');return v.currentSrc.endsWith('/work-focus.mp4') && v.readyState>=2 && v.currentTime>0;});
    assert.equal(await guide.locator('#film').evaluate(v=>v.duration),31);
    console.log('Decoded local media for the focus tutorial 31 seconds.');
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
    console.log('Decoded local media, resumed paused chapters and opened an idle timer.');
    const read=()=>JSON.parse(fs.readFileSync(file,'utf8')).values;
    const beforeTour=read();
    await focus.locator('#try').click();
    await focus.locator('#focus-phase').filter({hasText:'试乘中'}).waitFor();
    await focus.locator('#play-preview').click();
    const sampleTime=await focus.locator('#focus-clock').innerText();
    await pause(1100);
    assert.equal(await focus.locator('#focus-clock').innerText(),sampleTime);
    await focus.getByRole('button',{name:'秋山线'}).click();
    await focus.locator('#play-preview').click();
    await focus.locator('#landmark').click();
    await focus.getByRole('button',{name:'星湖线'}).click();
    await focus.locator('#landmark').click();
    await focus.locator('#sample').waitFor({state:'visible',timeout:30000});
    await focus.locator('#sample').click();
    await focus.locator('#tickets[open]').waitFor();
    const paper=focus.locator('#ticket');
    assert.match(await paper.getAttribute('aria-label'),/星湖线.*试乘 18 秒/);
    assert(await paper.evaluate(c=>c.width===1400 && c.height===770 && c.toDataURL().length>100000));
    assert(await focus.locator('#again').isHidden() && await focus.locator('#clean').isHidden());
    await focus.locator('#back').click();
    await focus.locator('#stop-preview').click();
    for(const key of ['focusRoute','focusUntil','focusMinutes','focusToday','focusTickets']){
      assert.deepEqual(read()[key],beforeTour[key]);
    }
    await focus.locator('#motion').click();
    await focus.locator('#motion[aria-pressed=true]').waitFor();
    await focus.locator('#plain').click();
    assert(await focus.locator('#journey').isHidden());
    await focus.locator('#plain').click();
    await focus.locator('#motion').click();
    await focus.getByRole('button',{name:'星湖线'}).click();
    await focus.locator('#routes button[data-route="2"][aria-pressed=true]').waitFor();
    console.log('Verified a real 18-second trial, pause, three routes, sample image, plain clock, no trial credit.');
    await focus.locator('#focus-task').click();
    const planner=await windowFor('planner');
    if(!upgrade){
      await planner.locator('#add').filter({hasText:'新待办'}).click();
      await planner.locator('#subject').fill(linked.text);
      await planner.locator('#entry-form [type=submit]').click();
    }
    await planner.locator('#list .task-focus').first().click();
    await focus.locator('#focus-task').filter({hasText:linked.text}).waitFor();
    assert.equal(await focus.locator('#focus-action').innerText(),'开始专注');
    await focus.locator('#focus-quiet').check();
    await focus.locator('#focus-action').click();
    await planner.locator('#timer').filter({hasText:'专注中'}).waitFor();
    await focus.locator('#focus-pause').click();
    await planner.locator('#timer').filter({hasText:'专注已暂停'}).waitFor();
    const left=await focus.locator('#focus-clock').innerText();
    const paused=read();
    assert.equal(paused.focusRoute,2);
    assert(!paused.focusTickets && !paused.focusToday && !paused.focusStill && !paused.focusPlain);
    assert(paused.focusPaused>0 && paused.focusUntil===0 && paused.focusQuiet);
    assert.equal(paused.focusTask,paused.journalItems.find(n=>n.kind==='todo').id);
    await Promise.all([focus.waitForEvent('close'),focus.locator('[data-close]').click()]);
    await pause(1100);
    await planner.locator('#timer').click();
    const again=await windowFor('focus');
    await again.locator('#focus-pause').filter({hasText:'继续'}).waitFor();
    assert.equal(await again.locator('#focus-clock').innerText(),left);
    assert(await again.locator('#focus-quiet').isChecked());
    await again.locator('#focus-pause').click();
    await planner.locator('#timer').filter({hasText:'专注中'}).waitFor();
    assert(read().focusUntil>Date.now());
    await again.locator('#focus-action').click();
    await planner.locator('#timer').waitFor({state:'hidden'});
    assert.equal(read().focusUntil,0);
    assert(!read().focusTask && !read().focusToday && !read().focusTickets);
    if(!upgrade){
      await again.locator('#focus-minutes').fill('1');
      await again.locator('#focus-minutes').press('Tab');
      await again.locator('#focus-clock').filter({hasText:'1:00'}).waitFor();
      const started=Date.now();
      await again.locator('#focus-action').click();
      await planner.locator('#timer').filter({hasText:'专注中'}).waitFor();
      const deadline=read().focusUntil;
      assert(deadline>=started+60000 && deadline<=Date.now()+60000);
      await Promise.all([again.waitForEvent('close'),again.locator('[data-close]').click()]);
      await planner.locator('#timer').filter({hasText:'专注结束'}).waitFor({timeout:80000});
      assert(Date.now()>=deadline);
      await planner.locator('#timer').click();
      const done=await windowFor('focus');
      await done.locator('#today-total').filter({hasText:'今日 1 轮 · 1 分钟'}).waitFor();
      await done.locator('#receipt').click();
      await done.locator('#tickets[open]').waitFor();
      assert.match(await done.locator('#ticket').getAttribute('aria-label'),/星湖线.*专注 1 分钟/);
      await done.locator('#back').click();
      await done.locator('#focus-rest').click();
      await planner.locator('#timer').filter({hasText:'休息中'}).waitFor();
      const rest=read();
      assert(rest.focusBreak && rest.focusToday.rounds===1 && rest.focusToday.minutes===1);
      assert(rest.focusUntil>Date.now()+285000 && rest.focusUntil<=Date.now()+300000);
      await done.locator('#focus-action').click();
      await planner.locator('#timer').waitFor({state:'hidden'});
      assert.deepEqual(read().focusToday,rest.focusToday);
      assert.equal(rest.focusTickets.length,1);
      const ticket=rest.focusTickets[0];
      assert.deepEqual(Object.keys(ticket).sort(),['at','minutes','offset','route']);
      assert.deepEqual([ticket.at,ticket.route,ticket.minutes],[deadline,2,1]);
      assert.deepEqual(read().focusTickets,rest.focusTickets);
      await done.locator('#book').click();
      await done.locator('#again').click();
      assert.equal(await done.locator('#focus-action').innerText(),'开始专注');
      assert.equal(await done.locator('#focus-clock').innerText(),'1:00');
      console.log('Verified one private ticket, no break credit and reuse without starting.');
      await done.locator('[data-close]').click();
      console.log('Completed a real one-minute focus with the window closed, counted it once and started a five-minute break.');
    }else await again.locator('[data-close]').click();
    await planner.locator('[data-close]').click();
    console.log('Verified task selection, quiet focus, exact pause after closing the window, resume and early stop.');
    async function point(selector){
      const item=pet.locator(selector);
      await item.waitFor({state:'visible'});
      await pause(240);
      const b=await item.boundingBox();
      assert(b && b.width>0 && b.height>0,selector);
      return [b.x+b.width/2,b.y+b.height/2];
    }
    // CDP clicks do not reset Windows' idle timer. A full minute may take
    // the cat into its normal daze or nap. Approach as a returning user.
    const [px,py]=await point('#pet');
    const arrival=await instance.evaluate(({BrowserWindow,screen,powerMonitor},{px,py})=>{
      const w=BrowserWindow.getAllWindows().find(w=>w.webContents.getURL().endsWith('/pet.html'));
      const box=w.getContentBounds();
      const x=box.x+Math.round(px)+(px<box.width/2?112:-112);
      return {screen:screen.dipToScreenPoint({x,y:box.y+Math.round(py)}),
        root:w.getNativeWindowHandle().readBigUInt64LE().toString(),idle:powerMonitor.getSystemIdleTime()};
    },{px,py});
    console.log('Before returning to the pet',await pet.locator('#pet').getAttribute('data-pose'),'idle',arrival.idle);
    if(arrival.idle>=45){
      require('node:child_process').execFileSync('pwsh.exe',['-NoProfile','-NonInteractive','-File',
        path.join(__dirname,'press.ps1'),String(arrival.screen.x),String(arrival.screen.y),arrival.root,'-ApproachOnly'],
        {stdio:'inherit',timeout:30000,windowsHide:true});
      assert(await instance.evaluate(({powerMonitor})=>powerMonitor.getSystemIdleTime())<10);
    }
    // A returning user can wake a sleeping cat. From 15:00 onwards the
    // scheduled milk tea can also play before care becomes available.
    const returnedAt=Date.now(),sequence=[];
    try{
      for(;;){
        const {pose,ready}=await pet.locator('#pet').evaluate(el=>({
          pose:el.dataset.pose,
          ready:el.dataset.pose==='rest' && !document.body.hasAttribute('data-awaiting-arrival') && !el.dataset.swimming
        }));
        if(!sequence.length || sequence.at(-1)[1]!==pose)sequence.push([Date.now()-returnedAt,pose]);
        if(ready)break;
        assert(Date.now()-returnedAt<45000,'The pet did not return to the ground');
        await pause(100);
      }
    }finally{
      console.log('After returning to the pet',await pet.locator('#pet').getAttribute('data-pose'),JSON.stringify(sequence));
    }
    // Read the visible status and exercise the packaged care model on an
    // isolated clock. Keep the profile itself available for real chin strokes.
    await pet.locator('#pet').focus();
    const card=pet.locator('#pet-dwell-status');
    await card.waitFor({state:'visible'});
    for(const field of ['score','satiety','fatigue']) {
      const text=await card.locator('[data-field='+field+']').innerText();
      assert.match(text,/\d+ \/ 100/);
    }
    const visible=await card.evaluate(n=>{
      const r=n.getBoundingClientRect();
      return r.top>=0 && r.left>=0 && r.right<=innerWidth+1 && r.bottom<=innerHeight+1 && n.scrollHeight<=n.clientHeight+1;
    });
    assert(visible);
    await pet.keyboard.press('Escape');
    await card.waitFor({state:'hidden'});
    await pet.evaluate(()=>document.activeElement.blur());
    const care=await pet.evaluate(()=>{
      let now=Date.now(),saved;
      const model=()=>PetAffect.create({now:()=>now,random:()=>.9,save:data=>saved=data});
      const animal=model();
      animal.restore({score:56,changedAt:now,satiety:75,fatigue:81,fatigueAt:now});
      const pace=animal.movement().pace;
      animal.exert('wand');
      const stop=animal.pauseReason('wand');
      animal.sleeping(true);now+=30000;
      const next=model();next.restore(saved);
      const rested=next.get().fatigue,ready=next.pauseReason('wand')===null && next.movement().pace>pace;
      next.restore({score:28,changedAt:now,satiety:0});
      const empty=next.pauseReason('walk'),meal=next.feed();
      return {stop,rested,ready,empty,meal,food:next.get().satiety,score:next.get().score};
    });
    assert.deepEqual(care,{stop:'fatigue',rested:72,ready:true,empty:'hunger',meal:true,food:50,score:40});
    console.log('Verified visible care card, post-nap recovery and hunger relief.');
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
    {
      await pet.locator('#pet').click({button:'right'});
      await pet.locator('.mk[data-id=more] .hit').click();
      await pet.locator('.it[data-id=set]').click();
      const settings=await windowFor('settings');
      await require('./automatic.cjs')({instance,settings,file,windowFor});
      await settings.locator('nav [data-page=sys]').click();
      const reporting=settings.locator('#error-reports');
      await settings.locator('#report-note').filter({hasText:'已关闭'}).waitFor();
      assert(!await reporting.isChecked());
      assert.notEqual(JSON.parse(fs.readFileSync(file,'utf8')).errorReports,true);
      // Keep even the artificial opt-in inside this disposable runner.
      await instance.evaluate(({session})=>session.fromPartition('xiaohei-incidents').webRequest.onBeforeRequest(
        {urls:['<all_urls>']},(_details,respond)=>respond({cancel:true})));
      await reporting.click();
      await settings.locator('#report-note').filter({hasText:'已发送 0 条'}).waitFor();
      assert.equal(JSON.parse(fs.readFileSync(file,'utf8')).errorReports,true);
      await reporting.click();
      await settings.locator('#report-note').filter({hasText:'已关闭'}).waitFor();
      assert.equal(JSON.parse(fs.readFileSync(file,'utf8')).errorReports,false);
      console.log('Reporting disabled on first run, saved only after opt-in and disabled again with transport blocked.');
      await settings.locator('nav [data-page=sound]').click();
      await settings.locator('#sample').evaluate(el=>{el.muted=true;});
      await settings.locator('#sound').check();
      await settings.locator('#preview').click();
      await settings.waitForFunction(()=>{
        const el=document.querySelector('#sample');
        return el.muted && el.readyState>=2 && el.currentTime>0 && el.currentSrc.endsWith('/cat_meow.m4a');
      },null,{timeout:5000});
      console.log('Local sound preview advanced in the installed settings window.');
      const chooser=settings.locator('#music-mode');
      assert.equal(await chooser.inputValue(),'players');
      await chooser.selectOption('off');
      await pet.waitForFunction(()=>prefs.musicMode==='off');
      await pet.waitForFunction(()=>pose==='rest' && !pendingMotion && !Menu2.isOpen(),null,{timeout:30000});
      await settings.locator('#music-preview').click();
      await pet.locator('#pet[data-listening]').waitFor({timeout:9000});
      await pet.locator('#pet[data-listening]').waitFor({state:'hidden',timeout:12000});
      await chooser.selectOption('web');
      await pet.waitForFunction(()=>prefs.musicMode==='web');
      await chooser.selectOption('all');
      await pet.waitForFunction(()=>prefs.musicMode==='all');
      assert.match(await settings.locator('#music-note').innerText(),/网页.*游戏/);
      await chooser.selectOption('players');
      await pet.waitForFunction(()=>prefs.musicMode==='players');
      console.log('Saved all listening modes and verified the silent preview from the installed settings window.');
      if(process.env.PET_PUBLISHED==='true'){
        await settings.locator('nav [data-page=about]').click();
        if(upgrade)assert.equal(await settings.locator('#update-auto').isChecked(),false);
        await settings.locator('#update-action').click();
        await settings.locator('#update-status').filter({hasText:'已是最新版本'}).waitFor({timeout:35000});
        console.log('The installed application reached the live update service and reported current.');
      }
    }
    assert(await instance.evaluate(({globalShortcut})=>globalShortcut.isRegistered('Ctrl+Alt+T')));
    const helper=path.join(path.dirname(exe),'resources','app','Selection.exe');
    const run=require('node:util').promisify(require('node:child_process').execFile);
    const args=['-NoLogo','-NoProfile','-NonInteractive','-STA','-File',
      path.join(__dirname,'translation.ps1'),'-Helper',helper];
    const {stdout}=await run('powershell.exe',args,{timeout:45000,windowsHide:false});
    console.log(stdout.trim());
    const translator=await windowFor('translate');
    await translator.locator('#output').filter({hasText:'中午'}).waitFor({timeout:25000});
    assert.equal(await translator.locator('#source').inputValue(),'Please send me the document before noon.');
    await translator.locator('#source').fill('明天会下雨吗？');
    await translator.locator('#source').press('Enter');
    await translator.locator('#output').filter({hasText:/rain/i}).waitFor({timeout:25000});
    await translator.locator('#copy').click();
    await translator.locator('#state').filter({hasText:'已复制译文'}).waitFor();
    assert.equal(await instance.evaluate(({clipboard})=>clipboard.readText()),await translator.locator('#output').innerText());
    await translator.getByRole('button',{name:'自动划词设置'}).click();
    const opened=await windowFor('settings');
    const toggle=opened.locator('#auto-selection');
    await toggle.waitFor({state:'visible'});
    assert(!await toggle.isChecked() && await toggle.isEnabled());
    assert.equal(await opened.locator('body').getAttribute('data-page'),'notes');
    assert.equal(await instance.evaluate(({BrowserWindow})=>BrowserWindow.getFocusedWindow()?.webContents.getURL().endsWith('/settings.html')),true);
    console.log('Automatic selection settings link brought the switch into focus without enabling it.');
    await instance.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows().find(
      w=>w.webContents.getURL().endsWith('/translate.html')).focus());
    await translator.waitForFunction(()=>document.hasFocus());
    // The renderer closes on keydown. Send the complete keystroke from
    // Windows so keyup does not depend on the lifetime of the closed page.
    const translatorHandle=await instance.evaluate(({BrowserWindow})=>{
      const win=BrowserWindow.getFocusedWindow();
      if(!win?.webContents.getURL().endsWith('/translate.html'))throw Error('Translator lost focus');
      return win.getNativeWindowHandle().readBigUInt64LE().toString();
    });
    const [,dismiss]=await Promise.all([translator.waitForEvent('close'),
      run('pwsh.exe',['-NoProfile','-NonInteractive','-File',path.join(__dirname,'press.ps1'),
        '-ExpectedWindow',translatorHandle,'-Dismiss'],{windowsHide:true,timeout:10000})]);
    console.log(dismiss.stdout.trim());
    assert(translator.isClosed() && !pet.isClosed());
    assert(await instance.evaluate(({BrowserWindow})=>!BrowserWindow.getAllWindows().some(
      win=>win.webContents.getURL().endsWith('/translate.html'))));
    assert(!fs.readFileSync(file,'utf8').includes('Please send me'));
    console.log('Global hotkey, native selection, both offline directions, explicit copy and close passed.');
    const before=read().journalItems;
    const clipboardBefore=await instance.evaluate(({clipboard})=>clipboard.readText());
    await opened.locator('[data-command=journal]').click();
    const notebook=await windowFor('journal'),field=notebook.locator('#journal-text');
    if(upgrade)await field.filter({hasText:note.text}).waitFor();
    await field.focus();
    if(!upgrade){
      await notebook.keyboard.press('Control+a');
      await notebook.keyboard.insertText(note.text);
    }
    await notebook.keyboard.press('Control+a');
    await notebook.locator('#plan-event').click();
    const calendar=await windowFor('planner');
    await calendar.locator('#suggest').filter({hasText:'16:30'}).click();
    assert.equal(await calendar.locator('#start').inputValue(),'15:00');
    assert.equal(await calendar.locator('#end').inputValue(),'16:30');
    await calendar.locator('#suggest').filter({hasText:'标题只留'}).click();
    assert.equal(await calendar.locator('#subject').inputValue(),'读书会');
    await calendar.locator('#repeat').selectOption('weekly');
    await calendar.locator('#repeat-count').fill('5');
    await calendar.locator('#save-entry').filter({hasText:'保存 5 项'}).click();
    await calendar.locator('#editor').waitFor({state:'hidden'});
    const savedCount=async count=>{
      for(let attempt=0;attempt<80;attempt++){
        const entries=read().journalItems;
        if(entries.length===count)return entries;
        await pause(40);
      }
      throw Error('The expected agenda was not saved');
    };
    const created=(await savedCount(before.length+5)).slice(before.length);
    assert.equal(new Set(created.map(n=>n.id)).size,5);
    assert(created.every(n=>n.text==='读书会' && n.end-n.at===5400000));
    await calendar.locator('#seven-days').click();
    assert.equal(await calendar.locator('#list li').filter({hasText:'读书会'}).count(),1);
    await calendar.keyboard.press('Control+f');
    assert.equal(await calendar.evaluate(()=>document.activeElement.id),'calendar-search');
    await calendar.keyboard.insertText('读书会');
    assert.equal(await calendar.locator('#list li').count(),5);
    const pickMeetings=async()=>{
      await calendar.locator('#multi').click();
      await calendar.locator('#pick-all').click();
      assert.equal(await calendar.locator('#bulk-list input:checked').count(),5);
    };
    const tomorrow=ms=>{
      const d=new Date(ms);
      d.setDate(d.getDate()+1);
      return d.getTime();
    };
    const moved=created.map(n=>({...n,at:tomorrow(n.at),end:tomorrow(n.end)}));
    await pickMeetings();
    await calendar.locator('#bulk-move').click();
    assert.equal(await calendar.locator('#bulk-list .changed-date').count(),5);
    await calendar.locator('#apply-bulk').filter({hasText:'改期 5 项'}).click();
    await calendar.locator('#notice').filter({hasText:'5 项已改期'}).waitFor();
    assert.deepEqual(read().journalItems,[...before,...moved]);
    await calendar.locator('#undo').click();
    await calendar.locator('#sync').filter({hasText:'保存中'}).waitFor({state:'hidden'});
    assert.deepEqual(read().journalItems,[...before,...created]);
    await pickMeetings();
    await calendar.locator('#bulk-delete').click();
    await calendar.locator('#apply-bulk').filter({hasText:'删除 5 项'}).click();
    assert.deepEqual(await savedCount(before.length),before);
    assert.equal(await field.textContent(),note.text);
    assert.equal(await instance.evaluate(({clipboard})=>clipboard.readText()),clipboardBefore);
    console.log('Verified notebook selection, time range, five saved weekly meetings, seven days, search, five moved meetings, exact bulk undo, bulk deletion and unchanged clipboard.');
    assert.deepEqual(errors,[]);
    console.log('Keyboard navigation and dismissal passed.');
  }finally{await instance.close();}
  if(upgrade)verifyProfile(file,process.env.PET_VERSION);
}
test().catch(e=>{console.error(e);process.exitCode=1;});
