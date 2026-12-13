import {randomUUID} from 'node:crypto';
import type {NeonQueryFunction} from '@neondatabase/serverless';
import {getPartnerMissionBoard, type PartnerMissionActor} from './partner-mission-store.ts';
import type {GoalEditRequest, GoalTerms} from './partner-goal-terms.ts';

import {earliestGoalDate} from './goal-schedule.ts';
import {safeTz} from './tz.ts';

type Client = NeonQueryFunction<false, false>;

export async function proposeGoalEdit(client:Client, actor:PartnerMissionActor, id:string, termsRevision:number, terms:GoalTerms, now=new Date(), timeZone=terms.goals?.[0]?.timeZone??'UTC') {
  const request:GoalEditRequest = {id:randomUUID(), createdAt:now.toISOString(), terms};
  const zone=safeTz(timeZone);
  const earliest=earliestGoalDate(now,zone);
  const rows = await client`update partner_missions m set edit_request=${JSON.stringify(request)}::jsonb
    from couples c, profiles issuer, profiles assignee
    where m.id=${id} and m.couple_id=${actor.coupleId} and m.issuer_id=${actor.userId} and m.assignee_id=${actor.partnerId}
      and c.id=m.couple_id and c.unpaired_at is null
      and issuer.user_id=m.issuer_id and issuer.couple_id=c.id and assignee.user_id=m.assignee_id and assignee.couple_id=c.id
      and m.terms_revision=${termsRevision} and m.status in ('invited','active') and m.ends_at>${request.createdAt}::timestamptz
      and (m.status='active' or m.created_at>${request.createdAt}::timestamptz-interval '7 days')
      and (${terms.startsAt}::timestamptz=m.starts_at or (${terms.startsAt}::timestamptz at time zone ${zone})::date>=${earliest}::date)
      and ${terms.endsAt}::timestamptz>${request.createdAt}::timestamptz
      and (m.edit_request is null or (m.edit_request->>'createdAt')::timestamptz<=${request.createdAt}::timestamptz-interval '7 days'
        or (m.edit_request->'terms'->>'endsAt')::timestamptz<=${request.createdAt}::timestamptz)
    returning m.id`;
  return rows.length>0;
}

export async function resolveGoalEdit(client:Client, actor:PartnerMissionActor, goalId:string, requestId:string, decision:'approve'|'decline'|'withdraw', now=new Date()) {
  const at=now.toISOString();
  if (decision==='approve') await getPartnerMissionBoard(client,actor,now);
  const results=await client.transaction(tx=>[
    tx`select user_id from profiles where user_id in (${actor.userId},${actor.partnerId}) order by user_id for share`,
    tx`select pg_advisory_xact_lock(hashtextextended(${actor.coupleId},0))`,
    tx`with approved as (
      update partner_missions m set edit_request=null,
        starts_at=case when ${decision}='approve' then (m.edit_request->'terms'->>'startsAt')::timestamptz else m.starts_at end,
        ends_at=case when ${decision}='approve' then (m.edit_request->'terms'->>'endsAt')::timestamptz else m.ends_at end,
        metric=case when ${decision}='approve' then m.edit_request->'terms'->>'metric' else m.metric end,
        target=case when ${decision}='approve' then (m.edit_request->'terms'->>'target')::numeric else m.target end,
        goals=case when ${decision}='approve' then nullif(m.edit_request->'terms'->'goals','null'::jsonb) else m.goals end,
        reward=case when ${decision}='approve' then m.edit_request->'terms'->'reward' else m.reward end,
        bonus_reward=case when ${decision}='approve' then m.edit_request->'terms'->'bonusReward' else m.bonus_reward end,
        bonus_multiplier=case when ${decision}='approve' then (m.edit_request->'terms'->>'bonusMultiplier')::numeric else m.bonus_multiplier end,
        failure_claim=case when ${decision}='approve' then m.edit_request->'terms'->'failureClaim' else m.failure_claim end,
        evaluated_at=case when ${decision}='approve' then null else m.evaluated_at end,
        goal_progress=case when ${decision}='approve' then null else m.goal_progress end,
        revision=m.revision+case when ${decision}='approve' then 1 else 0 end,
        terms_revision=m.terms_revision+case when ${decision}='approve' then 1 else 0 end,
        updated_at=${at}
      from couples c, profiles issuer, profiles assignee
      where m.id=${goalId} and m.couple_id=${actor.coupleId} and c.id=m.couple_id and c.unpaired_at is null
        and issuer.user_id=m.issuer_id and issuer.couple_id=c.id and assignee.user_id=m.assignee_id and assignee.couple_id=c.id
        and (( ${decision}='withdraw' and m.issuer_id=${actor.userId} and m.assignee_id=${actor.partnerId})
          or (${decision}<>'withdraw' and m.assignee_id=${actor.userId} and m.issuer_id=${actor.partnerId}))
        and m.status in ('invited','active') and m.ends_at>${at}::timestamptz
        and (m.status='active' or m.created_at>${at}::timestamptz-interval '7 days')
        and m.edit_request->>'id'=${requestId} and (m.edit_request->>'createdAt')::timestamptz>${at}::timestamptz-interval '7 days'
        and (${decision}<>'approve' or (m.edit_request->'terms'->>'endsAt')::timestamptz>${at}::timestamptz)
      returning m.id
    ), retained as (
      update partner_storage_items i set retained_after_goal_edit=true from approved a
      where i.mission_id=a.id and ${decision}='approve' and i.status in ('ready','requested')
    ) select id from approved`,
  ]);
  if (!results[2].length) return false;
  if (decision==='approve') await getPartnerMissionBoard(client,actor,now);
  return true;
}
