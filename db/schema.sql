-- mySex schema. Idempotent: safe to run on every deploy (see scripts/migrate.mjs).
-- Users themselves live in the `neon_auth` schema managed by Neon Auth; we key on their id.

create table if not exists profiles (
  user_id               text primary key,
  name                  text not null,
  sex                   text check (sex in ('male', 'female')),
  invite_code           text not null unique,
  couple_id             uuid,
  avatar                text not null default '💋',
  cycle_length_default  smallint not null default 28,
  period_length_default smallint not null default 5,
  adult_consent_at      timestamptz,
  created_at            timestamptz not null default now()
);

alter table profiles add column if not exists lang text check (lang in ('en', 'zh'));

create table if not exists couples (
  id          uuid primary key default gen_random_uuid(),
  male_id     text not null references profiles(user_id) on delete cascade,
  female_id   text not null references profiles(user_id) on delete cascade,
  anniversary date,
  created_at  timestamptz not null default now(),
  unique (male_id, female_id)
);
-- Set when either partner unpairs; cleared when they reconnect. History is never deleted.
alter table couples add column if not exists unpaired_at timestamptz;

do $$ begin
  alter table profiles
    add constraint profiles_couple_fk foreign key (couple_id) references couples(id) on delete set null;
exception when duplicate_object then null; end $$;

-- A sex session ("romp"). status = 'active' while the live timer is running.
create table if not exists sessions (
  id           uuid primary key default gen_random_uuid(),
  couple_id    uuid not null references couples(id) on delete cascade,
  created_by   text not null references profiles(user_id) on delete cascade,
  status       text not null default 'done' check (status in ('active', 'done')),
  started_at   timestamptz not null,
  ended_at     timestamptz,
  paused_at    timestamptz,
  paused_sec   integer not null default 0,
  duration_sec integer check (duration_sec is null or duration_sec >= 0),
  ip           text,
  city         text,
  region       text,
  country      text,
  latitude     double precision,
  longitude    double precision,
  geo_source   text check (geo_source in ('ip', 'gps', 'map')),
  place        text,
  rating       smallint check (rating between 1 and 5),
  protection   text,
  his_orgasms  smallint check (his_orgasms between 0 and 20),
  her_orgasms  smallint check (her_orgasms between 0 and 20),
  tags         text[] not null default '{}',
  notes        text,
  created_at   timestamptz not null default now()
);
-- GPS-derived names are separate from legacy network names.
alter table sessions drop constraint if exists sessions_geo_source_check;
alter table sessions add constraint sessions_geo_source_check check (geo_source in ('ip', 'gps', 'map'));
alter table sessions add column if not exists gps_named_at timestamptz;
-- Version stamp for optimistic concurrency when both partners edit the same session.
alter table sessions add column if not exists updated_at timestamptz not null default now();
-- Every pause during a live session: [{"start": ts, "end": ts|null}]. paused_sec is their total.
alter table sessions add column if not exists breaks jsonb not null default '[]';
-- 'intercourse' or 'oral': counted separately everywhere.
alter table sessions add column if not exists kind text not null default 'intercourse';
do $$ begin
  alter table sessions add constraint sessions_kind_check check (kind in ('intercourse', 'oral'));
exception when duplicate_object then null; end $$;
create unique index if not exists sessions_one_active_per_couple on sessions (couple_id) where status = 'active';
create index if not exists sessions_couple_started on sessions (couple_id, started_at desc);

create table if not exists periods (
  id         uuid primary key default gen_random_uuid(),
  couple_id  uuid not null references couples(id) on delete cascade,
  user_id    text not null references profiles(user_id) on delete cascade,
  start_date date not null,
  end_date   date,
  created_at timestamptz not null default now(),
  check (end_date is null or end_date >= start_date),
  unique (user_id, start_date)
);
create index if not exists periods_couple_start on periods (couple_id, start_date);

