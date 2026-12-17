import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {readFileSync} from 'node:fs';
import {runInNewContext,Script} from 'node:vm';
const require=createRequire(import.meta.url);
const {dataset,profiles,rosterRows,scoreOf,navigation,handles}=require('../learning-hub.js');
const env={window:{}};
runInNewContext(readFileSync(new URL('../class-report.js',import.meta.url),'utf8'),env);
const b={id:'a',name:'Lớp 6A',ownerAcc:'teacher',assignment:{maxScore:10}};
const mk=(id,teacher,extra)=>({id,by:'hs',boardId:'a',studentName:'Cùng tên',createdAt:1000,teacher,...extra});
const works=[
  mk('zero',{approvedAt:100,score:0}),
  mk('draft',{score:9},{ai:{diem:10}}),
  mk('camera',{postType:'student_work',approvedAt:100,score:8},{by:'gv'}),
  mk('notice',{postType:'announcement'},{by:'gv'}),
  mk('new',null),
  mk('other',null,{boardId:'b'})
];
const context=()=>({
 ME:()=>({role:'gv'}),S:{posts:new Map(works.map(p=>[p.id,p])),view:{tab:'grading'}},
 boards:[b,{id:'b',ownerAcc:'someone-else'},...['archived','trashed','demo'].map(k=>({...b,id:k,[k]:true}))],
 canManage:x=>x.ownerAcc==='teacher',isTeacherAnnouncement:p=>p.teacher?.postType==='announcement',
 status:p=>p.teacher?.approvedAt?'duyet':p.ai?'ai':'cho'
});
test('Five modules in order and different school / class destinations by role',()=>{
 for(const admin of [false,true]){
  const html=navigation(admin,()=>''),names=['Quản trị','Lớp học','Chấm bài','Học sinh','Báo cáo'];
  const order=names.map(n=>html.indexOf('>'+n+'<'));
  assert.ok(order[0]>0);assert.deepEqual(order,[...order].sort((a,b)=>a-b));
  assert.ok(html.includes(admin?'data-tab="teaching"':'data-tab="school"'));
 }
 assert.equal(handles('learners'),true);
 assert.equal(handles('mywork'),false);
});
test('No private teaching data for students or guests, even with a populated cache',()=>{
 const c=context();
 c.S.guest={id:'guest'};assert.deepEqual(dataset(c),[]);
 c.S.guest=null;c.ME=()=>({role:'hs'});assert.deepEqual(dataset(c),[]);
 c.ME=()=>null;assert.deepEqual(dataset(c),[]);
});
test('Inactive, foreign and sample boards and announcements are excluded',()=>{
 const a=dataset(context());assert.deepEqual(a.map(r=>r.b.id),['a']);
 assert.deepEqual(a[0].works.map(w=>w.p.id),['zero','draft','camera','new']);
 assert.deepEqual([a[0].waiting,a[0].draft,a[0].approved],[1,1,2]);
});
test('Draft, missing approval, malformed date and out-of-range marks never contribute',()=>{
 assert.equal(scoreOf(works[0],b),0);
 for(const teacher of [{score:7},{approvedAt:'bad',score:8},{approvedAt:10,score:11},{approvedAt:1,score:-1},{score:'7',approvedAt:3}]){
  assert.equal(scoreOf({teacher},b),null);
 }
});
test('ClassReport matches the overview for confirmed teacher captures and self-submissions',()=>{
 const c=context();c.S.view.tab='reports';
 const overview=dataset(c)[0], report=env.window.TuongAiClassReport.build(works,b);
 assert.equal(report.summary.submitted,overview.works.length);
 assert.equal(report.summary.reviewed,overview.approved);
 assert.equal(report.summary.avgScore10,4);
});
test('Never merge duplicate names or unverified posts',()=>{
 const d={students:[{name:'Cùng tên',id:'st1'},{name:'Cùng tên',id:'st2'}],links:{zero:'st1',camera:'st2',new:'missing'}};
 const all=dataset(context())[0].works;
 const r=profiles(all,d);
 assert.deepEqual(r.students.map(s=>s.works.map(w=>w.p.id)),[['zero'],['camera']]);
 assert.equal(r.unlinked.length,2);
 assert.equal(profiles(all,null).unlinked.length,4);
});
test('Roster paste accepts Excel columns and rejects conflicting or invalid identifiers',()=>{
 assert.deepEqual(rosterRows('hs-01\tNguyễn An\r\nHS.2;Đỗ Phương',[]),[{name:'Nguyễn An',code:'HS-01'},{name:'Đỗ Phương',code:'HS.2'}]);
 for(const bad of ['','a b,An','a,An\na,Lan','abc\t','a,b,c',Array.from({length:251},(_,i)=>i+',HS').join('\n')])assert.throws(()=>rosterRows(bad,[]));
 assert.throws(()=>rosterRows('hs1,An',[{code:'HS1',name:'Mai'}]));
});
test('Main document compiles and includes learning RPC under authenticated Supabase client',()=>{
 const html=readFileSync(new URL('../index.html',import.meta.url),'utf8');
 for(const [,source] of html.matchAll(/<script>([\s\S]*?)<\/script>/g))new Script(source);
 assert.match(html,/CAP\.sb\.rpc\('learning_v1'/);
 assert.match(html,/isGV\(\) && !S\.guest && window\.TuongAiLearning/);
});
