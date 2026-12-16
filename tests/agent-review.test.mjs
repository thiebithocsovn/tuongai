import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { stripTypeScriptTypes } from 'node:module';
import * as parallel from '../supabase/functions/tuongai/review-parallel.ts';
import * as agent from '../supabase/functions/tuongai/agent-review.ts';
import * as autoGrade from '../supabase/functions/tuongai/auto-grade-retry.ts';
import * as visibility from '../supabase/functions/tuongai/student-visibility.ts';
import * as references from '../supabase/functions/tuongai/answer-reference.ts';
import * as schoolManager from '../supabase/functions/tuongai/school-manager.ts';

const server = fs.readFileSync(new URL('../supabase/functions/tuongai/index.ts', import.meta.url), 'utf8');
const agentSource = fs.readFileSync(new URL('../supabase/functions/tuongai/agent-review.ts', import.meta.url), 'utf8');
const html = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const asJson = (value) => JSON.parse(JSON.stringify(value));
const analysis = {
  summary: 'Kiểm tra bình phương của một tổng', feedback: 'Em hãy khai triển theo phép nhân.',
  errors: [
    { id: 'e1', title: 'Thiếu tích đôi', skill: 'Hằng đẳng thức', evidence: '(a+b)² = a²+b²', hypothesis: 'Nhầm quy tắc' },
    { id: 'e2', title: 'Sai dấu', skill: 'Quy tắc dấu', evidence: 'Dòng 2', hypothesis: 'Chưa rõ' },
  ],
};
const exercise = { errorId: 'e1', question: 'Khai triển (x+4)²', hint: 'Viết thành tích hai nhị thức', expectedAnswer: 'x²+8x+16', successCriteria: 'Có tích đôi' };
const token = 'student-device-token-0001';
const board = { id: 'board-1', owner: 'teacher-1', code: 'AGTEST', shared: true, trashed: false, auto_grade: true, assignment: { maxScore: 10 }, columns: [] };

