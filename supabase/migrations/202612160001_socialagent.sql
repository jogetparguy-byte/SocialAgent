create schema socialagent;
revoke all on schema socialagent from public, anon, authenticated, service_role;

create table socialagent.entries (
  seq bigint generated always as identity,
  kind text not null,
  id text not null,
  scope text not null default '',
  body jsonb not null,
  primary key(kind,id),
  check (body->>'id'=id and coalesce(body->>'scope','')=scope)
);
create index entries_scoped on socialagent.entries(kind,scope,seq desc);
create unique index user_email on socialagent.entries(lower(body->>'email')) where kind='users';
create unique index user_google on socialagent.entries((body->>'googleSub')) where kind='users';
create index due_drafts on socialagent.entries((body->>'scheduledAt')) where kind='drafts' and body->>'status'='scheduled';
create table socialagent.signins (
  id bigint generated always as identity primary key,
  user_id text not null,
  event text not null check(event in ('signup','login')),
  method text not null check(method in ('password','google')),
  occurred_at timestamptz not null default now()
);
create index signins_user_time on socialagent.signins(user_id,occurred_at desc);
create index signins_time on socialagent.signins(occurred_at desc);
create table socialagent.rate_limits (
  key_hash text primary key,
  minute bigint not null,
  hits integer not null
);
alter table socialagent.entries enable row level security;
alter table socialagent.signins enable row level security;
alter table socialagent.rate_limits enable row level security;

create view socialagent.users with (security_invoker=true) as
select e.id, e.body->>'name' as name, e.body->>'email' as email,
       e.body->>'plan' as plan, (e.body->>'createdAt')::timestamptz as registered_at,
       max(s.occurred_at) as last_signin, count(s.id) as successful_sessions
from socialagent.entries e left join socialagent.signins s on s.user_id=e.id
where e.kind='users' and e.body->>'demo' is distinct from 'true'
group by e.kind,e.id;

create view socialagent.daily with (security_invoker=true) as
select (occurred_at at time zone 'Asia/Kuala_Lumpur')::date as day,
       count(*) filter(where event='signup') as registrations,
       count(*) filter(where event='login') as returning_logins,
       count(distinct user_id) as active_users,
       count(*) filter(where method='google') as google_sessions,
       count(*) filter(where method='password') as password_sessions
from socialagent.signins group by 1;
revoke all on all tables in schema socialagent from public, anon, authenticated, service_role;
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values ('socialagent-media','socialagent-media',false,67108864,array['image/jpeg','video/mp4']);