-- One check-in per person per day: mood, energy, horniness, symptoms, flow.
create table if not exists daily_logs (
  user_id    text not null references profiles(user_id) on delete cascade,
  log_date   date not null,
  couple_id  uuid references couples(id) on delete set null,
  mood       text,
  energy     smallint check (energy between 1 and 5),
  libido     smallint check (libido between 1 and 5),
  flow       text check (flow in ('spotting', 'light', 'medium', 'heavy')),
  symptoms   text[] not null default '{}',
  note       text,
  updated_at timestamptz not null default now(),
  primary key (user_id, log_date)
);

create table if not exists love_notes (
  id         uuid primary key default gen_random_uuid(),
  couple_id  uuid not null references couples(id) on delete cascade,
  from_user  text not null references profiles(user_id) on delete cascade,
  body       text not null check (char_length(body) between 1 and 1000),
  kind       text not null default 'note' check (kind in ('note', 'wish', 'tease')),
  read_at    timestamptz,
  created_at timestamptz not null default now()
);
alter table love_notes add column if not exists edited_at timestamptz;
create index if not exists love_notes_couple_created on love_notes (couple_id, created_at desc);

-- "Yes / No / Maybe" list. Only mutual yes/maybe answers are ever revealed to the partner.
create table if not exists desires (
  user_id    text not null references profiles(user_id) on delete cascade,
  item       text not null,
  answer     text not null check (answer in ('yes', 'maybe', 'no')),
  updated_at timestamptz not null default now(),
  primary key (user_id, item)
);

-- Devices you're signed in on (identified by a long-lived httpOnly cookie), with where they were last seen.
create table if not exists devices (
  device_id    text primary key,
  user_id      text not null references profiles(user_id) on delete cascade,
  user_agent   text,
  ip           text,
  city         text,
  region       text,
  country      text,
  signed_in_at timestamptz not null default now(),
  last_seen    timestamptz not null default now(),
  revoked_at   timestamptz
);
create index if not exists devices_user_seen on devices (user_id, last_seen desc);

-- Sign-in history (latest 50 per user are kept).
create table if not exists login_events (
  id         bigserial primary key,
  user_id    text not null references profiles(user_id) on delete cascade,
  device_id  text,
  user_agent text,
  ip         text,
  city       text,
  region     text,
  country    text,
  at         timestamptz not null default now()
);
create index if not exists login_events_user_at on login_events (user_id, at desc);

-- A request is the first partner's consent; only the named recipient can give the second.
-- session_id deliberately has no FK: the small request receipt survives an approved deletion.
-- No session notes, location, or other intimate details are copied into these receipts.
create table if not exists session_deletion_requests (
  id                 uuid primary key default gen_random_uuid(),
  couple_id          uuid not null references couples(id) on delete cascade,
  session_id         uuid not null,
  requested_by       text not null references profiles(user_id) on delete cascade,
  recipient_id       text not null references profiles(user_id) on delete cascade,
  session_version    timestamptz not null,
  session_started_at timestamptz not null,
  session_kind       text not null check (session_kind in ('intercourse', 'oral')),
  status             text not null default 'pending' check (status in ('pending', 'approved', 'declined', 'cancelled', 'expired')),
  created_at         timestamptz not null default now(),
  decided_at         timestamptz,
  requester_read_at  timestamptz,
  check (requested_by <> recipient_id)
);
create unique index if not exists session_deletion_one_pending on session_deletion_requests (session_id) where status = 'pending';
create index if not exists session_deletion_couple_created on session_deletion_requests (couple_id, created_at desc);

-- Anonymous revocation markers prevent signed-out sessions from recreating deleted device rows.
alter table devices add column if not exists auth_session_hash text;
create table if not exists device_revocations (
  key_hash text primary key,
  expires_at timestamptz not null
);
create index if not exists device_revocations_expiry on device_revocations (expires_at);
create index if not exists login_events_user_device on login_events (user_id, device_id);
create index if not exists session_deletion_created on session_deletion_requests (created_at);
create table if not exists app_maintenance (
  name text primary key,
  last_run timestamptz not null
);