function setup({ v2 = false, serverAI = false, onModelCall } = {}) {
  const activeBoard = structuredClone(board);
  activeBoard.assignment.agentReviewV2 = v2;
  const posts = [];
  const profiles = ['teacher-1', 'teacher-2'].map((id) => ({ id, full_name: id, role: 'teacher', status: 'active' }));
  const due = [], tasks = [], prompts = [];
  const cronToken = 'worker-test-token-'.repeat(3);
  const rows = { posts, profiles, boards: [activeBoard], app_config: [], practice_submissions: [], school_manager_boards: [], school_manager_schools: [], agent_review_parallel_control: [{id:true}] };
  if (serverAI) rows.app_config.push({ key: 'gemini_key', value: 'fixture-key' }, { key: 'agent_review_cron_token', value: cronToken });
  let handler, paused = false;
  const slots = new Set();
  const db = {
    auth: { getUser: async (id) => ({ data: { user: profiles.find((p) => p.id === id) } }) },
    from(table) {
      const filters = [];
      let input, patch;
      const result = () => {
        if (input) { rows[table].push({ ...input, created_at: new Date().toISOString() }); return structuredClone(rows[table].at(-1)); }
        const selected = rows[table].filter((r) => filters.every((f) => f(r)));
        if (patch) selected.forEach(row => Object.assign(row, patch));
        return structuredClone(selected);
      };
      return {
        update(value) { patch = value; return this; }, select() { return this; }, order() { return this; }, range() { return this; }, limit() { return this; },
        eq(key, value) { filters.push((r) => r[key] === value); return this; },
        not(key) { assert.equal(key, 'teacher->>approvedAt'); filters.push((r) => !!r.teacher?.approvedAt); return this; },
        in(key, values) { filters.push((r) => values.includes(r[key])); return this; }, insert(row) { input = row; return this; },
        async single() { const data = result(); return { data: input ? data : data[0] }; },
        async maybeSingle() { return { data: result()[0] || null }; },
        then(resolve) { resolve({ data: result() }); },
      };
    },
    async rpc(name, args) {
      if (name === 'claim_agent_review_slot') { if (paused || slots.size >= 3) return {data:0}; slots.add(args.p_token); return {data:1}; }
      if (name === 'release_agent_review_slot') { slots.delete(args.p_token); return {data:null}; }
      if (name === 'pause_agent_review_parallel') { paused=true; return {data:null}; }
      if (name === 'agent_review_parallel_state') return {data:{parallelism:3,active:0,pausedUntil:0}};
      if (name === 'agent_review_v2_due_posts') return { data: due.map(post_id => ({ post_id })) };
      assert.ok(['update_post_teacher_if_unchanged', 'update_agent_review_v2_if_unchanged'].includes(name));
      if (name === 'update_agent_review_v2_if_unchanged' && !agent.v2EligibleBoard(activeBoard)) return { data: false };
      const p = posts.find((row) => row.id === args.p_id && row.owner === args.p_owner && row.board_id === args.p_board);
      if (!p || JSON.stringify(p.teacher ?? null) !== JSON.stringify(args.p_expected_teacher) ||
          JSON.stringify([p.body, p.images, p.attachments]) !== JSON.stringify(args.p_expected_work)) return { data: false };
      p.teacher = asJson(args.p_teacher);
      return { data: true };
    },
  };
  const compiled = stripTypeScriptTypes(server.replace(/^import [\s\S]*?;\n/gm, ''), { mode: 'transform' });
  vm.runInNewContext(compiled, {
    ...parallel, ...agent, ...autoGrade, ...references, ...visibility, ...schoolManager, publicPost: visibility.studentPost, crypto, Request, Response, TextEncoder, AbortSignal,
    createClient: () => db, Deno: { env: { get: () => '' }, serve: (fn) => { handler = fn; } },
    ...(serverAI ? {
      EdgeRuntime: { waitUntil: (task) => tasks.push(task) },
      fetch: async (url, init) => {
        assert.match(url, /^https:\/\/generativelanguage\.googleapis\.com\//);
        prompts.push(JSON.parse(init.body).contents[0].parts.at(-1).text);
        if (onModelCall) return await onModelCall();
        const result = { ...analysis, suggestedScore: 0, scoreReason: 'Thiếu tích đôi trong câu duy nhất.' };
        return Response.json({ candidates: [{ content: { parts: [{ text: JSON.stringify(result) }] } }] });
      },
    } : {}),
  });
  const call = async (action, input, user, headers = {}) => {
    const response = await handler(new Request('https://example.test/functions/v1/tuongai', {
      method: 'POST', headers: user ? { ...headers, authorization: 'Bearer ' + user } : headers,
      body: JSON.stringify({ action, ...input }),
    }));
    return { status: response.status, body: await response.json() };
  };
  const submit = () => call('student_submit', { code: board.code, name: 'Học sinh thử', token, text: '(a+b)² = a²+b²' });
  const review = (id, operation, input = {}, user = board.owner) => call('agent_review', { post_id: id, operation, ...input }, user);
  const tick = async () => {
    const result = await call('agent_review_tick', {}, '', { 'x-agent-review-tick': cronToken });
    await Promise.all(tasks);
    result.body.processed = rows.agent_review_parallel_control[0].last_processed || 0;
    return result;
  };
  return { submit, review, call, tick, posts, activeBoard, due, tasks, prompts };
}

test('AgentReview runs from student submission to private analysis, teacher approval and assigned practice', async () => {
  const { submit, review, call, posts } = setup();
  const sent = await submit();
  assert.equal(sent.status, 200, JSON.stringify(sent.body));
  const id = sent.body.post.id;
  assert.equal(sent.body.post.teacher.assist, undefined);
  assert.deepEqual(posts[0].teacher.assist.agentReview, { kind: 'analysis', status: 'pending' });
  assert.equal((await review(id, 'claim', {}, '')).status, 401);
  assert.equal((await review(id, 'claim', {}, 'teacher-2')).status, 403);
  const [left, right] = await Promise.all([review(id, 'claim'), review(id, 'claim')]);
  const jobs = [left, right].map((x) => x.body.job).filter(Boolean);
  assert.equal(jobs.length, 1);
  const draftResult = await review(id, 'complete', { lease: jobs[0].lease, result: analysis, model: 'test-model' });
  assert.equal(draftResult.status, 200);
  const draft = draftResult.body.teacher.assist.a;
  assert.equal(draft.review.status, 'draft');
  assert.equal(draft.analysis.errors[0].decision, 'pending');
  const ownFeed = () => call('student_feed', { code: board.code, token });
  assert.deepEqual((await ownFeed()).body.posts[0].practice, []);
  assert.equal((await ownFeed()).body.posts[0].teacher.assist, undefined);
  assert.equal((await review(id, 'claim')).body.job, null);

  const approval = { draft_id: draft.id, score: 7, feedback: 'Em luyện lại hằng đẳng thức.' };
  const decisions = [
    { id: 'e1', decision: 'confirmed', teacherCause: 'Nhầm bình phương của một tổng', verificationEvidence: 'Em giải thích rằng bình phương từng hạng tử.' },
    { id: 'e2', decision: 'insufficient' },
  ];
  assert.equal((await review(id, 'approve', { ...approval, decisions: [{ ...decisions[0], verificationEvidence: '' }, decisions[1]] })).status, 400);
  const approved = await review(id, 'approve', { ...approval, decisions });
  assert.equal(approved.status, 200);
  assert.equal(approved.body.teacher.by, board.owner);
  assert.equal((await review(id, 'approve', { ...approval, decisions })).status, 409);
  const practice = (await review(id, 'claim')).body.job;
  assert.equal(practice.kind, 'practice');
  const invalid = await review(id, 'complete', { lease: practice.lease, result: { exercises: [{ ...exercise, errorId: 'e2' }] } });
  assert.equal(invalid.status, 502);
  const generated = await review(id, 'complete', { lease: practice.lease, result: { exercises: [exercise, { ...exercise, errorId: 'e2' }] } });
  assert.equal(generated.status, 200);
  const pack = generated.body.teacher.assist.a.practice;
  assert.equal(pack.status, 'draft');
  assert.deepEqual(pack.exercises.map((e) => e.errorId), ['e1']);
  assert.deepEqual((await ownFeed()).body.posts[0].practice, []);
  posts[0].teacher.assist.a.practice.status = 'assigned';
  const pupil = (await ownFeed()).body.posts[0];
  assert.equal(pupil.teacher.score, 7);
  assert.equal(pupil.practice[0].exercises[0].question, exercise.question);
  assert.equal(pupil.practice[0].exercises[0].expectedAnswer, undefined);
  assert.equal(pupil.teacher.assist, undefined);
  const peer = (await call('student_feed', { code: board.code, token: 'other-student-token-0002' })).body.posts[0];
  assert.equal(peer.teacher.score, undefined);
  assert.deepEqual(peer.practice, []);
});

test('V2 queues attachment-only submissions without approving a grade', () => {
  const p = {
    by: 'hs', body: '', images: [], attachments: [{ name: 'bai-lam.docx', path: 'private/file.docx' }],
    teacher: { assist: { agentReview: agent.pendingReviewJob('analysis') } },
  };
  assert.equal(agent.claimableReviewJob(p, board, false), 'analysis');
  assert.equal(p.teacher.approvedAt, undefined);
});
test('V2 automatically drafts a score, causes and feedback, then publishes the teacher decision privately', async () => {
  const { submit, review, call, posts, tasks, prompts } = setup({ v2: true, serverAI: true });
  const sent = await submit();
  assert.equal(sent.status, 200);
  const id = sent.body.post.id;
  assert.equal(sent.body.post.teacher.score, undefined);
  assert.equal(sent.body.post.teacher.note, undefined);
  await Promise.all(tasks.splice(0));
  const draft = posts[0].teacher.assist.a;
  assert.equal(draft.analysis.suggestedScore, 0);
  assert.equal(draft.analysis.scoreReason, 'Thiếu tích đôi trong câu duy nhất.');
  assert.equal(draft.review.score, null);
  assert.equal(draft.review.feedback, analysis.feedback);
  assert.equal(draft.analysis.errors[0].hypothesis, analysis.errors[0].hypothesis);
  assert.equal(draft.analysis.errors[0].teacherCause, '');
  assert.match(prompts[0], /suggestedScore từ 0 đến 10 điểm/);
  const overview = await call('agent_review_queue', { operation: 'overview' }, board.owner);
  assert.equal(overview.body.items[0].suggestedScore, 0);
  assert.equal(overview.body.items[0].pendingErrors, 2);
  const ownResult = () => call('student_mine', { code: board.code, token });
  const before = (await ownResult()).body.posts[0];
  assert.equal(before.teacher.score, undefined);
  assert.equal(before.teacher.note, undefined);
  assert.equal(before.teacher.assist, undefined);
  const approval = { draft_id: draft.id, score: 8.25, feedback: 'Em hãy bổ sung tích đôi khi khai triển.' };
  assert.equal((await review(id, 'approve', approval)).status, 400);
  const decisions = [
    { id: 'e1', decision: 'confirmed', teacherCause: 'Chưa áp dụng tính phân phối', verificationEvidence: 'Em đã giải thích cách khai triển.' },
    { id: 'e2', decision: 'insufficient' },
  ];
  const approved = await review(id, 'approve', { ...approval, decisions });
  assert.equal(approved.status, 200);
  assert.equal(approved.body.teacher.assist.a.analysis.errors[0].teacherCause, decisions[0].teacherCause);
  const pupil = (await ownResult()).body.posts[0];
  assert.equal(pupil.teacher.score, approval.score);
  assert.equal(pupil.teacher.note, approval.feedback);
  assert.equal(pupil.teacher.assist, undefined);
  const peer = (await call('student_feed', { code: board.code, token: 'another-student-token' })).body.posts[0];
  assert.equal(peer.teacher.score, undefined);
  assert.equal(peer.teacher.note, undefined);
  await Promise.all(tasks);
});

test('V2 starts untouched work after a board is opted in, and never claims a paused or published submission', async () => {
  const { posts, activeBoard, due, tick, review, prompts } = setup({ serverAI: true });
  posts.push({
    id: 'old-ungraded', board_id: board.id, owner: board.owner, by: 'hs',
    body: '2x = 4 ⇒ x = 1', images: [], attachments: [], teacher: null,
  });
  due.push(posts[0].id);
  assert.equal((await tick()).body.processed, 0);
  assert.equal((await review(posts[0].id, 'run_analysis')).body.started, false);
  activeBoard.assignment.agentReviewV2 = true;
  assert.equal((await review(posts[0].id, 'claim')).body.job, null);
  assert.equal((await tick()).body.processed, 1);
  assert.equal(posts[0].teacher.assist.a.review.status, 'draft');
  assert.equal(posts[0].teacher.assist.agentReview.v2, true);
  assert.equal(prompts.length, 1);
  assert.equal((await tick()).body.processed, 0);
  const pending = { by: 'hs', body: 'Bài đang chờ', teacher: { assist: { agentReview: agent.pendingReviewJob('analysis', true) } } };
  assert.equal(agent.claimableReviewJob(pending, activeBoard, false), 'analysis');
  assert.equal(agent.claimableReviewJob({ ...pending, teacher: { ...pending.teacher, approvedAt: 1 } }, activeBoard, false), null);
  activeBoard.assignment.agentReviewV2 = false;
  assert.equal(agent.claimableReviewJob(pending, activeBoard, false), null);
});
test('V2 schedules only an authenticated server worker and reads source documents', () => {
  assert.match(server, /agent_review_cron_token/);
  assert.match(server, /x-agent-review-tick/);
  assert.match(server, /agent_review_v2_due_posts/);
  assert.match(server, /reviewPool\(posts, REVIEW_PARALLELISM/);
  assert.match(server, /readOfficeText/);
  assert.match(server, /application\/pdf/);
  assert.match(server, /!v2EligibleBoard\(b\)/);
});


test('failed jobs require a retry and an older lease cannot publish a draft', async () => {
  const { submit, review } = setup();
  const id = (await submit()).body.post.id;
  const old = (await review(id, 'claim')).body.job;
  assert.equal((await review(id, 'fail', { lease: old.lease })).status, 200);
  assert.equal((await review(id, 'claim')).body.job, null);
  const current = (await review(id, 'claim', { retry: true })).body.job;
  assert.notEqual(current.lease, old.lease);
  assert.equal((await review(id, 'complete', { lease: old.lease, result: analysis })).status, 409);
  assert.equal((await review(id, 'complete', { lease: current.lease, result: analysis })).status, 200);
});

test('the automatic browser worker uses the shared lease and Firebase when no server key exists', async () => {
  const { submit, posts } = setup();
  const id = (await submit()).body.post.id;
  const row = posts[0], post = { ...row, boardId: row.board_id, text: row.body, ownerAcc:row.owner };
  let modelCalls = 0, snapshot = post.teacher;
  const CAP = { reviewConfigured:true, aiReady:false, sb:{ rpc: async (name, args) => {
    assert.equal(name, 'update_post_teacher_if_unchanged');
    assert.deepEqual(asJson(args.p_expected_teacher), asJson(snapshot));
    assert.equal(args.p_expected_work[0], row.body);
    snapshot=args.p_teacher;
    return {data:true};
  } } };
  const {S,gradePost} = gradingClient([post], null, {
    CAP, clientProv:()=>true,schoolManagerFeatureAllowed:async()=>true,now:Date.now,uuid:()=>crypto.randomUUID(),
    multiSkill:()=>({id:'legacy'}),asDefaults:()=>({}),uid:()=>crypto.randomUUID(),assistCtxOf:x=>x,
    gradeGoogle:async (work,_b,_signal,forceFirebase)=>{
      assert.equal(snapshot.assist.agentReview.status,'running');
      assert.equal(work.text,'(a+b)² = a²+b²');
      assert.equal(forceFirebase,true);
      modelCalls++;
      return {diem:6,diem_toi_da:10,nhan_xet:'Kiểm tra lại tích chéo.'};
    }
  });
  S.meId=board.owner;
  const worker = html.slice(html.indexOf('function adoptTeacherPatch('), html.indexOf('const asLocal ='));
  const run = vm.runInNewContext(worker + '\nrunAgentReview', {
    S,CAP,gradePost,isGV:()=>true,getPost:key=>S.posts.get(key),getBoard:()=>board,canManage:()=>true,
    asSaved:p=>p?.teacher?.assist,setInterval(){},setTimeout(){return 1;},document:{addEventListener(){}},window:{addEventListener(){}}
  });
  assert.equal(await run(id),true);
  assert.equal(await run(id),false);
  assert.equal(modelCalls,1);
  assert.equal(S.posts.get(id).teacher.assist.a.review.status,'draft');
  assert.equal(S.posts.get(id).teacher.approvedAt,undefined);
});

test('V2 private audit remains bounded and never includes student work', () => {
  let a = { agentReview: agent.pendingReviewJob('analysis') };
  for (let i = 0; i < 55; i++) a = agent.reviewAudit(a, 'claimed', 'analysis', 'server', 'rate_limited', 1000 + i);
  assert.equal(a.agentAudit.length, 40);
  assert.equal(a.agentAudit[0].at, 1015);
  assert.equal(a.agentAudit.at(-1).code, 'rate_limited');
  assert.equal(JSON.stringify(a).includes('(a+b)'), false);
});
test('V2 teacher dashboard only reveals operational metadata', () => {
  const post = { id: 'p', board_id: 'b', student_name: 'Học sinh thử', created_at: '2026-11-10',
    body: 'PRIVATE-STUDENT-ANSWER', student_token: 'PRIVATE-TOKEN',
    teacher: { assist: {
      agentReview: { kind: 'analysis', status: 'ready', attempts: 1 },
      agentAudit: [{ at: 1, event: 'completed', kind: 'analysis', actor: 'server', code: '' }],
      a: { review: { status: 'draft' }, analysis: { errors: [{ decision: 'pending' }] } },
    } } };
  const item = agent.reviewDashboardItem(post, { ...board, name: 'Bảng thử' });
  assert.equal(item.status, 'ready');
  assert.equal(item.reviewStatus, 'draft');
  assert.equal(item.audit.length, 1);
  assert.equal(JSON.stringify(item).includes('PRIVATE-'), false);
});

test('V2 dashboard renders an empty queue and opens each listed submission', async () => {
  const refresh = {}, start = {}, message = {};
  let buttons = [];
  let rendered = '';
  const out = {
    set innerHTML(markup) {
      rendered = markup;
      buttons = [...markup.matchAll(/data-open-agent-post="([^"]+)"/g)].map(([, id]) => ({
        dataset: { openAgentPost: id },
      }));
    },
    querySelector: () => buttons[0] ?? null,
    querySelectorAll: () => buttons,
  };
  const elements = { '#arv2-retry': {}, '#arv2-parallel': {}, '#arv2-refresh': refresh, '#arv2-start': start, '#arv2-message': message, '#arv2-data': out };
  const opened = [];
  let items = [];
  const selectors = html.match(/^const \$\$? = .*$/gm).join('\n');
  const dashboard = html.slice(html.indexOf('function openAgentReviewDashboard()'), html.indexOf('async function schoolManagerFeatureAllowed'));
  const open = vm.runInNewContext(selectors + '\n' + dashboard + '\nopenAgentReviewDashboard', {
    isGV: () => true, S: {}, esc: String, fmt: String, aiMsg: (error) => error.message, setInterval() {},
    openModal: () => ({ el: { querySelector: (selector) => elements[selector] }, close() {} }),
    api: async (action, { operation }) => {
      assert.equal(action, 'agent_review_queue');
      assert.equal(operation, 'overview');
      return { items, counts: { pending: items.length }, aiReady: true };
    },
    getPost: (id) => items.find((item) => item.id === id),
    openDetail: (id, edit, focus) => opened.push([id, edit, focus]),
  });

  open();
  await new Promise(setImmediate);
  assert.match(message.textContent, /^Chưa có bài chấm tự động/);
  assert.equal(start.disabled, true);

  items = [{ id: 'p1', status: 'pending' }, { id: 'p2', status: 'ready', reviewStatus: 'draft', suggestedScore: 0, maxScore: 10 }];
  await refresh.onclick();
  assert.match(message.textContent, /tự xử lý 2 bài đang chờ/);
  assert.match(rendered, /Điểm đề xuất 0 \/ 10/);
  assert.match(rendered, /Duyệt bản nháp/);
  assert.equal(start.disabled, false);
  for (const button of buttons) button.onclick();
  assert.deepEqual(opened, [['p1', false, 'agent-review'], ['p2', false, 'agent-review']]);
});

