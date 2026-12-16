/* SchoolManager console: no direct database reads/writes. All access is rechecked server-side. */
(function(root){
  'use strict';
  // Mount one section in the shared console. Its owner supplies the verified snapshot.
  function mount(deps){
    const {panel,state,selected,section,esc,run}=deps;
    let showCreate=false;
    if(section==='schools' && state.platformAdmin && !state.schools.length && !state.directory?.length)showCreate=true;
    const actionName={
      create_school:'Tạo trường',add_member:'Thêm giáo viên',remove_member:'Gỡ giáo viên',
      set_manager:'Đổi quản trị trường',link_board:'Gắn bảng vào trường',
      unlink_board:'Bỏ liên kết bảng',set_agents:'Thay đổi AI Agent',
    };
    const text=v=>String(v??'').trim();
    function allowed(s) {
      return state.platformAdmin ||
        state.members.some(m=>m.schoolId===s.id && m.userId===deps.myId() && m.memberRole==='manager');
    }
    const memberTitle=m=>text(m.full_name)||text(m.email)||'Giáo viên';
    function deriveSchoolCode(value){
      return text(value).replace(/[đĐ]/g,'D').normalize('NFD')
        .replace(/[\u0300-\u036f]/g,'').toUpperCase()
        .replace(/[^A-Z0-9]+/g,'_').replace(/^_+|_+$/g,'')
        .slice(0,24).replace(/_+$/g,'');
    }
    function draw(){
      if(!state||!panel.isConnected)return;
      const s=state.schools.find(x=>x.id===selected);
      const manager=s&&allowed(s);
      const members=s?state.members.filter(x=>x.schoolId===s.id):[];
      const boards=s?state.boards.filter(x=>x.schoolId===s.id):[];
      const memberIds=new Set(members.map(m=>m.userId));
      const profileMap=new Map(state.members.map(m=>[m.userId,m]));
      const boardLinks=new Set(state.boards.map(b=>b.boardId));
      const teacherUnits=[...new Set((state.availableTeachers||[])
        .map(p=>text(p.school)).filter(Boolean))].sort((a,b)=>a.localeCompare(b,'vi'));
      const availableTeachers=(state.availableTeachers||[]).filter(p=>!memberIds.has(p.id));
      const availableBoards=(state.availableBoards||[]).filter(b=>
        (memberIds.has(b.owner)||(state.platformAdmin&&b.owner===deps.myId()))&&!boardLinks.has(b.id));
      if(section==='schools'){
        panel.innerHTML=
          (state.platformAdmin?'<div class="hub-split"><h3>Danh mục trường</h3><button type="button" class="btn btn-soft" id="sm-show-create">'+(showCreate?'Hủy':'Thêm trường mới')+'</button></div>':'')+
          (!state.schools.length?'<h4>Bắt đầu quản lý nhiều trường</h4><p class="meta">Tạo trường mới không tự gán người dùng hoặc di chuyển bài làm.</p>':'')+
        (state.platformAdmin&&showCreate?
          '<section class="pg-box"><h4>Tạo trường học</h4>'+
          (teacherUnits.length?
            '<label class="fld"><span>Gợi ý từ đơn vị đã đăng ký</span><select id="sm-unit-suggestion">'+
            '<option value="">-- Chọn tên trường để điền nhanh --</option>'+
            teacherUnits.map(unit=>'<option value="'+esc(unit)+'">'+esc(unit)+'</option>').join('')+
            '</select></label>':'')+
          '<div class="row-gap" style="flex-wrap:wrap">'+
          '<label class="fld"><span>Mã trường</span><input id="sm-code" maxlength="24" placeholder="VD: TRUONG_NARI_1"></label>'+
          '<label class="fld"><span>Tên trường</span><input id="sm-name" maxlength="160" placeholder="Tên trường đầy đủ"></label>'+
          '<button type="button" class="btn btn-brand" id="sm-create">Tạo trường</button></div>'+
          '<p class="meta">Mã trường không trùng. Không tự gán giáo viên hoặc bảng lớp hiện có.</p></section>':'')+
          (deps.directory||'')+
          (state.platformAdmin&&state.directory?.length?
            '<details class="hub-more" '+(deps.expanded?'open':'')+'><summary>Đối chiếu tên trường từ hồ sơ và liên kết bảng</summary>'+
              (root.TuongAiSchoolDirectoryUI?.render(state,esc)||'')+'</details>':'');
      }else if(!s)return;
      else if(section==='settings'){
        panel.innerHTML=
          '<section class="pg-box"><h4>Chức năng của '+esc(s.name)+'</h4>'+
          [['agentReview','Chấm bài bằng AI','Tạo bản chấm nháp để giáo viên duyệt.'],
           ['progressTracker','Theo dõi tiến bộ','Tổng hợp tiến trình học tập của học sinh.'],
           ['classReport','Báo cáo lớp','Cho phép xem báo cáo theo lớp.']].map(([key,label,hint])=>
            '<label class="hub-policy"><input type="checkbox" data-sm-agent="'+key+'"'+
            (s.policy?.[key]!==false?' checked':'')+(!manager?' disabled':'')+
            '><span><b>'+label+'</b><small>'+hint+'</small></span></label>').join('')+
          (manager?'<p><button type="button" class="btn btn-navy" id="sm-save-policy">Lưu cấu hình trường</button></p>':'')+
          '<p class="meta">Áp dụng cho các bảng đã liên kết với trường này.</p></section>';
      }else if(section==='teachers'&&manager){
        panel.innerHTML=
          '<section class="pg-box"><h4>Giáo viên trong trường</h4>'+
          '<div class="row-gap" style="flex-wrap:wrap;align-items:end">'+
          (state.platformAdmin?
            '<label class="fld"><span>Giáo viên đang hoạt động</span><select id="sm-member-choice"><option value="">Chọn giáo viên</option>'+
            availableTeachers.map(p=>'<option value="'+esc(p.id)+'">'+esc((p.full_name||p.email)+' · '+p.email)+'</option>').join('')+
            '</select></label>':
            '<label class="fld"><span>Email giáo viên đã đăng ký</span><input id="sm-member-email" type="email" placeholder="giaovien@truong.edu.vn"></label>')+
          (state.platformAdmin?
            '<label class="fld"><span>Vai trò</span><select id="sm-member-role"><option value="teacher">Giáo viên</option><option value="manager">Quản trị trường</option></select></label>':'')+
          '<button type="button" class="btn btn-brand" id="sm-add-member">Thêm giáo viên</button>'+
          '</div><p class="meta">Chỉ thêm tài khoản giáo viên đã đăng ký và đang hoạt động. Quản trị trường không có quyền quản trị toàn hệ thống.</p>'+
          '<div class="tbl-wrap"><table class="tbl"><thead><tr><th>Giáo viên</th><th>Vai trò</th><th>Trạng thái</th><th>Thao tác</th></tr></thead><tbody>'+
          (members.map(m=>
            '<tr><td><b>'+esc(memberTitle(m))+'</b><small style="display:block">'+
            esc(m.email||'')+'</small></td><td>'+
            (m.memberRole==='manager'?'Quản trị trường':'Giáo viên')+'</td><td>'+
            esc(({active:'Hoạt động',locked:'Đã khóa',pending:'Chờ duyệt'})[m.status]||m.status||'')+'</td><td>'+
            (state.platformAdmin?
              '<button type="button" class="btn btn-sm btn-soft" data-sm-role="'+esc(m.userId)+
              '" data-sm-next="'+(m.memberRole==='manager'?'teacher':'manager')+
              '">'+(m.memberRole==='manager'?'Hạ quyền':'Bổ nhiệm')+'</button> ':'')+
            (m.userId!==deps.myId()&&(m.memberRole!=='manager'||state.platformAdmin)?
              '<button type="button" class="btn btn-sm btn-ghost" data-sm-remove="'+esc(m.userId)+
              '">Gỡ</button>':'')+
            '</td></tr>').join('')||'<tr><td colspan="4">Chưa có thành viên</td></tr>')+
          '</tbody></table></div></section>';
      }else if(section==='links'&&manager){
        panel.innerHTML=
          '<details class="pg-box hub-more"'+(state.platformAdmin?'':' open')+'><summary>'+(state.platformAdmin?'Quản lý liên kết bảng của trường':'Bảng học tập của trường')+'</summary>'+
          (state.platformAdmin?
            '<div class="row-gap" style="flex-wrap:wrap;align-items:end">'+
            '<label class="fld"><span>Chọn bảng lớp của giáo viên đã thuộc trường</span>'+
            '<select id="sm-board-choice"><option value="">Chọn bảng lớp</option>'+
            availableBoards.map(b=>'<option value="'+esc(b.id)+'">'+
              esc((b.name||'Bảng')+' · '+(b.school||'Chưa rõ trường')+' · '+(profileMap.get(b.owner)?.full_name||'Chủ bảng'))+
              '</option>').join('')+'</select></label>'+
            '<button type="button" class="btn btn-brand" id="sm-link-board">Gắn bảng vào trường</button></div>':'')+
          '<div class="tbl-wrap"><table class="tbl"><thead><tr><th>Bảng lớp</th><th>Giáo viên</th>'+
          '<th>Bài nộp</th><th>Đã duyệt</th><th></th></tr></thead><tbody>'+
          (boards.map(b=>
            '<tr><td>'+esc(b.name)+'</td><td>'+
            esc(profileMap.get(b.ownerId)?.full_name||'Chủ bảng')+'</td><td>'+
            Number(b.submissions||0)+'</td><td>'+Number(b.reviewed||0)+'</td><td>'+
            (state.platformAdmin?'<button type="button" class="btn btn-sm btn-ghost" data-sm-unlink="'+
              esc(b.boardId)+'">Bỏ liên kết</button>':'')+'</td></tr>').join('')||
            '<tr><td colspan="5">Chưa có bảng nào liên kết. Dữ liệu cũ được giữ nguyên.</td></tr>')+
          '</tbody></table></div></details>';
      }else if(section==='audit'&&manager){
        panel.innerHTML=
          '<details class="pg-box"><summary>Nhật ký quản trị gần đây</summary><ol>'+
          (state.audit||[]).filter(x=>x.school_id===s.id).map(x=>
            '<li>'+esc(new Date(x.recorded_at).toLocaleString('vi-VN'))+' · '+
            esc(actionName[x.operation]||x.operation)+'</li>').join('')+
          '</ol></details>';
      }else return;
      if(section==='schools')root.TuongAiSchoolDirectoryUI?.bind(panel,state,{
        redraw:()=>{deps.expanded=true;draw();panel.querySelector('#sm-live-directory details')?.scrollIntoView({block:'nearest'});},
        run,manage:deps.manage,confirm:prompt=>root.confirm(prompt)
      });
      const q=(id)=>panel.querySelector(id);
      q('#sm-show-create')?.addEventListener('click',()=>{showCreate=!showCreate;draw();});
      q('#sm-unit-suggestion')?.addEventListener('change',e=>{
        const name=text(e.target.value);
        if(!name)return;
        q('#sm-name').value=name;
        q('#sm-code').value=deriveSchoolCode(name);
      });
      q('#sm-create')?.addEventListener('click',()=>{
        const code=text(q('#sm-code')?.value),name=text(q('#sm-name')?.value);
        if(code.length<3||name.length<2)return deps.toast('Nhập mã trường và tên trường hợp lệ.');
        run('create_school',{code,name},'Đã tạo trường. Hãy thêm giáo viên và liên kết bảng.');
      });
      if(!s)return;
      q('#sm-save-policy')?.addEventListener('click',()=>{
        const policy={};
        panel.querySelectorAll('[data-sm-agent]').forEach(input=>{
          policy[input.dataset.smAgent]=input.checked;
        });
        run('set_agents',{school_id:s.id,policy},'Đã lưu cấu hình trường.');
      });
      q('#sm-add-member')?.addEventListener('click',()=>{
        const role=q('#sm-member-role')?.value||'teacher';
        const user_id=q('#sm-member-choice')?.value||'';
        const email=text(q('#sm-member-email')?.value).toLowerCase();
        if(!user_id&&!email)return deps.toast('Chọn giáo viên hoặc nhập email đã đăng ký.');
        run('add_member',{school_id:s.id,member_role:role,
          ...(user_id?{user_id}:{email})},'Đã thêm giáo viên vào trường.');
      });
      q('#sm-link-board')?.addEventListener('click',()=>{
        const board_id=q('#sm-board-choice')?.value;
        if(!board_id)return deps.toast('Chọn bảng lớp cần liên kết.');
        const board=availableBoards.find(b=>b.id===board_id);
        if(!board||!root.confirm('Gắn bảng “'+board.name+'” (đang khai báo “'+(board.school||'chưa ghi trường')+'”) vào “'+s.name+'”? Vui lòng xác minh đúng trường trước khi tiếp tục.'))return;
        run('link_board',{school_id:s.id,board_id},'Đã gắn bảng lớp vào trường.');
      });
      panel.querySelectorAll('[data-sm-role]').forEach(btn=>btn.onclick=()=>{
        const next=btn.dataset.smNext;
        if(!root.confirm('Xác nhận chuyển vai trò thành '+(next==='manager'?'Quản trị trường':'Giáo viên')+'?'))return;
        run('set_manager',{school_id:s.id,user_id:btn.dataset.smRole,member_role:next},'Đã đổi vai trò.');
      });
      panel.querySelectorAll('[data-sm-remove]').forEach(btn=>btn.onclick=()=>{
        if(!root.confirm('Gỡ giáo viên khỏi trường? Dữ liệu bảng lớp không bị xóa.'))return;
        run('remove_member',{school_id:s.id,user_id:btn.dataset.smRemove},'Đã gỡ thành viên.');
      });
      panel.querySelectorAll('[data-sm-unlink]').forEach(btn=>btn.onclick=()=>{
        if(!root.confirm('Bỏ liên kết bảng khỏi trường? Bài và điểm vẫn giữ nguyên.'))return;
        run('unlink_board',{school_id:s.id,board_id:btn.dataset.smUnlink},'Đã bỏ liên kết bảng.');
      });
    }
    draw();
  }
  root.TuongAiSchoolManagerUI=Object.freeze({mount});
})(typeof window!=='undefined'?window:globalThis);