-- Inbox notices contain references only, never a copy of the intimate details.
create table if not exists session_edit_notices (
  id uuid primary key default gen_random_uuid(),
  couple_id uuid not null references couples(id) on delete cascade,
  session_id uuid not null references sessions(id) on delete cascade,
  edited_by text not null references profiles(user_id) on delete cascade,
  recipient_id text not null references profiles(user_id) on delete cascade,
  created_at timestamptz not null default now(),
  read_at timestamptz
);
create index if not exists session_edit_notices_recipient on session_edit_notices(couple_id, recipient_id, created_at);
create index if not exists session_edit_notices_expiry on session_edit_notices(created_at);
-- A hash alone prevents backups from resurrecting mutually deleted records after receipts expire.
create table if not exists deleted_session_markers (key_hash text primary key);
insert into deleted_session_markers(key_hash)
select encode(sha256(convert_to(couple_id::text || ':' || session_id::text, 'UTF8')), 'hex')
from session_deletion_requests where status = 'approved' on conflict do nothing;
create table if not exists session_deletion_outcomes (
  id uuid primary key,
  couple_id uuid not null references couples(id) on delete cascade,
  session_id uuid not null,
  requested_by text not null references profiles(user_id) on delete cascade,
  recipient_id text not null references profiles(user_id) on delete cascade,
  session_started_at timestamptz not null,
  session_kind text not null check (session_kind in ('intercourse','oral')),
  status text not null check (status in ('approved','declined','cancelled','expired')),
  created_at timestamptz not null default now()
);
create index if not exists deletion_outcomes_recipient on session_deletion_outcomes(couple_id, recipient_id);
-- Preserve unread legacy results, remove handled requests and already-read notices immediately.
insert into session_deletion_outcomes(id,couple_id,session_id,requested_by,recipient_id,session_started_at,session_kind,status,created_at)
select id,couple_id,session_id,requested_by,requested_by,session_started_at,session_kind,status,coalesce(decided_at,created_at)
from session_deletion_requests where status in ('approved','declined','expired') and requester_read_at is null
on conflict do nothing;
delete from session_deletion_requests where status <> 'pending';
delete from session_edit_notices where read_at is not null;

-- Remove previously retained signed-out devices and their IP/login details on deployment.
with targets as materialized (
  select device_id, auth_session_hash from devices where revoked_at is not null for update
), marked as (
  insert into device_revocations (key_hash, expires_at)
  select encode(sha256(convert_to('device:' || device_id, 'UTF8')), 'hex'), now() + interval '400 days' from targets
  union
  select auth_session_hash, now() + interval '400 days' from targets where auth_session_hash is not null
  on conflict (key_hash) do nothing
), events_deleted as (
  delete from login_events e where not exists (
    select 1 from devices d where d.device_id = e.device_id and d.user_id = e.user_id and d.revoked_at is null)
)
delete from devices where device_id in (select device_id from targets);

-- Editing a shared session needs both partners' agreement: the edit is parked here until the other
-- partner approves it, and the row is deleted as soon as it is answered. One pending edit per session.
create table if not exists session_edit_requests (
  id              uuid primary key default gen_random_uuid(),
  couple_id       uuid not null references couples(id) on delete cascade,
  session_id      uuid not null references sessions(id) on delete cascade,
  requested_by    text not null references profiles(user_id) on delete cascade,
  recipient_id    text not null references profiles(user_id) on delete cascade,
  session_version timestamptz not null,
  proposed        jsonb not null,
  created_at      timestamptz not null default now(),
  check (requested_by <> recipient_id)
);
create unique index if not exists session_edit_request_one on session_edit_requests (session_id);
create index if not exists session_edit_requests_couple on session_edit_requests (couple_id, created_at desc);
-- The requester's unread answer (approved / declined / withdrawn / outdated). References only, no details.
create table if not exists session_edit_outcomes (
  id                 uuid primary key default gen_random_uuid(),
  couple_id          uuid not null references couples(id) on delete cascade,
  session_id         uuid not null,
  requested_by       text not null references profiles(user_id) on delete cascade,
  recipient_id       text not null references profiles(user_id) on delete cascade,
  session_started_at timestamptz not null,
  session_kind       text not null check (session_kind in ('intercourse','oral')),
  status             text not null check (status in ('approved','declined','cancelled','expired')),
  created_at         timestamptz not null default now()
);
create index if not exists session_edit_outcomes_recipient on session_edit_outcomes (couple_id, recipient_id);
-- Every authenticated visit sweeps the seven-day inbox limit.
create index if not exists session_edit_requests_expiry on session_edit_requests(created_at);
create index if not exists session_edit_outcomes_expiry on session_edit_outcomes(created_at);
create index if not exists session_deletion_outcomes_expiry on session_deletion_outcomes(created_at);