test('V2 opt-in boundary and teacher-scoped queue are present in backend', () => {
  assert.match(agentSource, /board\.assignment\?\.agentReviewV2 === true/);
  assert.match(server, /\.eq\("owner", owner\)\.eq\("by", "hs"\)/);
  assert.match(server, /case "agent_review_queue": return await handleAgentReviewQueue\(body, needActive\(me\)\)/);
  assert.match(server, /case "assign":/);
  assert.match(html, /id="bf-agent-v2"/);
  assert.match(html, /Hàng chờ chấm AI/);
});

test('server queue overlaps three model requests and completes a bounded six-job batch', async()=>{
  let active=0,peak=0;
  const app=setup({v2:true,serverAI:true,onModelCall:async()=>{
    active++;peak=Math.max(peak,active);
    await new Promise(resolve=>setTimeout(resolve,12));
    active--;
    return Response.json({candidates:[{content:{parts:[{text:JSON.stringify({...analysis,suggestedScore:6})}]}}]});
  }});
  for(let n=0;n<6;n++) {
    app.posts.push({id:'pool-'+n,owner:board.owner,board_id:board.id,by:'hs',body:'x^2',images:[],attachments:[],teacher:{assist:{agentReview:agent.pendingReviewJob('analysis',true)}}});
    app.due.push('pool-'+n);
  }
  const result=await app.tick();
  assert.equal(peak,3);
  assert.equal(app.prompts.length,6);
  assert.equal(result.body.processed,6);
  assert.ok(app.posts.every(post=>post.teacher.assist.a.review.status==='draft' && !post.teacher.approvedAt));
});

