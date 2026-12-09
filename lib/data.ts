import 'server-only';
import { cache } from 'react';
import { redirect } from 'next/navigation';
import { getAuth } from './auth/server';
import { getGpsArea } from './gps-area';
import { db, sql } from './db';
import { currentDeviceId } from './devices';
import { cleanupExpiredData, isDeviceRevoked } from './privacy';
import { EXISTING_STORAGE_EXPIRES_AT, STORAGE_EXPIRATION_ROLLOUT } from './storage-expiration';
import type { Couple, CoupleContext, DailyLog, LoveNote, Period, Profile, SexSession, SessionDeletionRequest, SessionEditNotice, SessionEditRequest } from './types';

type Row = Record<string, any>;

const iso = (v: unknown) => (v == null ? null : v instanceof Date ? v.toISOString() : String(v));

function toProfile(r: Row): Profile {
  return {
    userId: r.user_id,
    name: r.name,
    sex: r.sex,
    inviteCode: r.invite_code,
    coupleId: r.couple_id,
    avatar: r.avatar,
    cycleLengthDefault: Number(r.cycle_length_default),
    periodLengthDefault: Number(r.period_length_default),
    adultConsentAt: iso(r.adult_consent_at),
  };
}

export function toSession(r: Row): SexSession {
  return {
    id: r.id,
    scoreVersion: r.score_version === 3 ? 3 : r.score_version === 2 ? 2 : 1,
    kind: r.kind === 'oral' ? 'oral' : 'intercourse',
    createdBy: r.created_by,
    status: r.status,
    startedAt: iso(r.started_at)!,
    endedAt: iso(r.ended_at),
    pausedAt: iso(r.paused_at),
    pausedSec: Number(r.paused_sec ?? 0),
    durationSec: r.duration_sec,
    ip: r.ip,
    city: (r.geo_source === 'gps' || r.geo_source === 'map') && !r.gps_named_at ? null : r.city,
    region: (r.geo_source === 'gps' || r.geo_source === 'map') && !r.gps_named_at ? null : r.region,
    country: (r.geo_source === 'gps' || r.geo_source === 'map') && !r.gps_named_at ? null : r.country,
    latitude: r.latitude,
    longitude: r.longitude,
    geoSource: r.geo_source,
    gpsNamedAt: iso(r.gps_named_at),
    place: r.place,
    rating: r.rating == null ? null : Number(r.rating),
    protection: r.protection,
    hisOrgasms: r.his_orgasms,
    herOrgasms: r.her_orgasms,
    tags: r.tags ?? [],
    notes: r.notes,
    updatedAt: iso(r.updated_at) ?? iso(r.created_at)!,
    breaks: Array.isArray(r.breaks) ? r.breaks : [],
    deletionRequest: r.deletion_request ?? null,
    editRequest: r.edit_request ?? null,
    feelings: r.feelings ?? [],
  };
}

/** Signed-in user + their profile (if onboarding has started). Cached per request. */
export const getViewer = cache(async () => {
  const { data } = await getAuth().getSession();
  const user = data?.user;
  if (!user) return null;
  const sessionId = data?.session?.id ?? null;
  if (await isDeviceRevoked(db(), await currentDeviceId(), sessionId)) redirect('/auth/revoked');
  await cleanupExpiredData(db());
  const rows = await sql`select * from profiles where user_id = ${user.id}`;
  return {
    user: { id: user.id, email: user.email, name: user.name },
    sessionId,
    profile: rows[0] ? toProfile(rows[0]) : null,
  };
});

export async function requireViewer() {
  const viewer = await getViewer();
  if (!viewer) redirect('/auth/sign-in');
  return viewer;
}

/** Loads me + partner + couple, or returns null if not paired. */
export const getCoupleContext = cache(async (): Promise<CoupleContext | null> => {
  const viewer = await getViewer();
  const me = viewer?.profile;
  if (!me?.coupleId) return null;
  const rows = await sql`
    select c.id, c.male_id, c.female_id, c.anniversary::text as anniversary, c.created_at,
           to_jsonb(p.*) as partner
    from couples c
    join profiles p on p.couple_id = c.id and p.user_id <> ${me.userId}
    where c.id = ${me.coupleId}`;
  const r = rows[0];
  if (!r) return null;
  const couple: Couple = {
    id: r.id,
    maleId: r.male_id,
    femaleId: r.female_id,
    anniversary: r.anniversary,
    createdAt: iso(r.created_at)!,
  };
  const partner = toProfile(r.partner);
  return {
    me,
    partner,
    couple,
    her: me.sex === 'female' ? me : partner,
    him: me.sex === 'male' ? me : partner,
  };
});

