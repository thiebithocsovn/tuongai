-- Additive only. No rewrite of existing boards, posts, profiles or access tokens.
begin;
set local lock_timeout = '3s';
create table public.learning_classes (
  id uuid primary key default gen_random_uuid(),
  scope text not null, year_start int not null check (year_start between 2000 and 2100),
  label text not null check (char_length(label) between 1 and 80),
  unique(scope,year_start,label), unique(id,scope)
);
create table public.learning_students (
  id uuid primary key default gen_random_uuid(),
  scope text not null, code text not null check (code ~ '^[A-Z0-9._-]{1,40}$'),
  unique(scope,code), unique(id,scope)
);
-- The teacher owns their roster. A school code links records across years without sharing grades.
create table public.learning_enrolments (
  class_id uuid not null, student_id uuid not null, scope text not null,
  owner uuid not null references public.profiles(id) on delete cascade,
  full_name text not null check(char_length(full_name) between 1 and 120),
  foreign key (class_id,scope) references public.learning_classes(id,scope),
  foreign key (student_id,scope) references public.learning_students(id,scope),
  primary key(class_id,student_id,owner)
);
create table public.learning_board_classes (
  board_id uuid primary key references public.boards(id) on delete cascade,
  class_id uuid not null references public.learning_classes(id),
  unique(board_id,class_id)
);
create table public.learning_work_links (
  post_id uuid primary key references public.posts(id) on delete cascade,
  board_id uuid not null, class_id uuid not null, student_id uuid not null,
  owner uuid not null, verified_by uuid not null, verified_at timestamptz not null default now(),
  foreign key(board_id,class_id) references public.learning_board_classes(board_id,class_id) on delete cascade,
  foreign key(class_id,student_id,owner) references public.learning_enrolments(class_id,student_id,owner) on delete cascade
);
create index learning_works_board on public.learning_work_links(board_id);
create index learning_roster_owner on public.learning_enrolments(owner,class_id);
alter table public.learning_classes enable row level security;
alter table public.learning_students enable row level security;
alter table public.learning_enrolments enable row level security;
alter table public.learning_board_classes enable row level security;
alter table public.learning_work_links enable row level security;
revoke all on public.learning_classes,public.learning_students,public.learning_enrolments,
  public.learning_board_classes,public.learning_work_links from public, anon, authenticated;

-- Only the board owner or an active platform admin may read or confirm a roster.
-- An identity link never authorizes a student to retrieve a post.
create function public.learning_v1(p_board uuid, p_op text default 'read', p_args jsonb default '{}')
returns jsonb language plpgsql security definer set search_path = '' as $body$
declare
  actor uuid := auth.uid(); own uuid; ns text; cls uuid; old_cls uuid; sid uuid;
  work uuid; old_sid uuid; who text; label_in text; yr int; item jsonb; tag text;
  prior_name text; school uuid; rows_in jsonb;
