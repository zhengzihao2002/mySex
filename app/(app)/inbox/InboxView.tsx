'use client';
import {dismissDeclinedPartnerGoal, dismissStorageDecline, resolvePartnerGoalEnd} from '@/app/partner-mission-actions';
import type {GoalEndRequest} from '@/lib/partner-goal-end';
import {PartnerItemAskCard} from '@/components/PartnerItemAsk';
import type {ItemAsk} from '@/lib/partner-item-asks';
import {rewardLabel} from '@/lib/reward-catalog';
import {ItemDetails} from '@/components/PartnerStorage';
import type {PartnerMission,StorageItem} from '@/lib/partner-mission-store';
import {GoalEditCard,PartnerGoalCard} from '@/components/PartnerMissions';
import { SymbolIcon } from '@/components/SymbolIcon';

import Link from 'next/link';
import { useEffect, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { Check, ChevronLeft, Inbox, RefreshCw, TriangleAlert } from 'lucide-react';
import { markEditNoticeRead, cancelEditRequest, markEditOutcomeRead, respondToEditRequest, cancelDeletionRequest, markDeletionRequestRead, respondToDeletionRequest } from '@/app/actions';
import { FormError } from '@/components/FormError';
import {SessionEditDiff} from '@/components/SessionEditDiff';
import {inboxTimeLeft,inboxUrgent} from '@/lib/inbox-retention';
import { useT } from '@/components/I18nProvider';
import { KIND_META } from '@/components/KindPicker';
import { Sheet } from '@/components/Sheet';
import { useTz } from '@/components/TzProvider';
import { useRun } from '@/components/useRun';
import { dayInTz } from '@/lib/tz';
import type { SessionDeletionRequest, SessionEditNotice, SessionEditRequest } from '@/lib/types';

export function InboxView({ requests, notices, edits, meId, partnerName, storageRequests=[], goalEndRequests=[], itemAsks=[], storageDeclines=[], goalInvites=[], declinedGoals=[], goalEdits=[] }: {
  goalInvites?:PartnerMission[];
  goalEdits?:PartnerMission[];
  declinedGoals?:PartnerMission[];
  storageDeclines?:Array<{id:string;title:string;reason:string}>;
  itemAsks?:ItemAsk[];
  goalEndRequests?:GoalEndRequest[];
  storageRequests?:StorageItem[];
  requests: SessionDeletionRequest[]; notices: SessionEditNotice[]; edits: SessionEditRequest[]; meId: string; partnerName: string;
}) {
  const { t } = useT();
  const router = useRouter();
  const [refreshing, refresh] = useTransition();
  const [now,setNow]=useState(()=>Date.now());
  useEffect(()=>{const timer=setInterval(()=>setNow(Date.now()),60000);return()=>clearInterval(timer);},[]);
  const urgentFirst=<T extends {createdAt:string}>(items:T[])=>[...items].sort((a,b)=>Number(inboxUrgent(b.createdAt,now))-Number(inboxUrgent(a.createdAt,now))||new Date(a.createdAt).getTime()-new Date(b.createdAt).getTime());
  type Item={type:'deletion';value:SessionDeletionRequest}|{type:'edit';value:SessionEditRequest}|{type:'notice';value:SessionEditNotice};
  const items:Item[]=[...requests.map(value=>({type:'deletion' as const,value})),...edits.map(value=>({type:'edit' as const,value})),...notices.map(value=>({type:'notice' as const,value}))];
  const groups=[
    {title:t('Needs your agreement'),items:items.filter(i=>i.type!=='notice'&&i.value.status==='pending'&&i.value.recipientId===meId)},
    {title:t('Waiting for your partner'),items:items.filter(i=>i.type!=='notice'&&i.value.status==='pending'&&i.value.requestedBy===meId)},
    {title:t('Unread replies and updates'),items:items.filter(i=>i.type==='notice'||i.value.status!=='pending')},
  ];
  const hasInboxItems = items.length > 0 || storageRequests.length > 0 || goalEndRequests.length > 0 || goalInvites.length > 0 || declinedGoals.length > 0
    || goalEdits.length > 0 || itemAsks.length > 0 || storageDeclines.length > 0;
  return (
    <div className="space-y-5 pt-2" data-motion>
      <header className="flex items-center gap-2">
        <Link href="/home" className="rounded-full bg-surface-2 p-2" aria-label={t('Back')}><ChevronLeft size={20} /></Link>
        <h1 className="font-display flex-1 text-3xl font-bold">{t('Inbox')}</h1>
        <button className="btn-ghost px-3" disabled={refreshing} onClick={() => refresh(() => router.refresh())} aria-label={t('Refresh inbox')}>
          <RefreshCw size={18} className={refreshing ? 'animate-spin' : ''} />
        </button>
      </header>
      {goalEdits.length>0&&<section className="space-y-3"><h2 className="font-display text-xl">{t('Goal edit requests')}</h2>
        {goalEdits.map(mission=><GoalEditCard key={mission.editRequest!.id} mission={mission} meId={meId}/>)}
      </section>}
      {goalInvites.length>0&&<section className="space-y-3"><h2 className="font-display text-xl">{t('Goal invitations')}</h2>
        {goalInvites.map(mission=><PartnerGoalCard key={mission.id} mission={mission} meId={meId} partnerName={partnerName}/>)}
      </section>}
      {declinedGoals.length>0&&<section className="space-y-3"><h2 className="font-display text-xl">{t('Goal replies')}</h2>
        {declinedGoals.map(mission=><DeclinedGoalCard key={mission.id} mission={mission} partnerName={partnerName}/>)}
      </section>}
      {storageRequests.length>0&&<section className="space-y-4"><h2 className="font-display text-xl">{t('Item use requests')}</h2>{storageRequests.map(item=><article key={item.id} className="card"><ItemDetails item={item} meId={meId} partnerName={partnerName} onDone={()=>router.refresh()}/></article>)}</section>}
      {goalEndRequests.length>0&&<section className="space-y-3"><h2 className="font-display text-xl">{t('Goal end requests')}</h2>
        {goalEndRequests.map(request=><GoalEndCard key={request.id} request={request} outgoing={request.requestedBy===meId}/>)}
      </section>}
      {itemAsks.length>0&&<section className="space-y-3"><h2 className="font-display text-xl">{t('Item requests')}</h2>
        {itemAsks.map(item=><PartnerItemAskCard key={item.id} item={item} outgoing={item.requestedBy===meId}/>)}
      </section>}
      {storageDeclines.length>0&&<section className="space-y-3"><h2 className="font-display text-xl">{t('Item use replies')}</h2>
        {storageDeclines.map(reply=><StorageDeclineCard key={reply.id} reply={reply}/>)}
      </section>}
      <p className="text-sm text-ink-2">{t('Shared sessions are changed or deleted only when both of you agree. Declining keeps the record as it is and notifies the requester.')}</p>
      <p className="text-xs text-ink-3">{t('Inbox items are deleted from the database after 7 days. Unanswered requests are cancelled without changing the record. Handled requests and read replies are deleted sooner.')}</p>
      {!hasInboxItems && (
        <div className="card py-10 text-center text-ink-3">
          <Inbox className="mx-auto mb-3" size={30} />
          <p className="font-semibold text-ink">{t('Your inbox is empty')}</p>
        </div>
      )}
      {groups.filter(group=>group.items.length).map(group=><section key={group.title} className="space-y-3" aria-label={group.title}>
        <h2 className="px-1 text-sm font-semibold text-ink-2">{group.title} · {group.items.length}</h2>
        {urgentFirst(group.items.map(item=>({...item,createdAt:item.value.createdAt}))).map(item=>item.type==='edit'
          ?<EditRequestCard key={item.type+item.value.id} edit={item.value} meId={meId} partnerName={partnerName} now={now}/>
          :item.type==='deletion'?<RequestCard key={item.type+item.value.id} request={item.value} meId={meId} partnerName={partnerName} now={now}/>
          :<EditNotice key={item.type+item.value.id} notice={item.value} partnerName={partnerName} now={now}/>)}
      </section>)}
    </div>
  );
}

function RequestCard({ request: r, meId, partnerName, now }: {
  request: SessionDeletionRequest; meId: string; partnerName: string; now:number;
}) {
  const { t, f } = useT();
  const { tz } = useTz();
  const { run, pending, error } = useRun();
  const [confirmApproval, setConfirmApproval] = useState(false);
  const mine = r.requestedBy === meId;
  const unread = r.status !== 'pending';
  const s = r.session;
  const status = {
    pending: mine ? t('Request sent. The session is kept until your partner agrees.') : t('{name} requests deletion of this session.', { name: partnerName }),
    approved: mine ? t('{name} agreed. The session was deleted for both of you.', { name: partnerName }) : t('You both agreed. The session was deleted.'),
    declined: mine ? t('{name} declined your deletion request. The session has been kept.', { name: partnerName }) : t('You declined. The session has been kept and your partner was notified.'),
    cancelled: t('The requester withdrew this request. The session was kept.'),
    expired: t('The session changed after the request. Nothing was deleted. A new request is needed.'),
  }[r.status];
  return (
    <article className={`card space-y-3 ${inboxUrgent(r.createdAt,now)?'border-menstrual ring-1 ring-menstrual/40':unread ? 'border-rose/60' : ''}`}>
      <p className="text-xs font-semibold text-ink-2">{t('Deletion request')}</p>
      <InboxExpiry createdAt={r.createdAt} now={now}/>
      <div className="flex items-start gap-2">
        <span className="text-xl"><SymbolIcon value={KIND_META[r.sessionKind].emoji} size={20}/></span>
        <div className="min-w-0 flex-1">
          <h3 className="font-semibold">
            {t(KIND_META[r.sessionKind].label)} · {f.prettyDate(dayInTz(r.sessionStartedAt, tz), { year: true })}
          </h3>
          <p className="text-xs text-ink-3">{f.timeInTz(r.sessionStartedAt, tz)} · {f.dateTimeInTz(r.createdAt, tz)}</p>
        </div>
        {unread && <span className="rounded-full bg-rose/20 px-2 py-1 text-xs font-semibold text-rose-2">{t('New')}</span>}
      </div>
      <p className="text-sm text-ink-2" role={unread ? 'status' : undefined}>{status}</p>
      {r.status === 'pending' && s && (
        <details className="rounded-2xl bg-surface-2 p-3 text-sm">
          <summary className="cursor-pointer font-medium">{t('Review session details')}</summary>
          <div className="mt-2 space-y-1 text-ink-2">
            <p>{t(KIND_META[s.kind].label)} · {f.dateTimeInTz(s.startedAt, tz)}</p>
            <p>{s.status === 'active' ? t('Live timer is still running or paused.') : f.formatDuration(s.durationSec ?? 0)}</p>
            {s.place && <p className="break-words">{t('Where')}: {s.place}</p>}
            {s.rating && <p><SymbolIcon value="🔥" size={14}/>{s.rating}/5</p>}
            <p>{t('Her orgasms 💦')}: {s.herOrgasms ?? '–'} · {t('His orgasms 🍆')}: {s.hisOrgasms ?? '–'}</p>
            {s.tags.length > 0 && <p>{s.tags.map((tag) => t(tag)).join(' · ')}</p>}
            {s.notes && <p className="break-words whitespace-pre-wrap">{s.notes}</p>}
          </div>
        </details>
      )}
      {r.status === 'pending' && r.changed && <p className="text-sm text-luteal">{t('This session has changed. Approval will close this request without deleting anything; send a new request for the updated record.')}</p>}
      {r.status === 'pending' && (mine ? (
        <button className="btn-ghost w-full" disabled={pending} onClick={() => run(() => cancelDeletionRequest(r.id))}>{t('Withdraw request')}</button>
      ) : (
        <div className="grid grid-cols-2 gap-2">
          <button className="btn-ghost" disabled={pending} onClick={() => run(() => respondToDeletionRequest(r.id, 'declined'))}>{t('Decline & keep')}</button>
          <button className="btn bg-menstrual text-bg" disabled={pending} onClick={async () => {
            if (r.changed) await run(() => respondToDeletionRequest(r.id, 'approved'));
            else setConfirmApproval(true);
          }}>{r.changed ? t('Close outdated request') : t('Agree to delete')}</button>
        </div>
      ))}
      {unread && <button className="btn-ghost w-full" disabled={pending} onClick={() => run(() => markDeletionRequestRead(r.id))}><Check size={16} /> {t('Mark read')}</button>}
      <FormError error={error} />
      <Sheet open={confirmApproval} onClose={() => setConfirmApproval(false)} title={t('Agree to delete for both of you?')}>
        <p className="mb-4 text-sm text-ink-2">{t('Your partner has already requested deletion. Agreeing permanently removes this session from both histories. This cannot be undone.')}</p>
        <FormError error={error} />
        <div className="grid grid-cols-2 gap-3">
          <button className="btn-ghost" onClick={() => setConfirmApproval(false)}>{t('Cancel')}</button>
          <button className="btn bg-menstrual text-bg" disabled={pending} onClick={async () => {
            if (await run(() => respondToDeletionRequest(r.id, 'approved'))) setConfirmApproval(false);
          }}>{t('Agree & delete')}</button>
        </div>
      </Sheet>
    </article>
  );
}

function EditNotice({ notice: n, partnerName,now }: { notice: SessionEditNotice; partnerName: string;now:number }) {
  const { t, f } = useT();
  const { tz } = useTz();
  const { run, pending, error } = useRun();
  return <article className={`card space-y-3 ${inboxUrgent(n.createdAt,now)?'border-menstrual ring-1 ring-menstrual/40':!n.readAt ? 'border-rose/60' : ''}`}>
    <InboxExpiry createdAt={n.createdAt} now={now}/>
    <p className="font-semibold">{t('{name} updated a shared session.', { name: partnerName })} {!n.readAt && <span className="text-xs text-rose-2">{t('New')}</span>}</p>
    <p className="text-xs text-ink-3">{f.dateTimeInTz(n.createdAt, tz)}</p>
    <details className="rounded-2xl bg-surface-2 p-3 text-sm"><summary className="cursor-pointer">{t('Review current session')}</summary>
      <div className="mt-2 space-y-2"><p>{t(KIND_META[n.session.kind].label)} · {f.dateTimeInTz(n.session.startedAt, tz)}</p>
      <p>{f.formatDuration(n.session.durationSec ?? 0)}</p><p>{n.session.place}</p>
      {n.session.rating && <p><SymbolIcon value="🔥" size={14}/>{n.session.rating}/5</p>}
      <p>{t('Her orgasms 💦')}: {n.session.herOrgasms ?? '–'} · {t('His orgasms 🍆')}: {n.session.hisOrgasms ?? '–'}</p>
      <p>{n.session.tags.map(tag => t(tag)).join(' · ')}</p><p className="whitespace-pre-wrap break-words">{n.session.notes}</p></div>
    </details>
    {!n.readAt && <button className="btn-ghost w-full" disabled={pending} onClick={() => run(() => markEditNoticeRead(n.id))}>{t('Mark read')}</button>}
    <FormError error={error} />
  </article>;
}

function EditRequestCard({ edit: e, meId, partnerName,now }: { edit: SessionEditRequest; meId: string; partnerName: string;now:number }) {
  const { t, f } = useT();
  const { tz } = useTz();
  const { run, pending, error } = useRun();
  const mine = e.requestedBy === meId;
  const answered = e.status !== 'pending';
  const s = e.session;
  const p = e.proposed;
  const status = {
    pending: mine ? t('Personal entries are saved. Shared changes wait for your partner’s agreement.') : t('{name} wants to change this session.', { name: partnerName }),
    approved: t('{name} agreed. The change was applied.', { name: partnerName }),
    declined: t('{name} declined your change. The session was kept as it was.', { name: partnerName }),
    cancelled: t('The change was withdrawn.'),
    expired: t('The session changed after the request. Nothing was applied. Send the change again.'),
  }[e.status];
  return (
    <article className={`card space-y-3 ${inboxUrgent(e.createdAt,now)?'border-menstrual ring-1 ring-menstrual/40':answered || !mine ? 'border-rose/60' : ''}`}>
      <p className="text-xs font-semibold text-ink-2">{t('Edit request')}</p>
      <InboxExpiry createdAt={e.createdAt} now={now}/>
      <div className="flex items-start gap-2">
        <span className="text-xl"><SymbolIcon value={KIND_META[s.kind].emoji} size={20}/></span>
        <div className="min-w-0 flex-1">
          <h3 className="font-semibold">{t(KIND_META[s.kind].label)} · {f.prettyDate(dayInTz(s.startedAt, tz), { year: true })}</h3>
          <p className="text-xs text-ink-3">{f.dateTimeInTz(e.createdAt, tz)}</p>
        </div>
      </div>
      <p className="text-sm text-ink-2" role={answered ? 'status' : undefined}>{status}</p>
      {p&&<SessionEditDiff session={s} proposed={p}/>}
      {!answered && (mine ? (
        <button className="btn-ghost w-full" disabled={pending} onClick={() => run(() => cancelEditRequest(e.id))}>{t('Withdraw change')}</button>
      ) : (
        <div className="grid grid-cols-2 gap-2">
          <button className="btn-ghost" disabled={pending} onClick={() => run(() => respondToEditRequest(e.id, 'declined',JSON.stringify(p)))}>{t('Decline & keep')}</button>
          <button className="btn-primary" disabled={pending} onClick={() => run(() => respondToEditRequest(e.id, 'approved',JSON.stringify(p)))}>{t('Agree to change')}</button>
        </div>
      ))}
      {answered && <button className="btn-ghost w-full" disabled={pending} onClick={() => run(() => markEditOutcomeRead(e.id))}><Check size={16} /> {t('Mark read')}</button>}
      <FormError error={error} />
    </article>
  );
}

function InboxExpiry({createdAt,now}:{createdAt:string;now:number}) {
  const {t}=useT();
  const remaining=inboxTimeLeft(createdAt,now);
  const urgent=inboxUrgent(createdAt,now);
  const label=remaining===0?t('Expired — cancelled'):remaining<=3600000?t('Expires in {n} min',{n:Math.ceil(remaining/60000)}):urgent?t('Expires in {n} hours',{n:Math.ceil(remaining/3600000)}):t('Expires in {n} days',{n:Math.ceil(remaining/86400000)});
  return <p className={urgent?'inline-flex rounded-full bg-menstrual/20 px-2.5 py-1 text-xs font-bold text-menstrual':'text-xs text-ink-3'}>{urgent&&<TriangleAlert size={13} className="mr-1" aria-hidden="true"/>}{label}</p>;
}


function GoalEndCard({request,outgoing}:{request:GoalEndRequest;outgoing:boolean}){
  const {t,f}=useT();
  const {tz}=useTz();
  const {run,pending,error}=useRun();
  return <article className="card space-y-3">
    <h3 className="break-words font-semibold">{request.title==='Partner mission'||request.title==='Partner goal'?t('Partner goal'):request.title}</h3>
    <p className="text-xs text-ink-3">{f.prettyRange(dayInTz(request.startsAt,tz),dayInTz(new Date(Date.parse(request.endsAt)-1).toISOString(),tz))}</p>
    <p className="text-sm text-ink-2">{outgoing?t('Waiting for your partner'):t('Your partner is asking to end this goal.')}</p>
    <FormError error={error}/>
    {outgoing
      ? <button className="btn-ghost w-full" disabled={pending} onClick={()=>run(()=>resolvePartnerGoalEnd(request.id,'withdraw'))}>{t('Withdraw request')}</button>
      : <div className="grid grid-cols-2 gap-2">
        <button className="btn-ghost" disabled={pending} onClick={()=>run(()=>resolvePartnerGoalEnd(request.id,'decline'))}>{t('Decline & keep')}</button>
        <button className="btn-primary" disabled={pending} onClick={()=>run(()=>resolvePartnerGoalEnd(request.id,'approve'))}>{t('Agree to end goal')}</button>
      </div>}
  </article>;
}


function StorageDeclineCard({reply}:{reply:{id:string;title:string;reason:string}}){
  const {t}=useT();
  const {run,pending,error}=useRun();
  return <article className="card space-y-3">
    <h3 className="break-words font-semibold">{rewardLabel(reply.title,t)}</h3>
    <p className="text-sm text-ink-2">{t('Use request declined · Item returned to Storage')}</p>
    {reply.reason&&<div className="rounded-xl bg-bg/40 p-3">
      <p className="mb-1 text-xs text-ink-3">{t('Reason for declining')}</p>
      <p className="whitespace-pre-wrap break-words text-sm text-ink-2">{reply.reason}</p>
    </div>}
    <FormError error={error}/>
    <button className="btn-ghost w-full" disabled={pending} onClick={()=>run(()=>dismissStorageDecline(reply.id))}>{t('Dismiss')}</button>
  </article>;
}


function DeclinedGoalCard({mission:m,partnerName}:{mission:PartnerMission;partnerName:string}){
  const {t,f}=useT();
  const {tz}=useTz();
  const {run,pending,error}=useRun();
  return <article className="card space-y-3 border-rose/60">
    <p className="text-xs font-semibold text-ink-2">{t('Goal invitation declined')}</p>
    <h3 className="break-words font-semibold">{t('{name} declined your goal invitation.',{name:partnerName})}</h3>
    <p className="text-xs text-ink-3">{f.prettyRange(dayInTz(m.startsAt,tz),dayInTz(new Date(Date.parse(m.endsAt)-1).toISOString(),tz))}</p>
    <p className="text-sm text-ink-2">{t('The goal has been removed. Dismissing this reply deletes it for good.')}</p>
    <FormError error={error}/>
    <button className="btn-ghost w-full" disabled={pending} onClick={()=>run(()=>dismissDeclinedPartnerGoal(m.id))}><Check size={16}/> {t('Dismiss')}</button>
  </article>;
}