-- Each person owns their account of a session. Shared session deletion cascades to both.
create table if not exists session_feelings (
 session_id uuid not null references sessions(id) on delete cascade,
 user_id text not null references profiles(user_id) on delete cascade,
 feeling text not null default '',
 rating smallint check(rating between 1 and 5),
 highlight text not null default '',
 repeat_choice text check(repeat_choice in ('yes','maybe','no')),
 updated_at timestamptz not null default now(),
 primary key(session_id,user_id)
);

-- Retain exact averages of the two personal heat ratings.
alter table sessions alter column rating type numeric(3,1);

-- Existing records are already finalized. New recordings explicitly open one initial two-person entry.
alter table sessions add column if not exists experiences_initialized boolean not null default true;

update sessions set experiences_initialized=false where status='active';

-- Add with v1 first, so every pre-launch record keeps its original calculation.
alter table sessions add column if not exists score_version smallint not null default 1 check (score_version in (1,2));
-- Preserve v1/v2 rows; only newly inserted sessions default to the harder v3.
alter table sessions drop constraint if exists sessions_score_version_check;
alter table sessions add constraint sessions_score_version_check check (score_version in (1,2,3));
alter table sessions alter column score_version set default 3;

-- One canonical mission instance per couple/activity/goal. XP is derived from valid proof,
-- never accumulated by repeated saves or accepted twice by competing requests.
create table if not exists couple_missions (
  id uuid primary key default gen_random_uuid(),
  couple_id uuid not null references couples(id) on delete cascade,
  mission_key text not null,
  kind text not null check(kind in ('intercourse','oral')),
  requested_by text not null references profiles(user_id) on delete cascade,
  created_at timestamptz not null default now(),
  accepted_at timestamptz,
  time_zone text not null default 'UTC',
  unique(couple_id,kind,mission_key)
);
create index if not exists couple_missions_expiry on couple_missions(created_at) where accepted_at is null;

alter table couple_missions add column if not exists skipped_at timestamptz;

-- Missions are for intercourse only; oral recording remains independent.
delete from couple_missions where kind='oral';
alter table couple_missions drop constraint if exists couple_missions_kind_check;
alter table couple_missions add constraint couple_missions_kind_check check(kind='intercourse');

-- Explicit daily confirmation; independent of mood, flow and period records.
alter table daily_logs add column if not exists period_not_started boolean not null default false;

-- Partner-authored challenges. These do not alter automatic quests or XP.
create table if not exists partner_missions (
  id uuid primary key default gen_random_uuid(),
  couple_id uuid not null references couples(id) on delete cascade,
  issuer_id text not null references profiles(user_id) on delete cascade,
  assignee_id text not null references profiles(user_id) on delete cascade,
  title text not null check(length(title) between 1 and 80),
  description text not null default '',
  metric text not null check(metric in ('active_minutes','total_minutes','sessions','positions')),
  target numeric not null check(target>0),
  starts_at timestamptz not null,
  ends_at timestamptz not null check(ends_at>starts_at),
  reward jsonb,
  bonus_multiplier numeric check(bonus_multiplier between 2 and 10),
  bonus_reward jsonb,
  failure_claim jsonb,
  status text not null default 'invited' check(status in ('invited','active','declined','cancelled','settled')),
  accepted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  evaluated_at timestamptz,
  evaluation_token uuid,
  progress_value numeric not null default 0,
  proof_ids uuid[] not null default '{}',
  revision integer not null default 0,
  check(issuer_id<>assignee_id)
);
create index if not exists partner_missions_couple on partner_missions(couple_id,created_at desc);
create table if not exists partner_storage_items (
  id uuid primary key default gen_random_uuid(),
  mission_id uuid not null references partner_missions(id) on delete cascade,
  couple_id uuid not null references couples(id) on delete cascade,
  owner_id text not null references profiles(user_id) on delete cascade,
  issuer_id text not null references profiles(user_id) on delete cascade,
  kind text not null check(kind in ('prize','bonus','claim')),
  title text not null,
  details text not null default '',
  icon text not null check(icon in ('gift','ticket','sparkles','camera','coins','heart','crown')),
  status text not null default 'ready' check(status in ('ready','requested','used','revoked')),
  created_at timestamptz not null default now(),
  requested_at timestamptz,
  used_at timestamptz,
  unique(mission_id,kind),
  check(owner_id<>issuer_id)
);
create index if not exists partner_storage_couple on partner_storage_items(couple_id,status);