/** For pages inside the app: guarantees a signed-in, onboarded, paired user. */
export async function requireCouple(): Promise<CoupleContext> {
  const viewer = await requireViewer();
  if (!viewer.profile?.sex || !viewer.profile.adultConsentAt) redirect('/onboarding');
  const ctx = await getCoupleContext();
  if (!ctx) redirect('/pair');
  return ctx;
}

export async function getSessions(coupleId: string): Promise<SexSession[]> {
  const rows = await sql`
    select s.*, (select coalesce(jsonb_agg(jsonb_build_object('userId',f.user_id,'feeling',f.feeling,'rating',f.rating,'highlight',f.highlight,'repeatChoice',f.repeat_choice)), '[]'::jsonb) from session_feelings f where f.session_id=s.id) as feelings, (select jsonb_build_object('id', r.id, 'requestedBy', r.requested_by)
      from session_deletion_requests r where r.session_id = s.id and r.couple_id = s.couple_id and r.status = 'pending') as deletion_request,
      (select jsonb_build_object('id', e.id, 'requestedBy', e.requested_by, 'createdAt', e.created_at, 'proposed', e.proposed) from session_edit_requests e where e.session_id = s.id and e.couple_id = s.couple_id) as edit_request
    from sessions s where s.couple_id = ${coupleId} order by s.started_at desc`;
  // Repair one legacy/missing precise-location name per view; a global gate limits external requests.
  const unnamed = rows.find(r => (r.geo_source === 'gps' || r.geo_source === 'map') && !r.gps_named_at && r.latitude != null && r.longitude != null);
  if (unnamed) {
    const area = await getGpsArea(db(), { latitude:unnamed.latitude, longitude:unnamed.longitude });
    if (area) {
      const updated = await sql`update sessions set city=${area.city},region=${area.region},country=${area.country},gps_named_at=now()
        where id=${unnamed.id} and couple_id=${coupleId} and geo_source in ('gps','map') and gps_named_at is null
          and latitude=${unnamed.latitude} and longitude=${unnamed.longitude} returning *`;
      if (updated[0]) Object.assign(unnamed, updated[0]);
    }
  }
  return rows.map(toSession);
}

export async function getSessionDeletionRequests(ctx: CoupleContext): Promise<SessionDeletionRequest[]> {
  const rows = await sql`
    with items as (
      select id,couple_id,session_id,requested_by,recipient_id,session_version,session_started_at,session_kind,status,created_at,
        decided_at,requester_read_at from session_deletion_requests
        where couple_id = ${ctx.couple.id} and (requested_by = ${ctx.me.userId} or recipient_id = ${ctx.me.userId})
      union all
      select id,couple_id,session_id,requested_by,recipient_id,null::timestamptz,session_started_at,session_kind,status,created_at,
        created_at,null::timestamptz from session_deletion_outcomes
        where couple_id = ${ctx.couple.id} and recipient_id = ${ctx.me.userId}
    ) select r.*, to_jsonb(s.*) as session, (r.status = 'pending' and s.updated_at is distinct from r.session_version) as changed
    from items r left join sessions s on s.id = r.session_id and s.couple_id = r.couple_id
    order by r.created_at desc`;
  return rows.map((r) => ({
    id: r.id, sessionId: r.session_id, requestedBy: r.requested_by, recipientId: r.recipient_id,
    status: r.status, sessionStartedAt: iso(r.session_started_at)!, sessionKind: r.session_kind,
    createdAt: iso(r.created_at)!, decidedAt: iso(r.decided_at), requesterReadAt: iso(r.requester_read_at),
    changed: r.changed, session: r.session ? toSession(r.session) : null,
  }));
}

export async function getActiveSession(coupleId: string): Promise<SexSession | null> {
  const rows = await sql`select * from sessions where couple_id = ${coupleId} and status = 'active' limit 1`;
  return rows[0] ? toSession(rows[0]) : null;
}

/** Her cycle history belongs to her, so predictions carry over across partners. */
export async function getPeriods(herUserId: string): Promise<Period[]> {
  const rows = await sql`
    select id, start_date::text as start, end_date::text as "end"
    from periods where user_id = ${herUserId} order by start_date`;
  return rows.map((r) => ({ id: r.id, start: r.start, end: r.end }));
}

