/* Five workspaces over the same authorized boards, posts and school links.
   No additional cache of submissions, school memberships or identities. */
(function (root) {
  'use strict';
  const modules = [
    ['admin','shield','Quản trị','Trường học và tài khoản','Quản trị viên quản lý trường, duyệt tài khoản và phân quyền. Giáo viên xem thông tin trường được phân công.'],
    ['teaching','book','Lớp học','Giao bài và thu bài','Tạo bảng lớp, đăng đề và chia sẻ mã lớp để học sinh nộp bài bằng chữ, ảnh hoặc tệp.'],
    ['grading','pencil','Chấm bài','Điểm và nhận xét','Xem từng bài, kiểm tra đề xuất của AI, sửa điểm và nhận xét trước khi duyệt.'],
    ['learners','users','Học sinh','Hồ sơ và luyện tập','Giáo viên đối chiếu hồ sơ, theo dõi tiến bộ và giao bài luyện. Học sinh vào lớp bằng mã để xem bài của mình.'],
    ['reports','chart','Báo cáo','Thống kê và xuất dữ liệu','Chọn một lớp và khoảng thời gian để tổng hợp kết quả đã duyệt, xuất Excel hoặc in báo cáo.']
  ];
  const handles = tab => ['grading','learners','reports'].includes(tab);
  const norm = value => String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/đ/g,'d').trim();
  const number = n => Number(n).toLocaleString('vi-VN',{maximumFractionDigits:2});
  const labels = {waiting:'Chờ chấm', draft:'Chờ duyệt', approved:'Đã duyệt'};
  function welcome(el,ic) {
    if (!el) return;
    el.innerHTML = `<div class="lh-features">${modules.map(([k,icon,name,sub])=>
      `<button type="button" data-feature="${k}" aria-controls="lh-about" aria-expanded="false"><span class="lh-symbol">${ic(icon)}</span><span><strong>${name}</strong><small>${sub}</small></span></button>`).join('')}</div>
      <div id="lh-about" hidden></div>
      <div class="lh-shared">${ic('wall')}<strong>Dữ liệu dùng chung</strong><span>Trí tuệ nhân tạo</span><span>Phân quyền</span><span>Lưu trữ</span></div>`;
    el.hidden=false;
    const about=el.querySelector('#lh-about');
    el.addEventListener('click',e=>{
      const item=e.target.closest('[data-feature]');
      if (!item) return;
      const k=item.dataset.feature, active=item.getAttribute('aria-expanded')==='true';
      el.querySelectorAll('[data-feature]').forEach(b=>b.setAttribute('aria-expanded',String(!active&&b===item)));
      about.hidden=active;
      about.innerHTML=active?'':`<p>${modules.find(m=>m[0]===k)[4]}</p>`+
        (k==='learners'?'<a class="link" href="?lop=">Vào lớp bằng mã</a>':'<button type="button" class="link" data-login>Đăng nhập</button>');
      about.querySelector('[data-login]')?.addEventListener('click',()=>{
        document.getElementById('tab-login').click();
        document.getElementById('li-user').focus();
      });
    });
  }
  function navigation(admin,ic) {
    const tab={admin:admin?'mine':'school',teaching:admin?'teaching':'mine'};
    return `<nav class="nav lh-nav" aria-label="Phân hệ học tập">
      ${modules.map(([k,icon,name,sub])=>`<button type="button" data-act="tab" data-tab="${tab[k]||k}" title="${sub}">${ic(icon)}<span>${name}<small>${sub}</small></span></button>`).join('')}
      ${[['starred','star','Đã đánh dấu'],['archived','archive','Đã lưu trữ'],['trash','trash','Thùng rác']].map(([k,icon,name])=>`<button type="button" class="lh-extra" data-act="tab" data-tab="${k}">${ic(icon)}<span>${name}</span><span class="n" data-count="${k}"></span></button>`).join('')}</nav>`;
  }
  function scopeBar(scope,esc) {
    return `<div class="info-line row-between"><span>Phạm vi quản lý · <strong>${esc(scope.name)}</strong></span><button type="button" data-act="tab" data-tab="mine" class="link">Đổi phạm vi trong Quản trị</button></div>`;
  }
  function scoreOf(p,b) {
    const score=p.teacher?.score, max=Number(b.assignment?.maxScore)||10;
    const at=p.teacher?.approvedAt;
    const valid=typeof at==='number'?Number.isFinite(at)&&at>0:typeof at==='string'&&Date.parse(at)>0;
    return valid && typeof score==='number' && Number.isFinite(score) && score>=0 && score<=max ? score : null;
  }
  function dataset(c) {
    if (!c.ME() || c.S.guest || c.ME().role!=='gv') return [];
    const groups=new Map(c.boards.filter(b=>c.canManage(b)&&!b.demo&&!b.trashed&&!b.archived)
      .map(b=>[b.id,{b,works:[],waiting:0,draft:0,approved:0}]));
    for (const p of c.S.posts.values()) {
      const row=groups.get(p.boardId);
      if (!row || c.isTeacherAnnouncement(p)) continue;
      const s=c.status(p);
      if (s==='notice') continue;
      if (c.S.view.tab==='reports' && p.by!=='hs' && p.teacher?.postType!=='student_work') continue;
      const score=scoreOf(p,row.b);
      const stage=score!==null?'approved':s==='ai'||s==='duyet'?'draft':'waiting';
      row.works.push({p,stage,score,running:s==='dang',b:row.b});
      row[stage]++;
    }
    return [...groups.values()];
  }
  function rosterRows(value,existing) {
    const used = new Set(), known = new Map(existing.map(s=>[s.code,s.name]));
    const rows=value.split(/\r?\n/).filter(x=>x.trim()).map((line,i)=>{
      const fields=line.split(/[\t;,]/).map(x=>x.trim());
      const code=fields[0].toUpperCase(),name=fields[1];
      if (fields.length!==2 || !/^[A-Z0-9._-]{1,40}$/.test(code) || !name || name.length>120)
        throw Error('Kiểm tra mã và họ tên ở dòng '+(i+1)+'.');
      if (used.has(code)) throw Error('Mã '+code+' bị lặp trong danh sách.');
      if (known.has(code) && known.get(code).toLowerCase()!==name.toLowerCase()) throw Error('Mã '+code+' đã có tên khác trong lớp.');
      used.add(code);return {code,name};
    });
    if (!rows.length || rows.length>250) throw Error('Mỗi lần nhập từ 1 đến 250 học sinh.');
    return rows;
  }
  // Deliberately avoid identifying learners by name, device or a classroom access code.
  function profiles(works,record) {
    const students=new Map((record?.students||[]).map(s=>[s.id,{...s,works:[]}]));
    const unlinked=[];
    for(const w of works){
      const s=students.get(record?.links?.[w.p.id]);
      if(s)s.works.push(w); else unlinked.push(w);
    }
    return {students:[...students.values()],unlinked};
  }
  function render(c) {
    const {S,esc,ic}=c, view=S.view, tab=view.tab;
    if (!handles(tab) || S.guest || c.ME()?.role!=='gv') return;
    const [,icon,title,subtitle]=modules.find(m=>m[0]===tab);
    const entries=dataset(c), learner=tab==='learners', grading=tab==='grading';
    if(learner&&!view.workBoard) view.workBoard=entries[0]?.b.id||'';
    const selected=entries.find(r=>r.b.id===view.workBoard);
    const choices=selected?[selected]:view.workBoard?[]:entries;
    const b=selected?.b;
    const button=(act,id,label,primary=false)=>`<button type="button" class="btn btn-sm ${primary?'btn-navy':'btn-soft'}" data-act="${act}" data-id="${esc(id)}">${label}</button>`;
    const label=b=>[b.name,b.subject,c.ME().isAdmin?c.ownerLabel(b):''].filter(Boolean).join(' · ');
    const host=document.getElementById('view');
    const count=k=>choices.reduce((n,r)=>n+r[k],0);
    const all=choices.flatMap(x=>x.works).sort((a,b)=>b.p.createdAt-a.p.createdAt);
    const stats=[['all',all.length,'Bài làm','book'],['waiting',count('waiting'),'Chờ chấm','clock'],['draft',count('draft'),'Chờ duyệt','pencil'],['approved',count('approved'),'Đã duyệt','check']];
    const action=grading?button('agent-queue','','Hàng chờ AI'):learner&&b?button('progress-tracker',b.id,'Theo dõi kỹ năng'):!learner&&!grading&&b?button('class-report',b.id,'Báo cáo chi tiết',true):'';
    host.innerHTML=`<div class="crumbs"><nav><span>Không gian làm việc</span><span>/</span><span class="cur">${title}</span></nav><div class="crumbs-r">${c.acctChip()}</div></div>
      ${c.scope?scopeBar(c.scope,esc):''}
      <section class="lh-page" aria-label="${subtitle}">
      <header><div><h1>${title}</h1><p>${subtitle}</p></div><div class="lh-actions">${action}</div></header>
      ${entries.length?`<div class="lh-filter">
        <select id="lh-board" aria-label="Chọn bảng lớp">${learner?'':'<option value="">Tất cả bảng lớp</option>'}
        ${view.workBoard&&!selected?'<option value="" disabled selected>Bảng không còn khả dụng</option>':''}
        ${entries.map(({b})=>`<option value="${esc(b.id)}" ${b===selected?.b?'selected':''}>${esc(label(b))}</option>`).join('')}</select>
        <label class="search">${ic('search')}<input type="search" id="lh-query" maxlength="140" aria-label="Tìm kiếm" placeholder="${learner?'Tìm học sinh, mã học sinh…':grading?'Tìm học sinh, bảng lớp…':'Tìm bảng lớp, môn học…'}" value="${esc(view.q)}"></label>
        ${b?button('open-board',b.id,'Mở lớp'):''}${grading&&b?button('review',b.id,'Chấm theo lớp',true):''}
      </div>`:''}
      ${entries.length&&!learner?`<div class="lh-stats">${stats.map(([key,n,t,i])=>`<${grading?'button':'div'} class="lh-stat lh-${key}" ${grading?'type="button" data-stage="'+key+'"':''}><span class="lh-symbol">${ic(i)}</span><span>${t}<strong>${number(n)}</strong></span></${grading?'button':'div'}>`).join('')}</div>`:''}
      <div id="lh-content"></div></section>`;
    const out=host.querySelector('#lh-content');
    const empty=msg=>`<div class="empty">${ic(icon)}<h3>${msg}</h3></div>`;
    const table=(heads,rows)=>`<div class="lh-scroll"><table><thead><tr>${heads.map(h=>`<th scope="col">${h}</th>`).join('')}</tr></thead><tbody>${rows.map(row=>{let col=0;return row.replace(/<td>/g,()=>'<td data-label="'+esc(heads[col++])+'">')}).join('')}</tbody></table></div>`;
    if(!entries.length){
      out.innerHTML=empty('Chưa có bảng lớp đang hoạt động')+'<div class="lh-actions"><button type="button" class="btn btn-brand" data-act="new-board">Tạo bảng lớp</button></div>';return;
    }
    host.querySelector('#lh-board').onchange=e=>{
      view.workBoard=e.target.value;view.q='';view.page=0;view.stage='all';delete view.roster;delete view.list;
      c.renderSoon();
    };
    host.querySelector('#lh-query').oninput=e=>{view.q=e.target.value;view.page=0;draw()};
    const match=(...values)=>norm(values.join(' ')).includes(norm(view.q));
    function page(items,make) {
      const pages=Math.ceil(items.length/25);
      const index=view.page=Math.max(0,Math.min(view.page||0,pages-1));
      if(!items.length)return empty('Không có kết quả phù hợp');
      return make(items.slice(25*index,25*(index+1)))+(pages<2?'':`<div class="lh-actions lh-pages"><button class="btn btn-soft" type="button" data-page="-1" ${index===0?'disabled':''}>Trước</button><span>Trang ${index+1} / ${pages}</span><button class="btn btn-soft" type="button" data-page="1" ${index===pages-1?'disabled':''}>Sau</button></div>`);
    }
    const mark=w=>`<span class="lh-tag lh-${w.stage}">${w.running?'Đang chấm':w.score!=null?number(w.score)+' / '+number(w.b.assignment?.maxScore||10):labels[w.stage]}</span>`;
    const studentName=p=>esc(p.studentName||'Chưa có tên');
    const postLink=(w,name)=>button('open-post',w.p.id,name||'Mở bài');
    function grades(){
      const stage=view.stage||'all';
      host.querySelectorAll('[data-stage]').forEach(el=>el.setAttribute('aria-pressed',String(stage===el.dataset.stage)));
      const order={waiting:0,draft:1,approved:2};
      const list=all.filter(w=>(stage==='all'||stage===w.stage)&&match(w.p.studentName,w.p.studentClass,label(w.b))).sort((a,b)=>order[a.stage]-order[b.stage]);
      return page(list,items=>table(['Học sinh','Bảng lớp','Ngày nộp','Điểm / trạng thái','Thao tác'],items.map(w=>`<tr>
        <td><strong>${studentName(w.p)}</strong><small>${esc(w.p.studentClass)}</small></td>
        <td>${esc(w.b.name)}<small>${esc(w.b.subject)}</small></td><td>${esc(c.vnTime(w.p.createdAt))}</td><td>${mark(w)}</td>
        <td>${postLink(w,w.stage==='approved'?'Xem bài':w.stage==='draft'?'Duyệt bài':'Chấm bài')}</td></tr>`)));
    }
    function reports(){
      const list=choices.filter(x=>match(label(x.b),x.b.school));
      return `<p class="lh-note">Tổng hợp bài học sinh nộp và bài giáo viên chụp, không tính thông báo. Mở báo cáo lớp để chọn kỳ, xuất Excel hoặc in PDF.</p>`+
        page(list,items=>table(['Bảng lớp','Bài làm','Chờ chấm','Chờ duyệt','Có điểm đã duyệt','Báo cáo lớp'],items.map(x=>{
          const pct=x.works.length?Math.round(100*x.approved/x.works.length):0;
          return `<tr><td><strong>${esc(x.b.name)}</strong><small>${esc(x.b.subject)} · ${esc(c.ownerLabel(x.b))}</small></td>
            <td>${number(x.works.length)}</td><td>${number(x.waiting)}</td><td>${number(x.draft)}</td><td>${x.approved} / ${x.works.length}<progress max="100" value="${pct}" aria-label="Tỷ lệ duyệt"></progress></td>
            <td>${button('class-report',x.b.id,'Xem và xuất')}</td></tr>`;
        })));
    }

    const actor=S.meId;
    const current=()=>S.view===view && S.meId===actor && !S.guest && b && view.workBoard===b.id &&
      c.canManage(c.getBoard(b.id)) && !c.getBoard(b.id).trashed && !c.getBoard(b.id).archived &&
      c.getBoard(b.id).ownerAcc===b.ownerAcc;
    let state;
    async function load(op='read',args={}) {
      if (!current() || state.busy || view.roster!==state) return false;
      state.busy=true;
      try {
        const {data,error}=await c.rpc(b.id,op,args);
        if(!current() || view.roster!==state) return false;
        if(error) throw Error(error.code==='P0001'?error.message:'Chưa kết nối được danh sách lớp. Vẫn có thể xem từng bài làm.');
        if(!data || !Array.isArray(data.students) || !data.links) throw Error('Chưa đọc được hồ sơ lớp.');
        state.record=data;state.error='';view.page=0;
        if(op!=='read'){view.q='';if(op==='roster'||op==='class')view.list='rostered';c.toast('Đã lưu thay đổi.')}
        return true;
      } catch(e) {
        if(!current() || view.roster!==state) return false;
        if(op!=='read') throw e;
        state.error=e.message||'Không tải được danh sách lớp.';state.record=null;
        return false;
      } finally {
        state.busy=false;
        if(current() && view.roster===state)c.renderSoon();
      }
    }
    const local=(k,text,id='')=>`<button type="button" class="btn btn-sm btn-soft" data-lh="${k}" data-key="${esc(id)}">${text}</button>`;
    const canLink=w=>w.p.by==='hs'||w.p.teacher?.postType==='student_work';
    function workRow(w,record) {
      const p=w.p,assigned=p.teacher?.assist?.a?.practice?.status==='assigned';
      const linked=record?.links[p.id];
      return `<tr><td><strong>${studentName(p)}</strong><small>${esc(p.studentClass)} · ${esc(c.vnTime(p.createdAt))}</small></td>
      <td>${mark(w)}</td><td>${assigned?'Đã giao bài luyện':'—'}</td>
      <td><div class="lh-actions">${postLink(w,assigned?'Xem bài luyện':'Mở bài')}
      ${canLink(w) && (linked||record?.students.length)?local('link',linked?'Sửa liên kết':'Gắn hồ sơ',p.id):''}</div></td></tr>`;
    }
    const workTable=(items,d)=>table(['Bài làm','Kết quả','Luyện tập','Thao tác'],items.map(w=>workRow(w,d)));
    function learners(){
      if(!b)return empty('Chọn một bảng lớp để xem hồ sơ');
      const d=state.record;
      const {students,unlinked}=profiles(all,d);
      const note=d?.moved?'Bảng đã chuyển trường. Gỡ các liên kết cũ trước khi chọn lớp mới.':
        state.error || (!d?'Đang đọc danh sách lớp…':!d.classId?'Chọn lớp và năm học để quản lý danh sách học sinh.':'Chỉ gộp bài vào hồ sơ khi giáo viên xác nhận.');
      const roster=students.filter(s=>match(s.name,s.code));
      const works=unlinked.filter(w=>match(w.p.studentName,w.p.studentClass));
      const showRoster=d?.classId && view.list!=='unlinked';
      return `<div class="lh-panel"><div class="lh-split"><strong>${d?.classId?esc('Lớp '+d.label+' · '+d.year+' – '+(d.year+1)):esc(b.name)}</strong>
       <div class="lh-actions">${d?local('class',d.classId?'Đổi lớp':'Chọn lớp'):''}${d?.classId?local('roster','Nhập học sinh'):''}${state.busy?'':local('reload',state.error?'Thử lại':'Tải lại')}</div></div>
       <p class="lh-note" role="status">${esc(note)}</p>
       ${d?.classId?`<div class="lh-options"><button type="button" data-lh="rostered" aria-pressed="${!!showRoster}">Danh sách lớp (${students.length})</button>
       <button type="button" data-lh="unlinked" aria-pressed="${!showRoster}">Bài chưa gắn hồ sơ (${unlinked.length})</button></div>`:''}</div>`+
       (showRoster?(!students.length?empty('Nhập danh sách để tạo hồ sơ học sinh'):page(roster,items=>table(['Học sinh','Bài làm','Điểm trung bình','Bài luyện đã giao','Hồ sơ'],items.map(s=>{
         const scores=s.works.filter(w=>w.score!=null).map(w=>w.score);
         const avg=scores.length?number(scores.reduce((a,b)=>a+b,0)/scores.length)+' / '+number(b.assignment?.maxScore||10):'—';
         return `<tr><td><strong>${esc(s.name)}</strong><small>${esc(s.code)}</small></td><td>${s.works.length}</td><td>${avg}</td><td>${s.works.filter(w=>w.p.teacher?.assist?.a?.practice?.status==='assigned').length}</td><td>${local('profile','Xem hồ sơ',s.id)}</td></tr>`;
       })))):(!unlinked.length?empty('Không có bài chưa gắn hồ sơ'):page(works,items=>workTable(items,d))));
    }
    function form(title,op,body,read) {
      const m=c.openModal({title,body:`<form class="modal-b form lh-form">${body}<p class="form-err" role="alert"></p>
        <div class="lh-actions"><button type="button" data-close class="btn btn-ghost">Hủy</button><button type="submit" class="btn btn-brand">Lưu</button></div></form>`});
      const form=m.el.querySelector('form');
      form.onsubmit=async e=>{
        e.preventDefault();
        const btn=form.querySelector('[type=submit]'),error=form.querySelector('[role=alert]');
        if(btn.disabled)return;
        btn.disabled=true;error.textContent='';
        try{
          if(await load(op,read(new FormData(form))))m.close();
          else error.textContent='Lớp đã thay đổi. Đóng cửa sổ và tải lại danh sách.';
        }catch(err){error.textContent=err.message||'Chưa lưu được thay đổi.'}
        finally{btn.disabled=false}
      };
    }
    function manage(k,key) {
      if(!current()||!state || state.busy)return;
      if(k==='reload'){void load();return}
      const d=state.record;
      if(!d)return;
      if(k==='rostered'||k==='unlinked'){view.list=k;view.page=0;view.q='';host.querySelector('#lh-query').value='';draw();return}
      if(k==='class'){
        const now=new Date();
        const year=d.year || now.getFullYear()-(now.getMonth()<8?1:0);
        form('Lớp và năm học','class',`<p>Bảng ${esc(b.name)}</p>
          <label class="fld"><span>Tên lớp</span><input name="label" required maxlength="80" placeholder="Ví dụ 6A" value="${esc(d.label)}"></label>
          <label class="fld"><span>Năm bắt đầu năm học</span><input name="year" type="number" required min="2000" max="2100" value="${year}"></label>
          <p class="meta">Các bảng cùng lớp, năm học và trường của một giáo viên dùng chung danh sách học sinh. Điểm và bài làm được theo dõi theo từng bảng.</p>`,
          fd=>({label:fd.get('label').trim(),year:Number(fd.get('year'))}));
      }else if(k==='roster'&&d.classId){
        form('Nhập danh sách học sinh','roster',`<label class="fld"><span>Dán hai cột mã và họ tên từ Excel, mỗi dòng một học sinh</span>
          <textarea name="rows" rows="7" required placeholder="HS001&#9;Nguyễn Văn An&#10;HS002&#9;Trần Mỹ Linh"></textarea></label>
          <p class="meta">Tối đa 250 dòng mỗi lần. Dùng mã ổn định của nhà trường. Danh sách cũ được giữ nguyên.</p>`,
          fd=>({classId:d.classId,rows:rosterRows(fd.get('rows'),d.students)}));
      }else if(k==='link'){
        const w=all.find(w=>w.p.id===key);
        if(!w || !canLink(w))return;
        const expected=d.links[key]||'';
        form('Xác nhận hồ sơ cho bài làm','link',`<p><b>${studentName(w.p)}</b> · ${esc(c.vnTime(w.p.createdAt))}</p>
          <label class="fld"><span>Học sinh trong lớp</span><select name="student" ${expected?'':'required'}>
          <option value="">${expected?'Gỡ liên kết hồ sơ':'Chọn đúng học sinh'}</option>
          ${d.students.map(s=>`<option value="${esc(s.id)}" ${expected===s.id?'selected':''}>${esc(s.code)} · ${esc(s.name)}</option>`).join('')}</select></label>
          <p class="meta">Kiểm tra mã trước khi lưu. Việc liên kết không thay đổi quyền xem bài của học sinh.</p>`,
          fd=>({classId:d.classId,postId:key,studentId:fd.get('student'),expected}));
      }else if(k==='profile'){
        const student=profiles(all,d).students.find(s=>s.id===key);
        if(!student)return;
        const m=c.openModal({title:student.name+' · '+student.code,wide:true,body:`<div class="modal-b lh-page"><p>${esc(b.name)} · ${student.works.length} bài đã xác nhận</p>${student.works.length?workTable(student.works,d):'<p>Chọn mục Bài chưa gắn hồ sơ để đối chiếu bài làm.</p>'}</div>`});
        m.el.addEventListener('click',e=>{
          const link=e.target.closest('[data-lh="link"]');
          if(link){m.close();manage('link',link.dataset.key)}
          if(e.target.closest('[data-act="open-post"]'))m.close();
        });
      }
    }
    if (learner&&b) {
      if(view.roster?.id!==b.id || view.roster?.owner!==b.ownerAcc || view.roster?.actor!==actor){
        state=view.roster={id:b.id,owner:b.ownerAcc,actor};
        void load();
      }else state=view.roster;
    }
    function draw() {
      out.innerHTML=grading?grades():learner?learners():reports();
    }
    host.querySelector('.lh-page').onclick=e=>{
      const el=e.target.closest('[data-stage],[data-lh],[data-page]');
      if(!el)return;
      if(el.dataset.stage){view.stage=el.dataset.stage;view.page=0;draw()}
      else if(el.dataset.page){view.page+=Number(el.dataset.page);draw()}
      else manage(el.dataset.lh,el.dataset.key);
    };
    draw();
  }
  root.TuongAiLearning={welcome,navigation,scopeBar,handles,render};
  if(typeof module==='object'&&module.exports)module.exports={dataset,scoreOf,profiles,rosterRows,navigation,render,handles};
})(typeof window!=='undefined'?window:globalThis);
