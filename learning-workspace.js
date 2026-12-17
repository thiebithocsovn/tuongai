/* Domain rules. Roster links affect reporting only, never authorization or delivery. */
(function (host) {
'use strict';
const work = p => !!p && (p.by === 'hs' || (p.by === 'gv' && p.teacher?.postType === 'student_work'));
const score = (p,max=10) => {
  const t=p?.teacher, v=t?.score;
  return work(p) && (typeof t?.approvedAt==='number'?t.approvedAt>0:Date.parse(t?.approvedAt)>0) && Number.isFinite(v) && v>=0 && v<=Number(max) ? v : null;
};
const vnDay = d => new Date(+d + 7*3600000).toISOString().slice(0,10);
const vnWeek = d => {
  const date=new Date(vnDay(d)+'T00:00:00Z');
  date.setUTCDate(date.getUTCDate()-(date.getUTCDay()+6)%7);
  return date.toISOString().slice(0,10);
};
function identity(p){
  if (p.verifiedId) return 'roster:'+p.verifiedId;
  // Do not equate a shared browser or a matching name with a person.
  return 'unverified:'+p.id;
}
function parseRoster(raw){
  const ids=new Set();
  const rows=raw.trim().split(/\r?\n/).filter(s=>s.trim()).map((s,i)=>{
    const m=s.trim().match(/^([a-zA-Z0-9._-]{1,40})[\t ,;]+(.+)$/);
    if (!m || !m[2].trim() || m[2].trim().length>120) throw Error('Kiểm tra mã và họ tên ở dòng '+(i+1)+'.');
    const code=m[1].toUpperCase();
    if(ids.has(code)) throw Error('Mã '+code+' xuất hiện hai lần.');
    ids.add(code);
    return {code,name:m[2].trim().normalize('NFC')};
  });
  if (!rows.length || rows.length>250) throw Error('Nhập từ 1 đến 250 học sinh mỗi lần.');
  return rows;
}
function create(d) {
  const {S,CAP,esc,ic,canManage,postsOf,getBoard,getPost,openModal,openDetail,toast,renderSoon,fetchAllRows,rowToPost,acctChip}=d;
  const cache=new Map(),loading=new Map();
  let generation=0;
  function reset(){generation++;cache.clear();loading.clear()}
  const active=(b,g)=>g===generation && !S.guest && canManage(getBoard(b.id)) && b.ownerAcc===getBoard(b.id)?.ownerAcc;
  async function roster(b,op='read',args={}) {
    const g=generation;
    if(!active(b,g)||b.trashed) throw Error('Cần mở đúng bảng đang quản lý.');
    const {data,error}=await CAP.sb.rpc('learning_v1',{p_board:b.id,p_op:op,p_args:args});
    if(!active(b,g)) throw Error('Phiên đã thay đổi.');
    if(error||!data) throw Error(error?.message||'Chưa lấy được hồ sơ lớp.');
    const students=new Map(data.students.map(x=>[x.id,x]));
    cache.set(b.id,{...data,students,owner:b.ownerAcc});
    return cache.get(b.id);
  }
  function enrich(p){
    const r=cache.get(p.boardId);
    if(!r||r.owner!==p.ownerAcc||S.guest)return p;
    const st=r.students.get(r.links[p.id]);
    return !st ? p : {...p,verifiedId:st.id,verifiedCode:st.code,studentName:st.name,studentClass:r.label};
  }
  const works=b=>postsOf(b.id).filter(work).map(enrich);
  async function loadBoard(b) {
    if(!canManage(b)||S.guest||b.demo)return;
    if(loading.has(b.id))return loading.get(b.id);
    const g=generation;
    const promise=(async()=>{
      const before=new Map(postsOf(b.id).map(p=>[p.id,p]));
      if(![...before.values()].some(p=>p.partial))return;
      const result=await fetchAllRows(()=>CAP.sb.from('posts').select('*').eq('board_id',b.id).order('id'));
      if(result.error) throw Error('Không tải được bài trong bảng. Hãy thử lại.');
      if(!active(b,g))throw Error('Phiên đã thay đổi.');
      const found=new Set();
      for(const row of result.data){
        found.add(row.id);
        if(getPost(row.id)===before.get(row.id))S.posts.set(row.id,rowToPost(row));
      }
      for(const [id,p] of before)if(!found.has(id)&&getPost(id)===p)S.posts.delete(id);
    })();
    loading.set(b.id,promise);
    try{await promise}finally{if(loading.get(b.id)===promise)loading.delete(b.id)}
  }
  async function prepare(b,withRoster=false) {
    try{
      if(!b||S.guest||b.demo)return true;
      if(!canManage(b))return false;
      const g=generation;
      await loadBoard(b);
      if(withRoster)await roster(b);
      return active(b,g);
    }catch(e){toast(e.message);return false}
  }
  async function indexPosts(sb,compact) {
    const full=()=>fetchAllRows(()=>sb.from('posts').select('*').order('created_at',{ascending:false}).order('id',{ascending:false}));
    if(!compact)return full();
    const index=await fetchAllRows(()=>sb.rpc('learning_index_v1').order('id'));
    if(index.error)return full();
    const jobs=index.data.filter(p=>p.needs_job).map(p=>p.id);
    const loaded=new Map();
    for(let i=0;i<jobs.length;i+=100){
      const r=await sb.from('posts').select('*').in('id',jobs.slice(i,i+100));
      if(r.error)return full();
      for(const row of r.data)loaded.set(row.id,row);
    }
    return {data:index.data.map(p=>loaded.get(p.id)||{...p,partial:true})};
  }
  const yearNow=()=>{const day=vnDay(new Date());return Number(day.slice(0,4))-(Number(day.slice(5,7))<8?1:0)};
  const button=(name,act,id,primary=false)=>'<button class="btn btn-sm '+(primary?'btn-brand':'btn-soft')+'" data-act="'+act+'" data-id="'+esc(id)+'">'+name+'</button>';
  function render(tab) {
    const labels={today:'Trang chủ',marking:'Chấm bài',people:'Hồ sơ học sinh',reports:'Báo cáo'};
    const boards=d.visibleBoards('mine').filter(canManage);
    const byId=new Map(boards.map(b=>[b.id,[]]));
    for(const p of S.posts.values())if(work(p))byId.get(p.boardId)?.push(p);
    const items=boards.map(b=>{
      const ps=byId.get(b.id);
      const ok=ps.filter(p=>score(p,b.assignment?.maxScore||10)!==null);
      const avg=ok.length?ok.reduce((n,p)=>n+score(p,b.assignment?.maxScore||10),0)/ok.length/(b.assignment?.maxScore||10)*10:null;
      return {b,count:ps.length,approved:ok.length,left:ps.length-ok.length,avg};
    });
    const pending=items.reduce((n,x)=>n+x.left,0), approved=items.reduce((n,x)=>n+x.approved,0);
    const first=tab==='today',grading=tab==='marking'||first;
    if(grading)items.sort((a,b)=>b.left-a.left);
    const visible=items.filter(x=>(!grading||x.left>0) && [x.b.name,x.b.grade,x.b.subject,x.b.school].join(' ').toLocaleLowerCase('vi').includes((S.view.q||'').trim().toLocaleLowerCase('vi')));
    const status=first?'Việc cần làm':tab==='people'?'Danh sách và tiến bộ theo lớp':tab==='reports'?'Kết quả đã duyệt':'Bài đang chờ giáo viên';
    const row=({b,count,approved,left,avg})=>{
      const sub=[b.grade,b.subject,b.school].filter(Boolean).join(' · ');
      const actions=grading?button('Chấm tiếp','learn-next',b.id,true)+button('Danh sách','review',b.id)
        :tab==='people'?button('Hồ sơ','learn-roster',b.id,true)+button('Lịch nộp','progress',b.id)+button('Kỹ năng','progress-tracker',b.id)
        :button('Xem báo cáo','class-report',b.id,true)+button('Xuất điểm','export',b.id);
      return '<article class="lw-row"><div><button class="lw-link" data-act="open-board" data-id="'+esc(b.id)+'">'+esc(b.name)+'</button><small>'+esc(sub||'Chưa ghi lớp')+'</small></div><div class="lw-value">'+(grading?left+' chờ duyệt':tab==='reports'?(avg===null?'Chưa có điểm':'TB '+avg.toLocaleString('vi-VN',{maximumFractionDigits:2})+'/10'):count+' bài làm')+'<small>'+approved+'/'+count+' đã duyệt</small></div><div class="lw-actions">'+actions+'</div></article>';
    };
    const stat=(label,n,k)=>'<button data-act="tab" data-tab="'+k+'"><strong>'+n+'</strong><span>'+label+'</span></button>';
    document.querySelector('#view').innerHTML='<div class="crumbs"><nav><span>Giáo viên</span><span>/</span><span class="cur">'+labels[tab]+'</span></nav><div class="crumbs-r">'+acctChip()+'</div></div>'+
      '<div class="lw-home"><header><h1>'+labels[tab]+'</h1>'+(grading?button('Hàng chờ AI','agent-queue',''):button('Mở lớp học','learn-classes',''))+'</header>'+
      (first?'<section class="lw-stats">'+stat('Bảng đang dùng',boards.length,'mine')+stat('Bài chờ duyệt',pending,'marking')+stat('Bài đã duyệt',approved,'reports')+'</section>':'')+
      '<section class="lw-sheet"><header><h2>'+status+'</h2>'+(!first?'<input type="search" id="lw-search" class="inp" placeholder="Tìm lớp, môn, bảng…" aria-label="Tìm lớp, môn, bảng" value="'+esc(S.view.q)+'">':'')+'</header>'+
      (visible.length?visible.map(row).join(''):'<div class="lw-empty">'+ic('check')+'<h3>'+(!boards.length?'Bắt đầu với lớp đầu tiên':S.view.q?'Không có lớp phù hợp':'Đã xử lý hết bài chờ')+'</h3>'+(boards.length?button('Mở lớp học','learn-classes',''):button('Tạo bảng','new-board','',true))+'</div>')+
      '</section></div>';
    const input=document.getElementById('lw-search');
    if(input)input.oninput=()=>{S.view.q=input.value;renderSoon()};
  }
  async function showRoster(b) {
    if(!await prepare(b,true))return;
    const modal=openModal({title:'Hồ sơ học sinh · '+b.name,wide:true,body:'<div class="modal-b lw-roster"></div>'});
    const root=modal.el.querySelector('.lw-roster');
    let selected='',query='',busy=false;
    function draw(){
      const r=cache.get(b.id);if(!r||!modal.el.isConnected)return;
      const members=[...r.students.values()],ps=postsOf(b.id).filter(work);
      const byId=new Map(members.map(x=>[x.id,[]])),unverified=[];
      for(const p of ps)(byId.get(r.links[p.id])||unverified).push(p);
      const year=r.year||yearNow(),label=r.label||b.grade||'';
      const opts=members.map(x=>'<option value="'+esc(x.id)+'">'+esc(x.code+' · '+x.name)+'</option>').join('');
      const max=b.assignment?.maxScore||10;
      const list=ps.filter(p=>selected==='?'?!byId.has(r.links[p.id]):!selected||r.links[p.id]===selected).filter(p=>[p.studentName,enrich(p).studentName,enrich(p).verifiedCode].join(' ').toLocaleLowerCase('vi').includes(query.toLocaleLowerCase('vi')));
      const cards=members.map(x=>{
        const posts=byId.get(x.id),grades=posts.map(p=>score(p,max)).filter(n=>n!=null);
        return '<button data-student="'+esc(x.id)+'" aria-pressed="'+(selected===x.id)+'"><b>'+esc(x.name)+'</b><small>'+esc(x.code)+' · '+posts.length+' bài · '+(grades.length?'TB '+(grades.reduce((a,v)=>a+v,0)/grades.length).toLocaleString('vi-VN',{maximumFractionDigits:2})+'/'+esc(max):'Chưa có điểm')+'</small></button>';
      }).join('');
      root.innerHTML='<div class="lw-info">'+esc(r.school?'Mã học sinh dùng chung trong trường.':'Bảng chưa liên kết trường. Mã học sinh thuộc phạm vi giáo viên.')+' Ghép hồ sơ chỉ dùng để thống kê, không thay đổi quyền xem điểm.</div>'+
      '<details '+(!r.classId?'open':'')+'><summary>'+esc(r.classId?r.label+' · '+year+'–'+(year+1)+' · '+members.length+' học sinh':'Chọn lớp và năm học')+'</summary>'+
      '<form data-kind="class" class="lw-actions"><label>Lớp<input class="inp" name="label" required maxlength="80" value="'+esc(label)+'" placeholder="8A"></label><label>Năm bắt đầu<input class="inp" name="year" required type="number" min="2000" max="2100" value="'+year+'"></label><button class="btn btn-brand">Lưu lớp</button></form></details>'+
      (r.classId?'<details '+(!members.length?'open':'')+'><summary>Thêm học sinh từ danh sách lớp</summary><form data-kind="roster"><label>Mỗi dòng gồm mã và họ tên. Có thể dán hai cột từ Excel.<textarea name="rows" class="inp" rows="4" required placeholder="HS001    Nguyễn Văn An"></textarea></label><button class="btn btn-brand">Thêm vào lớp</button></form></details>':'')+
      '<p role="status" class="form-err"></p><div class="lw-columns"><div class="lw-list"><button data-student="" aria-pressed="'+(!selected)+'">Tất cả bài ('+ps.length+')</button><button data-student="?" aria-pressed="'+(selected==='?')+'">Chưa ghép ('+unverified.length+')</button>'+cards+'</div><div><input class="inp" aria-label="Tìm bài" id="lw-find" placeholder="Tìm theo tên hoặc mã" value="'+esc(query)+'">'+
      '<div class="lw-items">'+(list.map(p=>{
        const person=r.students.get(r.links[p.id]),grade=score(p,max);
        return '<article><button class="lw-link" data-open="'+esc(p.id)+'">'+esc(p.studentName||'Bài làm')+'</button><small>'+esc(new Date(p.createdAt).toLocaleString('vi-VN',{timeZone:'Asia/Ho_Chi_Minh'}))+' · '+(grade==null?'Chờ duyệt':grade+'/'+esc(max))+' · '+esc(p.by==='gv'?'GV nhập hộ':'Tự nộp')+'</small>'+
          (person?'<div class="lw-actions"><span>'+esc(person.code+' · '+person.name)+'</span><button class="btn btn-sm" data-unlink="'+esc(p.id)+'">Gỡ ghép</button></div>':(r.links[p.id]?'<button class="btn btn-sm" data-unlink="'+esc(p.id)+'">Gỡ liên kết lớp cũ</button>':members.length?'<form data-kind="link" data-post="'+esc(p.id)+'" class="lw-actions"><select class="inp" name="student" required aria-label="Chọn hồ sơ"><option value="">Chọn học sinh…</option>'+opts+'</select><button class="btn btn-sm btn-soft">Xác nhận ghép</button></form>':''))+'</article>';
      }).join('')||'<p class="meta">Chưa có bài phù hợp.</p>')+'</div></div></div>';
      root.querySelector('#lw-find').oninput=e=>{query=e.target.value;draw();const input=root.querySelector('#lw-find');input.focus();input.setSelectionRange(query.length,query.length)};
    }
    async function save(op,args){
      if(busy)return;
      busy=true;root.querySelectorAll('button').forEach(x=>x.disabled=true);
      try{
        await roster(b,op,args);
        if(op==='class')selected='';
        draw();toast('Đã lưu hồ sơ lớp.');renderSoon();
      }catch(e){const err=root.querySelector('[role=status]');err.textContent=e.message;err.scrollIntoView({block:'nearest'})}
      finally{busy=false;root.querySelectorAll('button').forEach(x=>x.disabled=false)}
    }
    root.onsubmit=e=>{
      e.preventDefault();
      const f=e.target,data=new FormData(f),r=cache.get(b.id);
      try {
        if(f.dataset.kind==='roster')return save('roster',{classId:r.classId,rows:parseRoster(data.get('rows'))});
        if(f.dataset.kind==='class')return save('class',{label:data.get('label'),year:Number(data.get('year'))});
        return save('link',{classId:r.classId,postId:f.dataset.post,studentId:data.get('student'),expected:''});
      }catch(err){root.querySelector('[role=status]').textContent=err.message}
    };
    root.onclick=async e=>{
      const el=e.target.closest('button');
      if(!el||busy)return;
      const {student,open,unlink}=el.dataset;
      if(student!==undefined){selected=student;query='';draw()}
      if(open&&getPost(open)?.boardId===b.id&&canManage(getBoard(b.id)))openDetail(open,false);
      if(unlink && await d.confirmBox('Gỡ ghép hồ sơ?','Bài nộp và điểm vẫn được giữ nguyên.','Gỡ ghép'))await save('link',{postId:unlink,studentId:'',expected:cache.get(b.id).links[unlink]});
    };
    draw();
  }
  async function prepareAll(){
    const boards=[...S.boards.values()].filter(b=>canManage(b)&&!b.trashed&&postsOf(b.id).length);
    for(const b of boards)if(!await prepare(b,true))return false;
    return true;
  }
  return {reset,prepare,prepareAll,render,indexPosts,works,enrich,showRoster,yearNow,assignClass:(b,year)=>roster(b,'class',{year,label:b.grade})};
}
host.TuongLearning=Object.freeze({work,score,identity,vnDay,vnWeek,parseRoster,create});
})(typeof window!=='undefined'?window:globalThis);
