(function adminSource() {
  'use strict';
  /* Shared operating console. The server authorizes every school operation. */
  const KEY = 'tuongai.adminConsole.v1:';
  let currentId = '';
  let state = null;
  let context = null;
  let rows = [];
  let totals = {};
  const sortModes = [
    ['priority', 'Ưu tiên xử lý'],
    ['recent', 'Hoạt động gần đây'],
    ['pending', 'Bài chờ chấm nhiều nhất'],
    ['posts', 'Nhiều bài đăng nhất'],
    ['name', 'Tên bảng A–Z'],
    ['oldest', 'Bảng tạo lâu nhất'],
    ['manual', 'Thứ tự thủ công']
  ];
  const safe = (value) => context.esc(String(value == null ? '' : value));
  const numeric = (value) => Number.isFinite(Number(value)) ? Number(value) : 0;
  const fmt = (value) => numeric(value).toLocaleString('vi-VN');
  const nameSort = (a, b) => String(a).localeCompare(String(b), 'vi', { numeric: true, sensitivity: 'base' });
  const formatDate = (ts) => ts && Number.isFinite(ts) ? new Intl.DateTimeFormat('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric' }).format(new Date(ts)) : '—';
  function readState(id) {
    if (currentId === id && state) return state;
    currentId = id;
    let saved = {};
    try { saved = JSON.parse(localStorage.getItem(KEY + id) || '{}') || {}; } catch (e) {}
    const views = ['list', 'cards', 'groups'];
    const sorts = sortModes.map((x) => x[0]);
    state = {
      q: typeof saved.q === 'string' ? saved.q.slice(0, 120) : '',
      grade: typeof saved.grade === 'string' ? saved.grade : '',
      teacher: typeof saved.teacher === 'string' ? saved.teacher : '',
      quick: ['all', 'pending', 'graded', 'approved', 'recent', 'uncategorized', 'pinned'].includes(saved.quick) ? saved.quick : 'all',
      sort: sorts.includes(saved.sort) ? saved.sort : 'priority',
      view: views.includes(saved.view) ? saved.view : 'list',
      pinned: Array.isArray(saved.pinned) ? saved.pinned.filter((v) => typeof v === 'string').slice(0, 3000) : [],
      order: Array.isArray(saved.order) ? saved.order.filter((v) => typeof v === 'string').slice(0, 3000) : []
    };
    return state;
  }
  function saveState() {
    try { localStorage.setItem(KEY + currentId, JSON.stringify(state)); } catch (e) {}
  }
  function gather() {
    const list = context.visibleBoards('mine').filter((b) => !b.demo && !b.trashed && !b.archived);
    const ids = new Set(list.map((b) => b.id));
    const data = new Map(list.map((b) => [b.id, {
      board: b, count: 0, pending: 0, graded: 0, approved: 0,
      last: numeric(b.updatedAt) || numeric(b.createdAt)
    }]));
    for (const post of context.S.posts.values()) {
      if (!ids.has(post.boardId)) continue;
      const entry = data.get(post.boardId);
      if (!entry) continue;
      entry.count++;
      const status = context.status(post);
      if (status === 'cho' || status === 'dang') entry.pending++;
      else if (status === 'ai') entry.graded++;
      else if (status === 'duyet') entry.approved++;
      entry.last = Math.max(entry.last, numeric(post.createdAt), numeric(post.updatedAt), numeric(post.aiAt), numeric(post.teacher && post.teacher.approvedAt));
    }
    return [...data.values()].map((entry) => {
      const b = entry.board;
      return {
        ...entry,
        id: String(b.id),
        name: String(b.name || 'Chưa đặt tên'),
        school: String(b.school || '').trim(),
        grade: String(context.boardGrade(b) || '').trim(),
        teacher: String(context.ownerLabel(b) || 'Chưa xác định'),
        subject: String(b.subject || '').trim(),
        created: numeric(b.createdAt)
      };
    });
  }
  function options(values, selected, blank) {
    return '<option value="">' + safe(blank) + '</option>' +
      values.sort(nameSort).map((v) => '<option value="' + safe(v) + '"' + (v === selected ? ' selected' : '') + '>' + safe(v) + '</option>').join('');
  }
  function isPinned(id) { return state.pinned.includes(id); }
  function filtered() {
    const query = state.q.trim().toLocaleLowerCase('vi');
    const now = Date.now();
    let list = rows.filter((r) => {
      if (state.grade && r.grade !== state.grade) return false;
      if (state.teacher && r.teacher !== state.teacher) return false;
      if (query && ![r.name, r.school, r.declared, r.grade, r.teacher, r.subject].join(' ').toLocaleLowerCase('vi').includes(query)) return false;
      if (state.quick === 'pending' && r.pending === 0) return false;
      if (state.quick === 'graded' && !r.graded) return false;
      if (state.quick === 'approved' && !r.approved) return false;
      if (state.quick === 'recent' && (!r.last || now - r.last > 7 * 86400000)) return false;
      if (state.quick === 'uncategorized' && r.school && r.grade) return false;
      if (state.quick === 'pinned' && !isPinned(r.id)) return false;
      return true;
    });
    const manual = new Map(state.order.map((id, index) => [id, index]));
    list.sort((a, b) => {
      if (state.sort === 'manual') {
        const x = manual.has(a.id) ? manual.get(a.id) : Infinity;
        const y = manual.has(b.id) ? manual.get(b.id) : Infinity;
        return x - y || nameSort(a.name, b.name);
      }
      const pinned = Number(isPinned(b.id)) - Number(isPinned(a.id));
      if (pinned) return pinned;
      switch (state.sort) {
        case 'recent': return b.last - a.last || nameSort(a.name, b.name);
        case 'pending': return b.pending - a.pending || b.last - a.last || nameSort(a.name, b.name);
        case 'posts': return b.count - a.count || b.last - a.last || nameSort(a.name, b.name);
        case 'name': return nameSort(a.name, b.name);
        case 'oldest': return a.created - b.created || nameSort(a.name, b.name);
        default: return Number(b.pending > 0) - Number(a.pending > 0) || b.pending - a.pending || b.last - a.last || nameSort(a.name, b.name);
      }
    });
    return list;
  }
  function shortLabel(r) { return r.school || (r.declared ? r.declared + ' · chưa liên kết' : 'Chưa liên kết'); }
  function tag(text, variant) { return '<span class="adm-tag ' + (variant || '') + '">' + safe(text) + '</span>'; }
  function actions(r) {
    return '<div class="adm-actions">' +
      '<button type="button" class="adm-btn adm-btn-primary" data-act="open-board" data-id="' + safe(r.id) + '">Mở</button>' +
      '<button type="button" class="adm-btn" data-act="edit-board" data-id="' + safe(r.id) + '" title="Cài đặt bảng">Sửa</button>' +
      '<button type="button" class="adm-btn adm-pin' + (isPinned(r.id) ? ' active' : '') + '" data-admin-pin="' + safe(r.id) + '" aria-pressed="' + isPinned(r.id) + '" title="Ghim riêng trong trang quản trị">' + (isPinned(r.id) ? '★' : '☆') + '</button>' +
      (state.sort === 'manual' ? '<button type="button" class="adm-btn" data-admin-move="up" data-id="' + safe(r.id) + '" aria-label="Đưa bảng lên">↑</button><button type="button" class="adm-btn" data-admin-move="down" data-id="' + safe(r.id) + '" aria-label="Đưa bảng xuống">↓</button>' : '') +
      '</div>';
  }
  function tr(r) {
    return '<tr data-admin-id="' + safe(r.id) + '"' + (state.sort === 'manual' ? ' draggable="true"' : '') + '>' +
      '<td class="adm-board-name"><div class="adm-cell-name">' + (isPinned(r.id) ? '<span aria-label="Đã ghim">★</span>' : '') +
      '<button data-act="open-board" data-id="' + safe(r.id) + '">' + safe(r.name) + '</button></div><small>' + safe(r.subject || 'Bảng học tập') + '</small></td>' +
      '<td><div>' + safe(shortLabel(r)) + '</div><small>' + safe(r.grade ? 'Khối ' + r.grade : 'Chưa rõ khối') + '</small></td>' +
      '<td class="adm-ellipsis" title="' + safe(r.teacher) + '">' + safe(r.teacher) + '</td>' +
      '<td class="adm-num">' + fmt(r.count) + '</td>' +
      '<td class="adm-num">' + (r.pending ? tag(fmt(r.pending), 'adm-warning') : '<span class="adm-muted">0</span>') + '</td>' +
      '<td class="adm-muted">' + safe(formatDate(r.last)) + '</td><td>' + actions(r) + '</td></tr>';
  }
  function table(list) {
    return '<div class="adm-table-scroll"><table class="adm-table"><thead><tr><th scope="col">Tên bảng</th><th scope="col">Trường / khối</th><th scope="col">Giáo viên</th><th scope="col">Bài đăng</th><th scope="col">Chờ chấm</th><th scope="col">Hoạt động</th><th scope="col">Thao tác</th></tr></thead><tbody>' +
      list.map(tr).join('') + '</tbody></table></div>';
  }
  function card(r) {
    return '<article class="adm-board-card"><div class="adm-card-top"><span class="adm-card-school">' + safe(shortLabel(r)) + (r.grade ? ' · Khối ' + safe(r.grade) : '') + '</span>' + (isPinned(r.id) ? '<span class="adm-card-star">★</span>' : '') + '</div>' +
      '<h3><button data-act="open-board" data-id="' + safe(r.id) + '">' + safe(r.name) + '</button></h3>' +
      '<p>' + safe(r.teacher) + '</p><div class="adm-card-stats"><span>' + fmt(r.count) + ' bài đăng</span>' + (r.pending ? tag(fmt(r.pending) + ' chờ chấm', 'adm-warning') : tag('Không tồn đọng', 'adm-good')) + '</div>' +
      '<div class="adm-card-bottom"><small>Cập nhật ' + safe(formatDate(r.last)) + '</small>' + actions(r) + '</div></article>';
  }
  function draw() {
    const target = document.getElementById('adm-results');
    if (!target) return;
    const list = filtered();
    const count = document.getElementById('adm-count');
    if (count) count.textContent = fmt(list.length) + ' / ' + fmt(rows.length) + ' bảng';
    if (!list.length) {
      target.innerHTML = '<div class="adm-empty"><strong>Không tìm thấy bảng phù hợp</strong><p>Hãy thay đổi từ khóa hoặc xóa bộ lọc đang chọn.</p><button type="button" class="adm-btn" data-admin-reset>Làm mới bộ lọc</button></div>';
      return;
    }
    if (state.view === 'cards') {
      target.innerHTML = '<div class="adm-card-grid">' + list.map(card).join('') + '</div>';
    } else if (state.view === 'groups') {
      const groups = new Map();
      list.forEach((r) => { const key = r.schoolId || 'none'; if (!groups.has(key)) groups.set(key, []); groups.get(key).push(r); });
      target.innerHTML = '<div class="adm-groups">' + [...groups.entries()].sort((a, b) => nameSort(a[1][0].school,b[1][0].school)).map(([group, items]) =>
        '<details class="adm-group" open><summary><strong>' + safe(items[0].school || 'Chưa liên kết') + '</strong><span>' + fmt(items.length) + ' bảng · ' + fmt(items.reduce((n, r) => n + r.pending, 0)) + ' chờ chấm</span></summary>' + table(items) + '</details>').join('') + '</div>';
    } else {
      target.innerHTML = table(list);
    }
    target.querySelectorAll('tr[data-admin-id]').forEach((row) => {
      row.addEventListener('dragstart', (event) => {
        if (state.sort !== 'manual') { event.preventDefault(); return; }
        event.dataTransfer.effectAllowed = 'move';
        event.dataTransfer.setData('text/plain', row.dataset.adminId);
      });
      row.addEventListener('dragover', (event) => { if (state.sort === 'manual') { event.preventDefault(); event.dataTransfer.dropEffect = 'move'; } });
      row.addEventListener('drop', (event) => {
        if (state.sort !== 'manual') return;
        event.preventDefault();
        moveTo(event.dataTransfer.getData('text/plain'), row.dataset.adminId);
      });
    });
  }
  function moveTo(source, target) {
    if (!source || !target || source === target || state.sort !== 'manual') return;
    const ids = filtered().map((r) => r.id);
    const a = ids.indexOf(source), b = ids.indexOf(target);
    if (a < 0 || b < 0) return;
    ids.splice(a, 1);
    ids.splice(b, 0, source);
    state.order = [...ids, ...state.order.filter((id) => !ids.includes(id))];
    saveState();
    draw();
  }
  function reset() {
    resetFilters();
    render(context);
  }
  // The school API is the authority for membership, links and permissions.
  // A school written on a legacy board is only a search hint.
  let session;
  function clear() {
    session = null; state = null; context = null; currentId = '';
    rows = []; totals = {};
  }
  function active(c) {
    const {view} = c.S;
    return !!c.ME() && !c.S.guest && c.ME().role === 'gv' && view.name === 'home' && !view.owner &&
      (c.isAdmin() ? view.tab === 'mine' : view.tab === 'school');
  }
  function valid(x) {
    return x === session && x.id === x.c.S.meId && x.c.isAdmin() === x.admin;
  }
  function redraw(x) {
    if (valid(x) && (active(x.c) || (x.admin && ['teaching','grading','learners','reports'].includes(x.c.S.view.tab)))) x.c.renderSoon();
  }
  async function reload(x, select) {
    if (!valid(x) || x.loading) return;
    x.loading = true; x.error = '';
    redraw(x);
    try {
      const data = await x.c.api('school_manager', {operation:'overview'});
      if (!valid(x)) return;
      if (data.platformAdmin !== x.admin || !['schools','boards','members'].every(k => Array.isArray(data[k]))) throw Error();
      data.schools.sort((a,b) => nameSort(a.name,b.name));
      x.data = data;
      if (select) { x.scope = select; x.tab = 'home'; resetFilters(); }
      if (!x.admin && !x.scope) {
        x.scope = data.schools.find(s => canLead(x,s.id))?.id || data.schools[0]?.id || '';
      }
      if (x.scope && !(x.admin && x.scope === 'none') && !data.schools.some(s => s.id === x.scope)) {
        x.scope = ''; x.tab = 'home'; resetFilters();
        if (!x.admin) x.scope = data.schools[0]?.id || '';
        x.c.toast('Quyền truy cập trường đã thay đổi.');
      }
      x.loaded = Date.now();
    } catch(e) {
      if (valid(x)) { x.data = null; x.error = 'Không tải được danh mục và quyền quản lý trường. Hãy thử lại.'; }
    } finally { x.loading = false; redraw(x); }
  }
  function canLead(x,id) {
    return x.admin || x.data.members.some(m => m.schoolId === id && m.userId === x.id && m.memberRole === 'manager');
  }
  function resetFilters() {
    state.q = ''; state.grade = ''; state.teacher = ''; state.quick = 'all'; saveState();
  }
  function change(x,scope,tab,quick) {
    if (!valid(x) || x.busy || x.loading || !x.data) return;
    if (!(x.admin && (!scope || scope === 'none')) && !x.data.schools.some(s=>s.id===scope)) return;
    if (x.scope !== scope || quick) {
      resetFilters(); x.c.S.memberSel?.clear();
      x.c.S.memberQ = ''; x.c.S.memberFilter = 'all';
    }
    if (quick === 'accounts') x.c.S.memberFilter='pending';
    else if (quick) state.quick = quick;
    x.scope = scope; x.tab = tab;
    if (tab === 'teachers' && x.admin && !scope) void x.c.refreshMembers(true);
    render(x.c);
  }
  async function run(x,operation,fields,success) {
    if (!valid(x) || !active(x.c) || x.busy || x.loading || !x.data) return;
    const global = ['activate_directory','reconcile_directory','create_school'].includes(operation);
    if (global ? (!x.admin || x.scope) : (!x.scope || x.scope !== fields.school_id || !canLead(x,x.scope))) return;
    x.busy = true;
    const root = document.querySelector('.admin-console');
    if (root) { root.inert = true; root.setAttribute('aria-busy','true'); }
    try {
      const result = await x.c.api('school_manager',{operation,...fields});
      if (!valid(x)) return;
      x.c.toast(operation === 'reconcile_directory' ? `Đã liên kết ${Number(result.linked||0)} bảng. Cần kiểm tra thêm ${Number(result.skipped||0)} bảng.` : success);
      await reload(x,result.school?.id || result.results?.find(r=>r.created)?.schoolId);
    } catch(e) {
      if (valid(x)) x.c.toast(e.message || 'Chưa lưu được thay đổi.');
    } finally {
      x.busy = false;
      if (root) { root.inert = false; root.removeAttribute('aria-busy'); }
      redraw(x);
    }
  }
  function summarize(list) {
    const sum = key => list.reduce((n,r) => n + r[key],0);
    return {boards:list.length,posts:sum('count'),pending:sum('pending'),graded:sum('graded'),approved:sum('approved')};
  }
  function snapshot(x) {
    const d=x.data, school=d.schools.find(s=>s.id===x.scope);
    const links=new Map(d.boards.map(b=>[b.boardId,b.schoolId]));
    const names=new Map(d.schools.map(s=>[s.id,s.name]));
    const allowed=id=> !x.scope || (x.scope==='none' ? !id : id===x.scope);
    const leader=!!school && canLead(x,school.id);
    const members=d.members.filter(m=>m.schoolId===x.scope);
    const people=x.c.S.memberList?.filter(m=>m.role==='teacher') || d.availableTeachers || [];
    const assigned=new Set(d.members.map(m=>m.userId));
    const teachers=school ? members : people.filter(m=>!x.scope || !assigned.has(m.id));
    const linked=d.boards.filter(b=>b.schoolId===x.scope);
    const all=x.admin ? gather().map(r=>{
      const schoolId=links.get(r.id);
      return {...r,schoolId,declared:r.school,school:names.get(schoolId)||''};
    }) : [];
    rows=all.filter(r=>allowed(r.schoolId));
    totals=summarize(rows);
    const groups=new Map(d.schools.map(s=>[s.id,{...s,records:[],staff:0}]));
    const unlinked={id:'none',name:'Chưa liên kết',records:[],staff:people.filter(m=>!assigned.has(m.id)).length};
    for (const r of all) (groups.get(r.schoolId)||unlinked).records.push(r);
    for (const m of d.members) if(groups.has(m.schoolId))groups.get(m.schoolId).staff++;
    const units=[...groups.values(),unlinked].map(g=>({...g,...summarize(g.records)}));
    return {school,leader,teachers,linked,units,unlinked};
  }
  const tabs=[
    ['home','Tổng quan','grid'],['schools','Trường học','book'],['teachers','Giáo viên','users'],
    ['boards','Bảng học tập','wall'],['reports','Báo cáo','chart'],['settings','Cài đặt','gear']
  ];
  function jump(tab,label,scope,quick='') {
    return `<button type="button" class="hub-link" data-jump="${tab}" data-scope="${safe(scope)}" data-quick="${quick}">${safe(label)}<span aria-hidden="true"> →</span></button>`;
  }
  function cards(x,m) {
    const count=(key)=>m.linked.reduce((n,b)=>n+numeric(b[key]),0);
    const stats=x.admin ? [
      ['Trường học',m.school?1:x.scope?0:x.data.schools.length,'schools','book','#3167ab'],
      ['Giáo viên',m.teachers.length,'teachers','users','#157278'],
      ['Bảng học tập',totals.boards,'boards','grid','#355797','all'],
      ['Chờ chấm',totals.pending,'boards','clock','#ad6407','pending'],
      ['AI đã chấm',totals.graded,'boards','spark','#7155ba','graded'],
      ['Đã duyệt',totals.approved,'boards','check','#17714c','approved']
    ] : [
      ['Giáo viên',m.teachers.length,'teachers','users','#157278'],
      ['Bảng liên kết',m.linked.length,'boards','grid','#355797'],
      ['Bài học sinh nộp',count('submissions'),'reports','book','#7155ba'],
      ['Đã duyệt',count('reviewed'),'reports','check','#17714c']
    ];
    return `<section class="adm-stats hub-stats" aria-label="Thống kê theo phạm vi" aria-live="polite">${stats.map(([name,n,tab,icon,color,q])=>
      `<button type="button" class="adm-stat" style="--accent:${color}" data-jump="${tab}" data-scope="${tab==='schools'?'':safe(x.scope)}" data-quick="${q||''}"><span>${x.c.ic(icon,'ic-sm')}${name}</span><strong>${fmt(n)}</strong></button>`).join('')}</section>`;
  }
  function tableFor(headers,body) {
    return `<div class="hub-scroll" tabindex="0"><table class="hub-table"><thead><tr>${headers.map(h=>`<th scope="col">${h}</th>`).join('')}</tr></thead><tbody>${body||`<tr><td colspan="${headers.length}">Chưa có dữ liệu trong phạm vi này.</td></tr>`}</tbody></table></div>`;
  }
  function directory(m) {
    const list=m.units.filter(u=>u.id!=='none');
    return tableFor(['Trường học','Mã trường','Giáo viên','Bảng hoạt động','Chờ chấm',''],
      list.map(u=>`<tr><td><strong>${safe(u.name)}</strong></td><td>${safe(u.code)}</td><td>${fmt(u.staff)}</td><td>${fmt(u.boards)}</td><td>${fmt(u.pending)}</td><td>${jump('home','Quản lý',u.id)}</td></tr>`).join(''));
  }
  function report(x,m) {
    if (!x.admin) {
      return tableFor(['Bảng liên kết','Môn học','Bài nộp','Đã duyệt'],m.linked.map(b=>
        `<tr><td>${safe(b.name)}</td><td>${safe(b.subject)}</td><td>${fmt(b.submissions)}</td><td>${fmt(b.reviewed)}</td></tr>`).join(''));
    }
    const items=x.scope ? rows : m.units;
    return tableFor([x.scope?'Bảng học tập':'Trường học',x.scope?'Giáo viên':'Số bảng','Bài đăng','Chờ chấm','AI đã chấm','Đã duyệt'],
      items.map(r=>`<tr><td>${x.scope?safe(r.name):jump('reports',r.name,r.id)}</td><td>${x.scope?safe(r.teacher):fmt(r.boards)}</td><td>${fmt(x.scope?r.count:r.posts)}</td><td>${fmt(r.pending)}</td><td>${fmt(r.graded)}</td><td>${fmt(r.approved)}</td></tr>`).join(''));
  }
  function overview(x,m) {
    if (!x.admin) return `<h3>Bài nộp theo bảng</h3>`+report(x,m);
    const pending=x.c.S.memberList?.filter(p=>p.status==='pending').length||0;
    const list=rows.filter(r=>r.pending||r.graded).sort((a,b)=>b.pending-a.pending||b.graded-a.graded).slice(0,6);
    const task=(label,n,tab,scope,quick)=>`<div class="hub-task"><span>${label}</span>${jump(tab,n,scope,quick)}</div>`;
    return `<div class="hub-split"><h3>Ưu tiên xử lý</h3>${jump('boards','Xem tất cả bảng',x.scope,'all')}</div>
      <div class="hub-work"><div class="hub-tasks">
      ${task('Bài chờ chấm',fmt(totals.pending)+' bài','boards',x.scope,'pending')}
      ${task('Bản AI chờ duyệt',fmt(totals.graded)+' bài','boards',x.scope,'graded')}
      ${!x.scope?task('Bảng chưa liên kết',fmt(m.unlinked.records.length)+' bảng','boards','none','all')+
        task('Tài khoản chờ duyệt',fmt(pending)+' tài khoản','teachers','', 'accounts'):
        m.school?task('Thành viên trường',fmt(m.teachers.length)+' người','teachers',x.scope):
        task('Đối chiếu trường','Mở danh mục','schools','')}</div>
      ${tableFor(['Bảng học tập',m.school?'Giáo viên':'Trường học','Chờ chấm','Chờ duyệt'],list.map(r=>
       `<tr><td><button type="button" class="hub-link" data-act="open-board" data-id="${safe(r.id)}">${safe(r.name)}</button></td><td>${safe(m.school?r.teacher:shortLabel(r))}</td><td>${fmt(r.pending)}</td><td>${fmt(r.graded)}</td></tr>`).join('')||'<tr><td colspan="4">Không còn bài cần chấm hoặc duyệt.</td></tr>')}
      </div>`;
  }
  function render(c) {
    if (!active(c)) return false;
    if (!session || session.id!==c.S.meId || session.admin!==c.isAdmin()) {
      clear();
      session={id:c.S.meId,admin:c.isAdmin(),c,scope:'',tab:'home',data:null,loading:false,error:'',busy:false};
    }
    context=c;
    readState(c.S.meId);
    const x=session,root=document.getElementById('view');
    x.c=c;
    if (!x.loading && !x.error && (!x.data || (!root.querySelector('.admin-console') && Date.now()-x.loaded>60000))) void reload(x);
    const crumbs=`<div class="crumbs"><nav><span>Không gian làm việc</span><span>/</span><span class="cur">${x.admin?'Quản trị':'Nhà trường'}</span></nav><div class="crumbs-r">${c.acctChip()}</div></div>`+
      (c.ME().mustChange?'<div class="warnline row-between"><span>Hãy thay đổi mật khẩu mặc định để bảo vệ tài khoản.</span><button class="btn btn-sm btn-navy" data-act="change-pw">Đổi mật khẩu</button></div>':'');
    if (!x.data || x.loading || (!x.admin && !x.data.schools.length)) {
      root.innerHTML=`<div class="admin-console">${crumbs}<h1>Trung tâm điều hành</h1><section class="adm-management hub-pad"><p role="status">${x.error||(x.loading?'Đang tải phạm vi quản lý…':'Tài khoản chưa được gán vào trường nào.')}</p>
      ${x.loading?'':'<button class="btn btn-soft" id="hub-retry">Tải lại</button>'}
      ${!x.admin?'<button class="btn btn-ghost" data-act="tab" data-tab="mine">Bảng của tôi</button>':''}</section></div>`;
      root.querySelector('#hub-retry')?.addEventListener('click',()=>reload(x));
      if (x.admin && x.error && !x.scope) {
        rows=gather(); totals=summarize(rows);
        const fallback=document.createElement('div');
        root.querySelector('.admin-console').appendChild(fallback);
        boardList(c,fallback);
      }
      return true;
    }
    const m=snapshot(x),d=x.data;
    const admin=x.admin,school=m.school,unassigned=x.scope==='none';
    const items=tabs.filter(([id])=>{
      if(id==='schools')return admin;
      if(id==='settings')return !unassigned;
      return admin||m.leader;
    });
    if (!items.some(([id])=>id===x.tab)) x.tab=items[0][0];
    const label=items.find(([id])=>id===x.tab)[1];
    const allowedCreate=admin&&(!school||school.status==='active');
    const pick=(id,name)=>`<option value="${safe(id)}"${id===x.scope?' selected':''}>${safe(name)}</option>`;
    const choices=(admin?pick('','Toàn hệ thống'):'')+d.schools.map(s=>pick(s.id,s.name+' · '+s.code)).join('')+(admin?pick('none','Chưa liên kết'):'');
    const marker=x.id+'|'+x.scope+'|'+x.tab;
    // Keep unsaved forms in place when a background board update arrives.
    const old=root.querySelector('.admin-console');
    if (old?.dataset.section===marker && old.dataset.loaded===String(x.loaded) && ['schools','settings','teachers'].includes(x.tab)) {
      const stats=old.querySelector('.hub-stats');
      if(stats)stats.outerHTML=cards(x,m);
      if(x.tab==='teachers'&&!x.scope)c.drawMembers();
      if(x.tab==='schools'&&!x.scope){
        const list=old.querySelector('.hub-school>.hub-scroll');
        if(list)list.outerHTML=directory(m);
      }
      return true;
    }
    root.innerHTML=`<div class="admin-console" data-section="${safe(marker)}" data-loaded="${x.loaded}">
      ${crumbs}
      <header class="adm-header"><div><p class="adm-eyebrow">TƯỜNG HỌC TẬP AI</p><h1>Trung tâm điều hành</h1></div>
        <div class="adm-header-actions"><label class="hub-scope"><span>Phạm vi quản lý</span><select id="adm-school" aria-label="Phạm vi quản lý">${choices}</select></label>
        <button type="button" class="btn btn-soft" id="hub-refresh" title="Cập nhật dữ liệu trường" aria-label="Cập nhật dữ liệu trường">${c.ic('restore')}</button>
        ${allowedCreate?`<button type="button" class="btn btn-navy" data-act="new-board">${c.ic('plus')} Tạo bảng</button>`:(!admin?'<button class="btn btn-soft" data-act="tab" data-tab="mine">Bảng của tôi</button>':'')}</div>
      </header>
      ${admin||m.leader?cards(x,m):''}
      <nav class="hub-tabs" aria-label="Điều hành">${items.map(([id,name,icon])=>`<button type="button" data-jump="${id}" data-scope="${safe(x.scope)}"${id===x.tab?' aria-current="page"':''}>${c.ic(icon,'ic-sm')}${name}</button>`).join('')}</nav>
      <div id="hub-body" aria-label="${label}" role="region"></div></div>`;
    const host=root.querySelector('.admin-console'),body=root.querySelector('#hub-body');
    host.addEventListener('click',event=>{
      const link=event.target.closest('[data-jump]');
      if(!link)return;
      const {scope,jump:next,quick}=link.dataset;
      change(x,scope,next,quick);
    });
    root.querySelector('#adm-school').onchange=e=>change(x,e.target.value,x.tab);
    root.querySelector('#hub-refresh').onclick=()=>{
      if (admin) void c.refreshMembers(true);
      void reload(x);
    };
    const panel=(extra='')=>{
      const el=document.createElement('section');
      el.className='adm-management hub-pad '+extra;
      body.appendChild(el);return el;
    };
    const mount=(section,extra={})=>{
      const el=panel('hub-school');
      if(!window.TuongAiSchoolManagerUI?.mount) { el.textContent='Không tải được chức năng quản lý trường. Hãy tải lại trang.';return; }
      window.TuongAiSchoolManagerUI.mount({panel:el,state:d,section,selected:x.scope,esc:c.esc,toast:c.toast,
        myId:()=>x.id,manage:id=>change(x,id,'home'),run:(...a)=>run(x,...a),...extra});
    };
    if (x.tab==='home') panel().innerHTML=overview(x,m);
    if (x.tab==='schools') {
      if(!x.scope)mount('schools',{directory:directory(m)});
      else if (school) {
        panel().innerHTML=`<div class="hub-split"><h3>${safe(school.name)}</h3>${jump('schools','Danh mục trường','')}</div>
          <p class="meta">Mã trường <b>${safe(school.code)}</b> · ${school.status==='active'?'Đang hoạt động':'Tạm khóa'} · ${fmt(m.linked.length)} bảng đã liên kết, gồm cả bảng đã lưu trữ hoặc trong thùng rác.</p>
          <div class="row-gap">${jump('teachers','Quản lý giáo viên',x.scope)}${jump('boards','Bảng học tập',x.scope)}${jump('settings','Cấu hình trường',x.scope)}</div>`;
        mount('links');mount('audit');
      } else panel().innerHTML=`<h3>Chưa liên kết</h3><p>${fmt(rows.length)} bảng đang hoạt động và ${fmt(m.teachers.length)} giáo viên chưa thuộc trường nào.</p>${jump('schools','Đối chiếu danh mục trường','')}`;
    }
    if (x.tab==='teachers') {
      if (!x.scope) c.renderMembers(panel('hub-members'));
      else if (school) mount('teachers');
      else panel().innerHTML='<h3>Giáo viên chưa thuộc trường nào</h3>'+tableFor(['Giáo viên','Đơn vị khai báo','Môn học'],m.teachers.map(t=>`<tr><td>${safe(t.full_name||t.email)}</td><td>${safe(t.school||'—')}</td><td>${safe(t.subject||'—')}</td></tr>`).join(''))+jump('schools','Đối chiếu danh mục trường','');
    }
    if (x.tab==='boards') {
      if (admin) boardList(c,body);
      if (school && m.leader) mount('links');
    }
    if (x.tab==='reports') {
      panel().innerHTML=`<div class="hub-split"><h3>${school?safe(school.name):unassigned?'Bảng chưa liên kết':'Báo cáo theo trường'}</h3></div>
        <p class="meta">${admin?'Chỉ tính bảng đang hoạt động. Bài đăng gồm cả thông báo của giáo viên.':'Thống kê bài nộp trên các bảng đã liên kết với trường.'}</p>`+report(x,m);
      if (school && m.leader) mount('audit');
    }
    if (x.tab==='settings') {
      if (school) mount('settings');
      else if (admin) panel().innerHTML=`<h3>Cài đặt toàn hệ thống</h3><div class="hub-settings">
        <button class="btn btn-soft" data-act="ai-settings">${c.ic('gear')} Cấu hình hệ thống và AI</button>
        <button class="btn btn-soft" data-act="mb-mail-setup">${c.ic('send')} Cấu hình Gmail</button>
        <button class="btn btn-soft" data-act="agent-queue">${c.ic('spark')} Hàng chờ chấm AI</button></div>
        <p class="meta">Chọn một trường ở mục Phạm vi quản lý để cấu hình chấm AI, theo dõi tiến bộ và báo cáo lớp của trường đó.</p>`;
    }
    return true;
  }
  // Narrow the platform admin's authorized boards by verified school links.
  // A school manager's own teaching boards stay separate from school aggregates.
  function learningScope() {
    const x=session;
    if (!x?.admin || !valid(x) || !x.scope) return null;
    const links = new Map((x.data?.boards || []).map(b=>[b.boardId,b.schoolId]));
    const school = x.data?.schools.find(s=>s.id===x.scope);
    const ids = new Set();
    if (x.data && (school || x.scope==='none')) {
      for(const b of x.c.S.boards.values()) {
        if (x.scope==='none' ? !links.has(b.id) : links.get(b.id)===x.scope) ids.add(b.id);
      }
    }
    return {name:school?.name || (x.scope==='none'?'Chưa liên kết':'Cần tải lại phạm vi'), ids};
  }
  function selectedSchool() {
    const x=session;
    if (!x?.admin || !valid(x) || (!active(x.c) && !['teaching','grading','learners','reports'].includes(x.c.S.view.tab)) || x.loading || !x.data) return null;
    return x.data?.schools.find(s=>s.id===x.scope && s.status==='active') || null;
  }
  function invalidate() {
    if (!session) return;
    session.data=null;session.error='';
    if (session.admin && session.scope) void reload(session);
    else redraw(session);
  }
  function boardList(c,root) {
    const grades = [...new Set(rows.map((r) => r.grade).filter(Boolean))];
    const teachers = [...new Set(rows.map((r) => r.teacher).filter(Boolean))];
    const buttonGroup = (value, title) => '<button type="button" data-admin-view="' + value + '" aria-pressed="' + (state.view === value) + '">' + title + '</button>';
    root.innerHTML =
      '<section class="adm-management" aria-label="Quản lý danh sách bảng">' +
      '<div class="adm-management-heading"><div><h2>Danh sách bảng</h2><p>Tìm và lọc trong phạm vi đã chọn</p></div><span id="adm-count" class="adm-count" role="status"></span></div>' +
      '<div class="adm-controls"><label class="adm-search"><span class="sr">Tìm bảng, trường, giáo viên</span><span>⌕</span><input id="adm-q" type="search" value="' + safe(state.q) + '" placeholder="Tìm bảng, trường, giáo viên, môn học…"></label>' +
      '<label><span class="sr">Lọc theo khối</span><select id="adm-grade">' + options(grades, state.grade, 'Tất cả khối') + '</select></label>' +
      '<label><span class="sr">Lọc theo giáo viên</span><select id="adm-teacher">' + options(teachers, state.teacher, 'Tất cả giáo viên') + '</select></label>' +
      '<label><span class="sr">Sắp xếp</span><select id="adm-sort">' + sortModes.map(([value, title]) => '<option value="' + value + '"' + (state.sort === value ? ' selected' : '') + '>' + safe(title) + '</option>').join('') + '</select></label></div>' +
      '<div class="adm-toolbar"><div class="adm-quick" role="group" aria-label="Bộ lọc nhanh">' +
      [['all', 'Tất cả'], ['pending', 'Chờ chấm'], ['graded','AI đã chấm'], ['approved','Đã duyệt'], ['recent', '7 ngày gần đây'], ['uncategorized', 'Chưa phân loại'], ['pinned', 'Đã ghim']].map(([value, title]) => '<button type="button" data-admin-quick="' + value + '" aria-pressed="' + (state.quick === value) + '">' + title + '</button>').join('') +
      '</div><div class="adm-views" role="group" aria-label="Kiểu hiển thị">' + buttonGroup('list', '☷ Danh sách') + buttonGroup('cards', '▦ Thẻ') + buttonGroup('groups', '≡ Nhóm trường') + '</div></div>' +
      '<div id="adm-results" aria-live="polite"></div>' +
      '<p class="adm-note">Ghim, bộ lọc và thứ tự thủ công được lưu riêng trên trình duyệt này, không thay đổi bảng hay giao diện giáo viên. Trong chế độ thủ công, kéo thả hàng trên máy tính hoặc dùng mũi tên ↑ ↓.</p></section>';
    root.querySelector('#adm-q').addEventListener('input', (event) => {
      state.q = event.target.value; saveState(); draw();
    });
    const selectors = { 'adm-grade': 'grade', 'adm-teacher': 'teacher', 'adm-sort': 'sort' };
    Object.entries(selectors).forEach(([id, key]) => {
      root.querySelector('#' + id).addEventListener('change', (event) => {
        state[key] = event.target.value; saveState(); draw();
      });
    });
    root.querySelector('.adm-management').addEventListener('click', (event) => {
      const quick = event.target.closest('[data-admin-quick]');
      const view = event.target.closest('[data-admin-view]');
      const pin = event.target.closest('[data-admin-pin]');
      const movement = event.target.closest('[data-admin-move]');
      if (quick) {
        state.quick = quick.dataset.adminQuick; saveState();
        root.querySelectorAll('[data-admin-quick]').forEach((el) => el.setAttribute('aria-pressed', String(el === quick)));
        draw();
      } else if (view) {
        state.view = view.dataset.adminView; saveState();
        root.querySelectorAll('[data-admin-view]').forEach((el) => el.setAttribute('aria-pressed', String(el === view)));
        draw();
      } else if (pin) {
        const id = pin.dataset.adminPin;
        state.pinned = isPinned(id) ? state.pinned.filter((x) => x !== id) : [...state.pinned, id];
        saveState(); draw();
      } else if (movement) {
        const source = movement.dataset.id, ids = filtered().map((r) => r.id);
        const index = ids.indexOf(source), next = index + (movement.dataset.adminMove === 'up' ? -1 : 1);
        if (index >= 0 && next >= 0 && next < ids.length) moveTo(source, ids[next]);
      } else if (event.target.closest('[data-admin-reset]')) reset();
    });
    draw();
    return true;
  }
  window.TuongAiAdminConsole = { render, clear, invalidate, selectedSchool, learningScope };
})();
