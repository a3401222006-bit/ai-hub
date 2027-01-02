-- 试用意见页的数据库（Supabase 项目 glub-feedback）。作者钥匙另外写进 fb.settings：k=owner，v=钥匙的 sha256
create schema fb;
revoke all on schema fb from public, anon, authenticated;
create table fb.settings(k text primary key, v text not null);
create table fb.posts(
  id bigint generated always as identity primary key,
  parent bigint references fb.posts(id) on delete cascade,
  name text not null check(char_length(name) between 1 and 20),
  body text not null check(char_length(body) between 1 and 2000),
  stuck text not null default '' check(char_length(stuck)<=500),
  expected text not null default '' check(char_length(expected)<=500),
  habit text not null default '' check(char_length(habit)<=500),
  status text not null default 'new' check(status in ('new','ok','hold','no','done')),
  note text not null default '', reply text not null default '',
  decided_at timestamptz, seen bigint not null default 0, -- 作者审的时候看到了第几条为止，之后的补充不算审过
  at timestamptz not null default now(),
  token_hash text not null, who text not null);
create index on fb.posts(parent);
create index on fb.posts(at);
create table fb.images(id uuid primary key default gen_random_uuid(), post bigint not null references fb.posts(id) on delete cascade, data text not null check(length(data)<=600000));
create index on fb.images(post);
alter table fb.settings enable row level security;
alter table fb.posts enable row level security;
alter table fb.images enable row level security;

-- 谁什么时候发过，只用来限次数：发了再删也算
create table fb.sent(who text not null, at timestamptz not null default now());
create index on fb.sent(at);
alter table fb.sent enable row level security;

create function fb.hash(x text) returns text language sql immutable set search_path='' as $$ select encode(sha256(convert_to(x,'utf8')),'hex') $$;
create function fb.is_owner(p_key text) returns boolean language sql stable set search_path='' as $$
  select exists(select 1 from fb.settings where k='owner' and v=fb.hash(coalesce(p_key,''))) $$;

-- 去掉看不见的字符：不然作者看着正常点了通过，里面却能藏话给 AI 看
create function fb.clean(x text) returns text language sql immutable set search_path='' as $$
  select btrim(regexp_replace(coalesce(x,''),'[\u0001-\u0008\u000B-\u001F\u007F-\u009F\u00AD\u061C\u180E\u200B\u200C\u200E\u200F\u202A-\u202E\u2060-\u206F\uFE00-\uFE0E\uFEFF\uFFF9-\uFFFB\U000E0000-\U000E0FFF]','','g'),E' \n\t') $$;

create function public.feed() returns jsonb language sql stable security definer set search_path='' as $$
  with top as (select * from fb.posts where parent is null order by id desc limit 300),
  kids as (select p.* from fb.posts p join top on p.parent=top.id),
  pics as (select i.post, jsonb_agg(i.id) ids from fb.images i where i.post in (select id from top union all select id from kids) group by i.post)
  select coalesce(jsonb_agg(jsonb_build_object('id',a.id,'parent',a.parent,'name',a.name,'body',a.body,'stuck',a.stuck,'expected',a.expected,'habit',a.habit,
    'status',a.status,'note',a.note,'reply',a.reply,'at',a.at,'decided_at',a.decided_at,'seen',a.seen,'images',coalesce(pics.ids,'[]'::jsonb)) order by a.id),'[]'::jsonb)
  from (select * from top union all select * from kids) a left join pics on pics.post=a.id $$;

create function public.picture(p_id uuid) returns text language sql stable security definer set search_path='' as $$ select data from fb.images where id=p_id $$;

