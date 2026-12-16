import { chromium } from 'playwright';
import assert from 'node:assert/strict';

const ROOT='http://127.0.0.1:4173/tuongai/index.html';
function fixtureSDK(ROLE) {
  const person={
    id:'00000000-0000-4000-8000-000000000099',
    email:'fixture@example.test',full_name:'Tài khoản kiểm thử',
    school:'Trường thử nghiệm',subject:'Toán',role:ROLE==='manager'?'teacher':ROLE,
    status:'active',must_change:false,
  };
  const query=(table)=>{
    const q={
      select(){return q},eq(){return q},in(){return q},
      order(){return q},limit(){return q},
      async maybeSingle(){return {data:table==='profiles'?person:null,error:null}},
      async single(){return {data:table==='profiles'?person:null,error:null}},
      async range(){
        const rows={
          profiles:[person],
          boards: ROLE==='admin' ? [
            {id:'a',name:'Bảng A',school:'Trường B',owner:person.id},
            {id:'b',name:'Bảng B',school:'Trường A',owner:person.id},
            {id:'c',name:'Bảng rời',school:'Trường A',owner:person.id}
          ]:[],
          posts: ROLE==='admin'?[
            {id:'p1',board_id:'a',by:'hs'},
            {id:'p2',board_id:'b',by:'hs',ai:{score:5}},
            {id:'p3',board_id:'c',by:'hs',teacher:{score:0}},
          ]:[]
        };
        return {data:rows[table]||[],error:null};
      },
      then(resolve){resolve({data:[],error:null})},
    };
    return q;
  };
  const channel=()=>({
    on(){return this},subscribe(){return this},
    track:async()=>({}),untrack:async()=>({}),
  });
  const db={
    auth:{
      getSession:async()=>({data:{session:{access_token:'fixture-token'}}}),
      getUser:async()=>({data:{user:{id:person.id}}}),
      signOut:async()=>({error:null}),
    },
    from:query,channel,removeChannel:()=>{},
    rpc:async(name)=>({data:name==='site_public_metrics'?
      {users:0,units:0,visits:0}:0,error:null}),
    storage:{from:()=>({
      download:async()=>({data:null,error:new Error('No fixture avatar')}),
      createSignedUrl:async()=>({data:null,error:new Error('No fixture avatar')}),
      createSignedUrls:async()=>({data:[],error:null}),
    })},
  };
  window.supabase={createClient:()=>db};
}
function setupNetwork(page,role){
  return Promise.all([
    page.route('**/npm/@supabase/supabase-js@2.45.4/dist/umd/supabase.js',route=>
      route.fulfill({status:200,contentType:'application/javascript',
        body:'('+fixtureSDK.toString()+')('+JSON.stringify(role)+');'})),
    page.route('https://vnxffqpszykkjueawtfr.supabase.co/functions/v1/tuongai',async route=>{
      const body=JSON.parse(route.request().postData()||'{}');
      let output={};
      if(body.action==='school_manager'&&body.operation==='overview'){
        const schools=[{id:'s1',name:'Trường A',code:'AAA',status:'active',policy:{}},
          {id:'s2',name:'Trường B',code:'BBB',status:'active',policy:{agentReview:false}}];
        const links=[{schoolId:'s1',boardId:'a',name:'Bảng A',submissions:1,reviewed:0},
          {schoolId:'s2',boardId:'b',name:'Bảng B',submissions:1,reviewed:0}];
        output={platformAdmin:role==='admin',schools:role==='admin'?schools:schools.slice(0,1),
          members:role==='admin'?[]:[{schoolId:'s1',userId:'00000000-0000-4000-8000-000000000099',
            memberRole:role,full_name:'Giáo viên thử',status:'active'}],
          boards:role==='admin'?links:role==='manager'?links.slice(0,1):[],
          audit:[],availableTeachers:[],availableBoards:[],
          directory:role==='admin'?[{
            key:'TH&THCS NA RI 1',name:'Trường TH&THCS Na Rì 1',
            variants:['Trường TH&THCS Na Rì 1'],teacherIds:[],boardIds:[],
            readyBoardIds:[],reviewBoardIds:[],schoolId:null
          }]:[]};
      }else if(body.action==='admin_list'){
        output={members:[],auto_approve:false};
      }else if(body.action==='ai_status'){
        output={ready:false,model:'gemini-flash-latest'};
      }else if(body.action==='agent_review_queue'){
        output={items:[],counts:{},aiReady:false};
      }
      await route.fulfill({status:200,contentType:'application/json',
        body:JSON.stringify(output)});
    }),
  ]);
}
async function app(page,role){
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  await setupNetwork(page,role);
  await page.goto(ROOT,{waitUntil:'domcontentloaded',timeout:30000});
  await page.locator('#app').waitFor({state:'visible',timeout:15000});
  await page.locator('#view .hero, #view .adm-header').first().waitFor({state:'visible',timeout:15000});
  assert.deepEqual(errors,[],'JavaScript runtime errors '+role+': '+errors.join(';\n'));
  return errors;
}
const tab=(page,name)=>page.locator('.hub-tabs').getByRole('button',{name,exact:true}).click();
const scope=page=>page.getByRole('combobox',{name:'Phạm vi quản lý'});
const counts=async page=>page.locator('.hub-stats strong').allTextContents();
const browser=await chromium.launch({headless:true});
try{
  for(const [name,width,height] of [
    ['Android 360px',360,740],['Android 390px',390,844],
    ['Android tablet 768px',768,1024],['Desktop 1366px',1366,850],
  ]){
    const page=await browser.newPage({viewport:{width,height},isMobile:false,
      deviceScaleFactor:width<500?2:1});
    const errors=await app(page,'admin');
    const home=scope(page);
    await home.waitFor();
    assert.equal(await home.inputValue(),'');
    assert.deepEqual(await counts(page),['2','0','3','1','1','1']);
    let bounds=null;
    for(let attempt=0;attempt<5&&!bounds;attempt++){
      await home.waitFor({state:'visible',timeout:5000});
      bounds=await home.boundingBox();
    }
    assert.ok(bounds&&bounds.width>100&&bounds.height>=38,
      'Admin CTA too small on '+name+': '+JSON.stringify(bounds));
    const widthInfo=await page.evaluate(()=>{
      const bad=[...document.querySelectorAll('body *')].filter(e=>{
        const r=e.getBoundingClientRect(),style=getComputedStyle(e);
        return r.right>innerWidth+5 && r.width>0 && style.position!=='fixed' &&
          style.visibility!=='hidden';
      }).slice(0,14).map(e=>{
        const r=e.getBoundingClientRect();
        return {tag:e.tagName,cls:String(e.className||'').slice(0,90),
          text:(e.textContent||'').slice(0,36),left:Math.round(r.left),
          right:Math.round(r.right),width:Math.round(r.width)};
      });
      return {window:innerWidth,scrollWidth:document.documentElement.scrollWidth,offenders:bad};
    });
    assert.ok(widthInfo.scrollWidth<=widthInfo.window+4,
      'Horizontal overflow '+name+' '+JSON.stringify(widthInfo));
    await tab(page,'Trường học');
    await page.locator('#sm-show-create').waitFor();
    assert.equal(await page.getByRole('dialog',{name:/SchoolManager/}).count(),0);
    await page.locator('.hub-more summary').first().click();
    await page.locator('#sm-live-directory').waitFor();
    await tab(page,'Giáo viên');
    await page.locator('#mb-list').waitFor();
    await home.selectOption('s1');
    assert.equal(await page.locator('#mb-list').count(),0);
    await page.locator('#sm-add-member').waitFor();
    assert.deepEqual(await counts(page),['1','0','1','1','0','0']);
    await tab(page,'Bảng học tập');
    await page.locator('#adm-results [data-admin-id="a"]').waitFor();
    assert.equal(await page.locator('#adm-results [data-admin-id="b"]').count(),0);
    await home.selectOption('s2');
    assert.deepEqual(await counts(page),['1','0','1','0','1','0']);
    await tab(page,'Cài đặt');
    assert.equal(await page.locator('[data-sm-agent="agentReview"]').isChecked(),false);
    assert.equal(await page.locator('#hub-body [data-act="ai-settings"]').count(),0);
    await home.selectOption('none');
    assert.deepEqual(await counts(page),['0','0','1','0','0','1']);
    await tab(page,'Báo cáo');
    assert.match(await page.locator('#hub-body').innerText(),/Bảng rời/);
    await home.selectOption('');
    assert.deepEqual(await counts(page),['2','0','3','1','1','1']);
    assert.deepEqual(errors,[]);
    console.log('PASS scoped admin console',name);
    await page.close();
  }
  for(const role of ['teacher','manager']){
    const page=await browser.newPage({viewport:{width:390,height:844},deviceScaleFactor:2});
    const errors=await app(page,role);
    assert.equal(await page.locator('.admin-console').count(),0);
    await page.locator('#side [data-act="school-manager"]').click();
    await scope(page).waitFor();
    assert.equal(await scope(page).locator('option').count(),1);
    assert.equal(await scope(page).inputValue(),'s1');
    await tab(page,'Cài đặt');
    assert.equal(await page.locator('#sm-save-policy').count(),role==='manager'?1:0);
    assert.equal(await page.locator('#hub-body [data-act="ai-settings"]').count(),0);
    if(role==='manager'){
      await tab(page,'Giáo viên');
      await page.locator('#sm-add-member').waitFor();
      assert.equal(await page.locator('#sm-member-role,[data-sm-role]').count(),0);
    }else assert.equal(await page.locator('.hub-stats').count(),0);
    assert.deepEqual(errors,[]);
    await page.close();
  }
}finally{
  await browser.close();
}
console.log('ADMIN CENTER ANDROID TESTS PASS');