begin
  if actor is null or not coalesce(public.is_active(),false) then raise exception 'Cần đăng nhập bằng tài khoản đang hoạt động'; end if;
  select b.owner into own from public.boards b
   where b.id=p_board and not b.trashed and (b.owner=actor or public.is_admin()) for share;
  if own is null then raise exception 'Không thể quản lý bảng này'; end if;
  if p_op <> 'read' then perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_board::text, 127)); end if;
  select s.school_id into school from public.school_manager_boards s where s.board_id=p_board;
  ns := coalesce('school:'||school::text,'owner:'||own::text);
  select x.class_id into old_cls from public.learning_board_classes x where x.board_id=p_board;
  select c.id into cls from public.learning_classes c where c.id=old_cls and c.scope=ns;
  if p_op='class' then
    yr:=(p_args->>'year')::int; label_in:=upper(btrim(p_args->>'label'));
    if coalesce(label_in,'')='' or yr is null or yr not between 2000 and 2100 then raise exception 'Kiểm tra tên lớp và năm học'; end if;
    insert into public.learning_classes(scope,year_start,label) values(ns,yr,label_in)
      on conflict(scope,year_start,label) do nothing;
    select c.id into cls from public.learning_classes c where c.scope=ns and c.year_start=yr and c.label=label_in;
    if old_cls is distinct from cls and old_cls is not null and exists(select 1 from public.learning_work_links w where w.board_id=p_board) then
      raise exception 'Cần gỡ liên kết hồ sơ của các bài trong bảng trước khi đổi lớp hoặc trường';
    end if;
    insert into public.learning_board_classes(board_id,class_id) values(p_board,cls)
      on conflict(board_id) do update set class_id=excluded.class_id;
  elsif p_op='roster' then
    rows_in:=p_args->'rows';
    if cls is null or cls is distinct from (p_args->>'classId')::uuid then raise exception 'Hãy chọn lại lớp'; end if;
    if jsonb_typeof(rows_in) is distinct from 'array' or jsonb_array_length(rows_in) not between 1 and 250 then raise exception 'Nhập từ 1 đến 250 học sinh'; end if;
    for item in select value from jsonb_array_elements(rows_in) loop
      tag:=upper(btrim(item->>'code')); who:=btrim(item->>'name');
      if coalesce(tag,'') !~ '^[A-Z0-9._-]{1,40}$' or char_length(coalesce(who,'')) not between 1 and 120 then raise exception 'Kiểm tra mã và họ tên học sinh'; end if;
      insert into public.learning_students(scope,code) values(ns,tag) on conflict(scope,code) do nothing;
      select s.id into sid from public.learning_students s where s.scope=ns and s.code=tag;
      insert into public.learning_enrolments(class_id,student_id,scope,owner,full_name)
        values(cls,sid,ns,own,who) on conflict(class_id,student_id,owner) do nothing;
      select e.full_name into prior_name from public.learning_enrolments e where e.class_id=cls and e.student_id=sid and e.owner=own;
      if lower(prior_name) is distinct from lower(who) then raise exception 'Mã % đã có tên khác trong danh sách lớp',tag; end if;
    end loop;
  elsif p_op='link' then
    work:=(p_args->>'postId')::uuid; sid:=nullif(p_args->>'studentId','')::uuid;
    if not exists(select 1 from public.posts p where p.id=work and p.owner=own and p.board_id=p_board
      and (p."by"='hs' or (p."by"='gv' and p.teacher->>'postType'='student_work'))) then raise exception 'Bài làm không hợp lệ'; end if;
    select w.student_id into old_sid from public.learning_work_links w where w.post_id=work;
    if old_sid is distinct from nullif(p_args->>'expected','')::uuid then raise exception 'Liên kết đã thay đổi, hãy mở lại hồ sơ'; end if;
    if sid is null then
      delete from public.learning_work_links where post_id=work and board_id=p_board;
    else
      if cls is null or cls is distinct from (p_args->>'classId')::uuid or not exists(
        select 1 from public.learning_enrolments e where e.owner=own and e.class_id=cls and e.student_id=sid
      ) then raise exception 'Học sinh không thuộc danh sách lớp'; end if;
      insert into public.learning_work_links(post_id,board_id,class_id,student_id,owner,verified_by)
        values(work,p_board,cls,sid,own,actor)
        on conflict(post_id) do update set student_id=excluded.student_id,verified_by=actor,verified_at=now(),owner=own;
    end if;
  elsif p_op is distinct from 'read' then raise exception 'Thao tác không hợp lệ';
  end if;
  return jsonb_build_object(
    'school',school,'classId',cls,'moved',old_cls is not null and cls is null,
    'year',(select year_start from public.learning_classes where id=cls),
    'label',(select label from public.learning_classes where id=cls),
    'students',coalesce((select jsonb_agg(jsonb_build_object('id',s.id,'code',s.code,'name',e.full_name) order by e.full_name,s.code)
       from public.learning_enrolments e join public.learning_students s on s.id=e.student_id where e.class_id=cls and e.owner=own),'[]'::jsonb),
    'links',coalesce((select jsonb_object_agg(w.post_id::text,w.student_id) from public.learning_work_links w
       join public.posts p on p.id=w.post_id and p.board_id=p_board and p.owner=own where w.board_id=p_board),'{}'::jsonb));
end;
$body$;
revoke execute on function public.learning_v1(uuid,text,jsonb) from public,anon;
grant execute on function public.learning_v1(uuid,text,jsonb) to authenticated;
-- Index uses existing RLS. Fetch full content only when opening a board or processing an active job.
create function public.learning_index_v1()
returns table (id uuid,board_id uuid,owner uuid,student_name text,student_class text,"by" text,
  created_at timestamptz,ai_at timestamptz,teacher jsonb,graded boolean,needs_job boolean)
language sql stable security invoker set search_path='' as $body$
  select p.id,p.board_id,p.owner,p.student_name,p.student_class,p."by",p.created_at,p.ai_at,
    jsonb_strip_nulls(jsonb_build_object('postType',p.teacher->'postType','score',p.teacher->'score',
      'approvedAt',p.teacher->'approvedAt','pinned',p.teacher->'pinned')),
    (p.ai is not null or p.teacher#>>'{assist,a,id}' is not null),
    coalesce(p.teacher#>>'{assist,agentReview,status}' in ('pending','running'),false)
  from public.posts p;
$body$;
revoke execute on function public.learning_index_v1() from public,anon;
grant execute on function public.learning_index_v1() to authenticated;
commit;