/** All of my check-ins, but only the partner's check-ins made while paired with me. */
export async function getDailyLogs(ctx: CoupleContext, since?: string): Promise<DailyLog[]> {
  const rows = await sql`
    select user_id, log_date::text as date, mood, energy, libido, flow, symptoms, note, period_not_started
    from daily_logs
    where (user_id = ${ctx.me.userId} or (user_id = ${ctx.partner.userId} and couple_id = ${ctx.couple.id}))
      and (${since ?? null}::date is null or log_date >= ${since ?? null}::date)
    order by log_date`;
  return rows.map((r) => ({
    userId: r.user_id,
    date: r.date,
    mood: r.mood,
    energy: r.energy,
    libido: r.libido,
    flow: r.flow,
    periodNotStarted: r.period_not_started,
    symptoms: r.symptoms ?? [],
    note: r.note,
  }));
}

export async function getNotes(coupleId: string, limit = 100): Promise<LoveNote[]> {
  const rows = await sql`
    select id, from_user, body, kind, read_at, created_at, edited_at from love_notes
    where couple_id = ${coupleId} order by created_at desc limit ${limit}`;
  return rows.map((r) => ({
    id: r.id,
    fromUser: r.from_user,
    body: r.body,
    kind: r.kind,
    readAt: iso(r.read_at),
    createdAt: iso(r.created_at)!,
    editedAt: iso(r.edited_at),
  }));
}

export async function getUnreadCount(coupleId: string, userId: string): Promise<number> {
  const rows = await sql`
    select count(*)::int as n from love_notes
    where couple_id = ${coupleId} and from_user <> ${userId} and read_at is null`;
  return rows[0]?.n ?? 0;
}

export async function getDesires(userIds: string[]) {
  const rows = await sql`select user_id, item, answer from desires where user_id = any(${userIds})`;
  return rows as { user_id: string; item: string; answer: 'yes' | 'maybe' | 'no' }[];
}

export type PastPartner = {
  coupleId: string;
  name: string;
  avatar: string;
  sessions: number;
  periods: number;
  notes: number;
  lastSession: string | null;
  unpairedAt: string | null;
};

/** Couples this user was part of — their history stays saved for when they reconnect. */
export async function getPastPartners(userId: string): Promise<PastPartner[]> {
  const rows = await sql`
    select c.id, c.unpaired_at, p.name, p.avatar,
      (select count(*)::int from sessions s where s.couple_id = c.id and s.status = 'done') as sessions,
      (select count(*)::int from periods pe where pe.couple_id = c.id) as periods,
      (select count(*)::int from love_notes n where n.couple_id = c.id) as notes,
      (select max(started_at) from sessions s where s.couple_id = c.id) as last_session
    from couples c
    join profiles p on p.user_id = case when c.male_id = ${userId} then c.female_id else c.male_id end
    where (c.male_id = ${userId} or c.female_id = ${userId}) and c.unpaired_at is not null
    order by c.unpaired_at desc`;
  return rows.map((r) => ({
    coupleId: r.id,
    name: r.name,
    avatar: r.avatar,
    sessions: r.sessions,
    periods: r.periods,
    notes: r.notes,
    lastSession: iso(r.last_session),
    unpairedAt: iso(r.unpaired_at),
  }));
}

export async function hasCoupleHistory(userId: string) {
  const rows = await sql`select 1 from couples where male_id = ${userId} or female_id = ${userId} limit 1`;
  return rows.length > 0;
}

export async function getSessionEditNotices(ctx: CoupleContext): Promise<SessionEditNotice[]> {
  const rows = await sql`select n.id, n.created_at, n.read_at, to_jsonb(s.*) as session
    from session_edit_notices n join sessions s on s.id = n.session_id and s.couple_id = n.couple_id
    where n.couple_id = ${ctx.couple.id} and n.recipient_id = ${ctx.me.userId} order by n.created_at desc`;
  return rows.map(r => ({ id: r.id, createdAt: iso(r.created_at)!, readAt: iso(r.read_at), session: toSession(r.session) }));
}