create function public.say(p_name text,p_body text,p_token text,p_parent bigint default null,p_stuck text default '',p_expected text default '',p_habit text default '',p_images text[] default '{}')
returns bigint language plpgsql security definer set search_path='' as $$
declare h json:=nullif(current_setting('request.headers',true),'')::json; w text; n bigint; i text;
begin
  w:=fb.hash(coalesce(h->>'cf-connecting-ip',split_part(h->>'x-forwarded-for',',',1),'?')||(select v from fb.settings where k='salt'));
  if length(coalesce(p_token,''))<32 then raise exception '页面版本旧了，刷新一下再发'; end if;
  -- 能在拿锁之前查的都先查，免得有人拖住别人
  if greatest(length(p_name),length(p_body),length(p_stuck),length(p_expected),length(p_habit))>8000 then raise exception '太长了，删短一点'; end if;
  p_name:=fb.clean(p_name);p_body:=fb.clean(p_body);p_stuck:=fb.clean(p_stuck);p_expected:=fb.clean(p_expected);p_habit:=fb.clean(p_habit);p_images:=coalesce(p_images,'{}');
  if p_name='' then raise exception '先填个称呼'; end if;
  if p_body='' then raise exception '还没写内容'; end if;
  if char_length(p_name)>20 or char_length(p_body)>2000 or greatest(char_length(p_stuck),char_length(p_expected),char_length(p_habit))>500 then raise exception '太长了，删短一点'; end if;
  if cardinality(p_images)>3 then raise exception '最多三张图'; end if;
  foreach i in array p_images loop
    if i is null or length(i)>600000 or i !~ '^data:image/jpeg;base64,[A-Za-z0-9+/]+=*$' then raise exception '这张图片传不了，换一张'; end if;
  end loop;
  perform pg_advisory_xact_lock(4777);
  -- 网不好重发的同一条，只留一份。字和图都一样才算
  select p.id into n from fb.posts p where p.token_hash=fb.hash(p_token) and p.at>now()-interval '10 minutes' and p.parent is not distinct from p_parent
    and (p.name,p.body,p.stuck,p.expected,p.habit)=(p_name,p_body,p_stuck,p_expected,p_habit)
    and array(select md5(m.data) from fb.images m where m.post=p.id order by 1)=array(select md5(x) from unnest(p_images) x order by 1) limit 1;
  if found then return n; end if;
  delete from fb.sent where at<now()-interval '1 day';
  if (select count(*) from fb.sent where who=w and at>now()-interval '10 minutes')>=10 then raise exception '发得太快了，过十分钟再发'; end if;
  if (select count(*) from fb.sent)>=150 or (select count(*) from fb.sent where who=w)>=40 then raise exception '今天收到的太多了，明天再发'; end if;
  if p_parent is not null and not exists(select 1 from fb.posts where id=p_parent and parent is null) then raise exception '这条意见已经删掉了'; end if;
  if cardinality(p_images)>0 and pg_total_relation_size('fb.images')>250000000 then raise exception '图片存满了，先只发文字'; end if;
  insert into fb.posts(parent,name,body,stuck,expected,habit,token_hash,who)
    values(p_parent,p_name,p_body,p_stuck,p_expected,p_habit,fb.hash(p_token),w) returning id into n;
  insert into fb.sent(who) values(w);
  insert into fb.images(post,data) select n,x from unnest(p_images) x;
  return n;
end $$;

-- 自己写的、作者还没看过的，可以自己删
create function public.take_back(p_id bigint,p_token text) returns boolean language plpgsql security definer set search_path='' as $$
begin
  delete from fb.posts p where p.id=p_id and p.token_hash=fb.hash(coalesce(p_token,'')) and p.status='new'
    and not exists(select 1 from fb.posts k where k.parent=p.id and k.token_hash<>p.token_hash)
    and not exists(select 1 from fb.posts m where m.id=p.parent and m.seen>=p.id);
  return found;
end $$;

-- 作者审核。不带 p_id 只核对钥匙
create function public.judge(p_key text,p_id bigint default null,p_status text default null,p_note text default null,p_delete boolean default false,p_seen bigint default null) returns boolean language plpgsql security definer set search_path='' as $$
begin
  if not fb.is_owner(p_key) then return false; end if;
  if p_id is null then return true; end if;
  if p_delete then delete from fb.posts where id=p_id; return found; end if;
  if p_status is not null and p_status not in ('new','ok','hold','no') then raise exception '没有这个选项'; end if;
  update fb.posts set status=coalesce(p_status,status),note=left(coalesce(p_note,note),1000),
    decided_at=case when p_status='new' then null when p_status is not null then now() else decided_at end,
    seen=case when p_status='new' then 0 when p_status is not null then coalesce(p_seen,p_id) else seen end where id=p_id and parent is null;
  return found;
end $$;

revoke execute on all functions in schema fb from public, anon, authenticated;
revoke execute on all functions in schema public from public;
grant execute on function public.feed(), public.picture(uuid), public.say(text,text,text,bigint,text,text,text,text[]), public.take_back(bigint,text), public.judge(text,bigint,text,text,boolean,bigint) to anon;
insert into fb.settings values('salt',gen_random_uuid()::text||gen_random_uuid()::text);