test('saved AI grades become attributed drafts without another model call or changing the grade',async()=>{
  const app=setup({v2:true,serverAI:true});
  const ai={diem:7,diem_toi_da:10,nhan_xet:'Em cần kiểm tra dấu.',loi_sai:[]};
  app.posts.push({id:'cached',owner:board.owner,board_id:board.id,by:'hs',body:'Bài đã chấm',images:[],attachments:[],ai,ai_at:'2026-11-10T01:00:00Z',teacher:{assist:{agentReview:{kind:'analysis',status:'failed',attempts:3,v2:true}}}});
  app.due.push('cached');
  await app.tick();
  assert.equal(app.prompts.length,0);
  assert.deepEqual(app.posts[0].ai,ai);
  assert.equal(app.posts[0].teacher.assist.a.source.kind,'saved_ai');
  assert.equal(app.posts[0].teacher.assist.a.review.status,'draft');
  assert.equal(app.posts[0].teacher.assist.agentReview.status,'ready');
  assert.equal(app.posts[0].teacher.approvedAt,undefined);
});

test('429 cooldown stops subsequent waves while retaining unclaimed pending work',async()=>{
  const app=setup({v2:true,serverAI:true,onModelCall:async()=>{
    await new Promise(setImmediate);
    return Response.json({error:{message:'Quota exceeded'}},{status:429});
  }});
  for(let n=0;n<8;n++) {
    app.posts.push({id:'quota-'+n,owner:board.owner,board_id:board.id,by:'hs',body:'x^2',images:[],attachments:[],teacher:{assist:{agentReview:agent.pendingReviewJob('analysis',true)}}});
    app.due.push('quota-'+n);
  }
  await app.tick();
  assert.ok(app.prompts.length<=3);
  assert.equal(app.posts.filter(post=>post.teacher.assist.agentReview.status==='pending').length,5);
  assert.ok(app.posts.every(post=>!post.teacher.approvedAt && !post.teacher.assist.a));
});
/* Unified grading in the real handlers. No network, credentials or real student data. */
test('manual mode, single and batch share one lease, one draft and one private approval', async () => {
  const { submit, call, review, posts, activeBoard, prompts } = setup({v2:true,serverAI:true});
  activeBoard.auto_grade=false;
  const id=(await submit()).body.post.id;
  const request=(trigger='manual',expected='')=>call('grade_draft',{post_id:id,trigger,expected},board.owner);
  assert.equal(prompts.length,0);
  assert.equal((await call('grade_draft',{post_id:id},'teacher-2')).status,403);
  const both=await Promise.all([request(),request('batch')]);
  assert.ok(both.some(r=>r.body.state==='ready'), JSON.stringify(both));
  assert.equal(prompts.length,1);
  const first=posts[0].teacher.assist.a;
  assert.equal(first.analysis.suggestedScore,0);
  assert.equal(first.review.score,null);
  assert.equal(posts[0].ai,undefined);
  assert.equal((await request()).body.state,'ready');
  assert.equal((await request('regrade','stale')).status,409);
  assert.equal(prompts.length,1);
  assert.equal((await request('regrade',first.id)).body.state,'ready');
  const second=posts[0].teacher.assist.a;
  assert.notEqual(second.id,first.id);
  assert.equal(posts[0].teacher.assist.history[0].id,first.id);
  assert.equal((await request('regrade',first.id)).status,409);
  const decisions=second.analysis.errors.map(e=>({id:e.id,decision:'insufficient'}));
  assert.equal((await review(id,'approve',{draft_id:second.id,score:8,feedback:'Đã kiểm tra',decisions})).status,200);
  assert.equal((await request('regrade',second.id)).body.state,'approved');
  assert.equal((await request('batch')).body.state,'approved');
  assert.equal(posts[0].teacher.score,8);
  assert.equal(prompts.length,2);
  const other=(await call('student_feed',{code:board.code,token:'other-test-token-98765'})).body.posts[0];
  assert.equal(other.teacher.note,undefined);
  assert.equal(other.teacher.assist,undefined);
});
test('automatic, explicit and batch requests reuse the same result on both board generations',async()=>{
  for (const v2 of [true,false]) {
    const {call,submit,prompts,posts,tasks}=setup({v2,serverAI:true});
    const id=(await submit()).body.post.id;
    await Promise.all(tasks);
    for(const trigger of ['manual','batch']){
      const r=await call('grade_draft',{post_id:id,trigger},board.owner);
      assert.equal(r.body.state,'ready',JSON.stringify(r.body));
      assert.equal(r.body.teacher.assist.a.id,posts[0].teacher.assist.a.id);
    }
    assert.equal(prompts.length,1);
    assert.equal(posts[0].teacher.approvedAt,undefined);
    assert.equal((await call('grade',{post_id:id},board.owner)).status,409);
  }
});
test('new grading cannot process announcements, archived boards, or published zero marks',async()=>{
  const {call,submit,prompts,posts,activeBoard}=setup({serverAI:true});
  activeBoard.auto_grade=false;
  const post_id=(await submit()).body.post.id;
  const run=()=>call('grade_draft',{post_id},board.owner);
  activeBoard.archived=true;
  assert.equal((await run()).status,403);
  activeBoard.archived=false;
  Object.assign(posts[0],{by:'gv',teacher:{postType:'announcement'}});
  assert.equal((await run()).status,403);
  posts[0].teacher={postType:'student_work',score:0,approvedAt:123};
  assert.equal((await run()).body.state,'approved');
  assert.equal(prompts.length,0);
  posts[0].teacher={postType:'student_work'};
  assert.equal((await run()).body.state,'ready');
  assert.equal(prompts.length,1);
});
test('a failed regrade keeps the previous draft and an intervening edit wins',async()=>{
  let n=0;
  const {call,submit,posts,activeBoard}=setup({serverAI:true,onModelCall:async()=>{
    n++;
    if(n===2)return new Response('unavailable',{status:500});
    if(n===3)posts[0].body='Bài mới';
    return Response.json({candidates:[{content:{parts:[{text:JSON.stringify(analysis)}]}}]});
  }});
  activeBoard.auto_grade=false;
  const post_id=(await submit()).body.post.id;
  const run=(trigger,expected)=>call('grade_draft',{post_id,trigger,expected},board.owner);
  assert.equal((await run('manual')).status,200);
  const first=posts[0].teacher.assist.a;
  assert.ok((await run('regrade',first.id)).status>=400);
  assert.equal(posts[0].teacher.assist.a.id,first.id);
  assert.equal((await run('regrade',first.id)).status,409);
  assert.equal(posts[0].teacher.assist.a.id,first.id);
  assert.equal(posts[0].teacher.score,undefined);
});
function gradingClient(rows,api,extra={}) {
  const S={grading:new Set(),posts:new Map(rows.map(p=>[p.id,p])),batch:null};
  const b={id:'b',autoGrade:true,assignment:{agentReviewV2:true}};
  const src=html.slice(html.indexOf('function gradeState('),html.indexOf('/* ---------- cài đặt hệ thống'));
  const ctx={
    S,CAP:{aiReady:true,unifiedReview:true},isGV:()=>true,canManage:()=>true,api,
    isTeacherAnnouncement:p=>p.teacher?.postType==='announcement', reviewPosts:()=>[...S.posts.values()],
    getPost:id=>S.posts.get(id),getBoard:()=>b,renderSoon(){},toast(){},aiMsg:e=>e.message,STOP_CODES:new Set(),
    canon:JSON.stringify,adoptTeacherPatch:(id,_,teacher)=>S.posts.set(id,{...S.posts.get(id),teacher}),
    clientProv:()=>false,AbortController,DEMO_ID:'demo',...extra
  };
  return {S,b,...vm.runInNewContext(src+'\n;({gradePost,gradeState,gradeAll,batchCandidates})',ctx)};
}
test('batch count matches selection, double click coalesces and reviewed items never run',async()=>{
  const candidates=[{}, {approvedAt:42,score:0},{assist:{a:{id:'draft'}}},
    {assist:{agentReview:{kind:'analysis',status:'running',until:Date.now()+180000}}},
    {postType:'announcement'}, {assist:{agentReview:{kind:'analysis',status:'failed'}}}]
    .map((teacher,i)=>({id:'p'+i,boardId:'b',text:'bài',by:'hs',teacher}));
  const calls=[];
  const {b,gradeAll,gradePost,batchCandidates,S}=gradingClient(candidates,async (action,arg)=>{
    calls.push([action,arg.post_id]);
    return {state:'ready',teacher:{assist:{a:{id:arg.post_id}}}};
  });
  assert.deepEqual(asJson(batchCandidates(b)).map(p=>p.id),['p0','p5']);
  const [summary,second]=await Promise.all([gradeAll(b),gradePost('p0')]);
  assert.equal(second,'skipped');
  assert.equal(summary.success,2);
  assert.deepEqual(calls,[['grade_draft','p0'],['grade_draft','p5']]);
  assert.equal(batchCandidates(b).length,0);
  assert.equal(S.grading.size,0);
  assert.equal(S.batch,null);
});
test('live V2 worker compatibility queues through run_analysis without issuing a direct grade',async()=>{
  const calls=[];
  const {gradePost}=gradingClient([{id:'p',by:'hs',boardId:'b',text:'bài'}],async(a,arg)=>{
    calls.push([a,arg.operation]);return {started:true};
  },{CAP:{aiReady:true}});
  assert.equal(await gradePost('p'),'queued');
  assert.deepEqual(calls,[['agent_review','run_analysis']]);
});
test('personal model uses the same CAS lease and aborts safely if student work changes',async()=>{
  for(const stale of [false,true]) {
    let model=0, teacher=null, body='Bài';
    const {gradePost,S}=gradingClient([{id:'p',by:'hs',boardId:'b',text:body,teacher,images:[{k:'s',path:'x'}]}],null,{
      clientProv:()=>true,schoolManagerFeatureAllowed:async()=>true,now:Date.now,uuid:()=>crypto.randomUUID(),
      aiNow:()=>'personal',multiSkill:()=>({id:'legacy'}),asDefaults:()=>({}),uid:()=>crypto.randomUUID(),assistCtxOf:x=>x,
      gradeGoogle:async()=>{model++;if(stale)body='new';return {diem:8,diem_toi_da:10,nhan_xet:'Đã đọc bài'};},
      CAP:{aiReady:false,sb:{rpc:async(name,args)=>{
        assert.equal(name,'update_post_teacher_if_unchanged');
        assert.deepEqual(asJson(args.p_expected_work[1]),[{path:'x'}]);
        if(body!==args.p_expected_work[0] || JSON.stringify(teacher)!==JSON.stringify(args.p_expected_teacher))return {data:false};
        teacher=args.p_teacher;return {data:true};
      }}}
    });
    if(stale)await assert.rejects(gradePost('p'),/thay đổi/);
    else {
      assert.equal(await gradePost('p'),'ready');
      assert.equal(teacher.assist.a.analysis.suggestedScore,8);
      assert.equal(await gradePost('p'),'skipped');
    }
    assert.equal(model,1);
    assert.equal(S.grading.size,0);
    assert.equal(teacher.approvedAt,undefined);
    assert.equal(!!teacher.assist.a,!stale);
  }
});

test('a common server key uses one grading engine even on manual boards with a local chat provider', async()=>{
  let calls=0;
  const {gradePost,b}=gradingClient([{id:'p',by:'hs',boardId:'b',text:'bài'}],async(a,arg)=>{
    assert.equal(a,'grade_draft');
    calls++;
    return {state:'ready',teacher:{assist:{a:{id:'draft'}}}};
  },{clientProv:()=>true});
  b.autoGrade=false;
  assert.equal(await gradePost('p'),'ready');
  assert.equal(await gradePost('p'),'skipped');
  assert.equal(calls,1);
});
test('a teacher edit while waiting for AI settings cancels the stale action', async()=>{
  let finish;
  const CAP={aiReady:true,unifiedReview:true,reviewStatus:new Promise(resolve=>{finish=resolve;})};
  const {gradePost,S}=gradingClient([{id:'p',by:'hs',boardId:'b',text:'bài'}],()=>assert.fail('unexpected grading'),{CAP});
  const action=gradePost('p');
  S.posts.set('p',{...S.posts.get('p'),teacher:{score:0,approvedAt:123}});
  finish();
  assert.equal(await action,'skipped');
  assert.equal(S.grading.size,0);
});