export async function getSessionEditRequests(ctx: CoupleContext): Promise<SessionEditRequest[]> {
  const rows = await sql`
    with items as (
      select id, session_id, requested_by, recipient_id, 'pending' as status, created_at, proposed from session_edit_requests
        where couple_id = ${ctx.couple.id} and (requested_by = ${ctx.me.userId} or recipient_id = ${ctx.me.userId})
      union all
      select id, session_id, requested_by, recipient_id, status, created_at, null::jsonb from session_edit_outcomes
        where couple_id = ${ctx.couple.id} and recipient_id = ${ctx.me.userId}
    ) select i.*, to_jsonb(s.*) as session from items i left join sessions s on s.id = i.session_id and s.couple_id = ${ctx.couple.id}
    order by i.created_at desc`;
  return rows.filter((r) => r.session).map((r) => ({
    id: r.id, sessionId: r.session_id, requestedBy: r.requested_by, recipientId: r.recipient_id, status: r.status,
    createdAt: iso(r.created_at)!, proposed: r.proposed ?? null, session: toSession(r.session),
  }));
}

export async function getInboxSnapshot(coupleId: string, userId: string) {
  const rows = await sql`with items as (
    select id, 'pending' as version, recipient_id = ${userId} as unread
    from session_deletion_requests where couple_id = ${coupleId}
      and (recipient_id = ${userId} or requested_by = ${userId})
    union all
    select id, status, true from session_deletion_outcomes where couple_id = ${coupleId} and recipient_id = ${userId}
    union all
    select id, 'edited', true from session_edit_notices where couple_id = ${coupleId} and recipient_id = ${userId}
    union all
    select id, 'edit-pending:' || md5(proposed::text), recipient_id = ${userId} from session_edit_requests where couple_id = ${coupleId}
      and (recipient_id = ${userId} or requested_by = ${userId})
    union all
    select id, status, true from session_edit_outcomes where couple_id = ${coupleId} and recipient_id = ${userId}
    union all
    select id, 'mission:' || status || ':' || updated_at::text || ':' || (ends_at<=now() or (status='invited' and created_at<=now()-interval '7 days'))::text,
      (status='invited' and assignee_id=${userId} and ends_at>now() and created_at>now()-interval '7 days') or (status='active' and ends_at<=now()) or (status='declined' and issuer_id=${userId})
      from partner_missions where couple_id=${coupleId}
    union all
    select (m.edit_request->>'id')::uuid, 'goal-edit', m.assignee_id=${userId}
      from partner_missions m where m.couple_id=${coupleId} and m.edit_request is not null
        and m.status in ('invited','active') and m.ends_at>now()
        and (m.status='active' or m.created_at>now()-interval '7 days')
        and (m.edit_request->>'createdAt')::timestamptz>now()-interval '7 days'
        and (m.edit_request->'terms'->>'endsAt')::timestamptz>now()
    union all
    select r.id, 'goal-end', r.requested_by<>${userId}
      from partner_goal_end_requests r join partner_missions m on m.id=r.goal_id
      where m.couple_id=${coupleId} and m.status='active' and m.ends_at>now()
        and r.created_at>now()-interval '7 days'
    union all
    select id, 'ask:' || coalesce(decision,'pending'), (recipient_id=${userId} and decision is null) or (requested_by=${userId} and decision is not null)
      from partner_item_asks where couple_id=${coupleId} and created_at>now()-interval '7 days'
        and (requested_by=${userId} or (recipient_id=${userId} and decision is null))
    union all
    select id, 'storage-declined', true from partner_storage_declines
      where couple_id=${coupleId} and recipient_id=${userId} and created_at>now()-interval '7 days'
    union all
    select i.id, 'storage:' || i.status || ':' || coalesce(i.requested_at::text,'') || ':' || coalesce((i.requested_at<=now()-interval '7 days')::text,'false'),
      i.status='requested' and i.issuer_id=${userId} and i.requested_at>now()-interval '7 days'
    from partner_storage_items i left join partner_missions m on m.id=i.mission_id and i.kind='claim'
    where i.couple_id=${coupleId} and (i.status='used' or now()<coalesce(
      ((m.failure_claim->>'expiresOn')::date + 1)::timestamp at time zone 'UTC',
      case when i.created_at<${STORAGE_EXPIRATION_ROLLOUT}::timestamptz then ${EXISTING_STORAGE_EXPIRES_AT}::timestamptz
        else (date_trunc('day', i.created_at at time zone 'UTC') + interval '6 months 1 day') at time zone 'UTC' end
    ))
  ) select count(*) filter(where unread)::int as count,
    md5(coalesce(string_agg(id::text || version, ',' order by id), '')) as version,
    (select id from sessions where couple_id = ${coupleId} and status = 'active' limit 1) as active
    from items`;
  return { count: Number(rows[0].count), version: String(rows[0].version), active: rows[0].active as string | null };
}