-- Mission deadlines use the moment a record was saved, not a backdated activity date.
alter table sessions add column if not exists mission_saved_at timestamptz;
create or replace function stamp_mission_saved_at() returns trigger language plpgsql as $$
begin
  if tg_op = 'INSERT' then
    if new.status = 'done' then new.mission_saved_at := coalesce(new.mission_saved_at, now());
    else new.mission_saved_at := null; end if;
  elsif new.status = 'done' and old.status is distinct from 'done' then
    new.mission_saved_at := now();
  else
    new.mission_saved_at := old.mission_saved_at;
  end if;
  return new;
end;
$$;
drop trigger if exists sessions_mission_saved_at on sessions;
create trigger sessions_mission_saved_at before insert or update of status on sessions
for each row execute function stamp_mission_saved_at();

alter table partner_missions add column if not exists goals jsonb;
alter table partner_missions add column if not exists goal_progress jsonb;

create table if not exists partner_goal_end_requests (
  id uuid primary key default gen_random_uuid(),
  goal_id uuid not null unique references partner_missions(id) on delete cascade,
  requested_by text not null references profiles(user_id) on delete cascade,
  created_at timestamptz not null default now()
);

create table if not exists partner_item_asks (
  id uuid primary key default gen_random_uuid(),
  couple_id uuid not null references couples(id) on delete cascade,
  requested_by text not null references profiles(user_id) on delete cascade,
  recipient_id text not null references profiles(user_id) on delete cascade,
  title text not null,
  icon text not null,
  reason text not null,
  decision text check(decision in ('approved','declined')),
  created_at timestamptz not null default now(),
  decided_at timestamptz,
  check(requested_by<>recipient_id)
);
create index if not exists partner_item_asks_couple on partner_item_asks(couple_id);
alter table partner_storage_items alter column mission_id drop not null;
alter table partner_storage_items drop constraint if exists partner_storage_items_kind_check;
alter table partner_storage_items add constraint partner_storage_items_kind_check
  check ((kind in ('prize','bonus','claim') and mission_id is not null) or (kind='ask' and mission_id is null));
alter table partner_storage_items add column if not exists quantity_remaining integer not null default 1
  check(quantity_remaining between 0 and 999);

alter table partner_storage_items drop constraint if exists partner_storage_items_status_check;
alter table partner_storage_items add constraint partner_storage_items_status_check
  check (status in ('ready','requested','used','revoked','forfeited'));

alter table partner_item_asks add column if not exists decline_reason text
  check (char_length(decline_reason) <= 600);

create table if not exists partner_storage_declines (
  id uuid primary key default gen_random_uuid(),
  couple_id uuid not null references couples(id) on delete cascade,
  recipient_id text not null references profiles(user_id) on delete cascade,
  title text not null,
  reason text not null check (char_length(reason) <= 600),
  created_at timestamptz not null default now()
);
create index if not exists partner_storage_declines_inbox on partner_storage_declines(couple_id,recipient_id,created_at);

-- Goal terms change only after the other partner approves a proposal.
alter table partner_missions add column if not exists edit_request jsonb;
alter table partner_missions add column if not exists terms_revision integer not null default 0;
alter table partner_storage_items add column if not exists retained_after_goal_edit boolean not null default false;
