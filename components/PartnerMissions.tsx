'use client';

import Link from 'next/link';
import {MissionBack} from './MissionBack';
import {useEffect,useState} from 'react';
import {useRouter} from 'next/navigation';
import {ArrowDownLeft,ArrowUpRight,Check,ChevronRight,Clock3,Flag,Gift,Layers3,PackageOpen,Plus,Sparkles,Target,Timer,Waypoints} from 'lucide-react';
import {motion} from 'motion/react';
import {createPartnerMission,proposePartnerGoalEdit,resolvePartnerGoalEdit,respondPartnerMission,requestPartnerGoalEnd} from '@/app/partner-mission-actions';
import {GoalNumberInput} from './GoalNumberInput';
import {GoalDateRangePicker,localGoalDates,minutesPlanMode,plannedTotal} from './GoalDateRangePicker';
import {REWARD_CATALOG,rewardLabel} from '@/lib/reward-catalog';
import {GOAL_ACTIVITIES, goalPositionLimit, type GoalActivity, type MissionGoal} from '@/lib/partner-mission-rules';
import type {GoalTerms} from '@/lib/partner-goal-terms';
import {dayInTz} from '@/lib/tz';
import type {PartnerMission} from '@/lib/partner-mission-store';
import {endOfStorageDate,storageExpirationLabel} from '@/lib/storage-expiration';
import {useT} from './I18nProvider';
import {useRun} from './useRun';
import {Sheet} from './Sheet';
import {FormError} from './FormError';
import {REWARD_ICONS,RewardToken,type RewardIcon} from './RewardToken';

// i18n:begin
const GOAL_ACTIVITY_LABELS: Record<GoalActivity, string> = {
  intercourse: 'Intercourse',
  oral: 'Oral',
  either: 'Either activity',
};
// i18n:end

type Metric='active_minutes'|'total_minutes'|'sessions'|'positions';
type Reward={expiresOn?:string;quantity?:number;amount?:number;currency?:string;catalogKey?:string;title:string;details:string;icon:RewardIcon};
const METRICS=[{key:'active_minutes' as const,label:'Active minutes',short:'active min',Icon:Timer},{key:'total_minutes' as const,label:'Total minutes',short:'total min',Icon:Clock3},{key:'sessions' as const,label:'Saved records',short:'records',Icon:Layers3},{key:'positions' as const,label:'Different positions',short:'positions',Icon:Waypoints}];
const localDate=(date:Date)=>new Date(date.getTime()-date.getTimezoneOffset()*60000).toISOString().slice(0,16);
const blankReward=():Reward=>({catalogKey:'',title:'',details:'',icon:'gift'});

export function PartnerMissions({missions,meId,partnerName}:{missions:PartnerMission[];meId:string;partnerName:string}){
  const {t}=useT(),router=useRouter();
  const [create,setCreate]=useState(false),[filter,setFilter]=useState<'for_me'|'from_me'|'archive'>('for_me');
  const [now,setNow]=useState(()=>Date.now());
  useEffect(()=>{const refresh=()=>{if(document.visibilityState==='visible'&&!document.querySelector('[role="dialog"],dialog[open]')){setNow(Date.now());router.refresh();}};const id=setInterval(refresh,15000);window.addEventListener('focus',refresh);return()=>{clearInterval(id);window.removeEventListener('focus',refresh);};},[router]);
  const alive=(m:PartnerMission)=>m.status==='invited'||m.status==='active';
  const invitations=missions.filter(m=>m.assigneeId===meId&&m.status==='invited'&&!m.expired).length;
  const active=missions.filter(m=>m.status==='active'&&!m.expired).length;
  const shown = missions.filter(m => {
    // Past goals are finished goals only; declined and cancelled ones disappear.
    if (filter === 'archive') return m.status === 'settled' || (m.status === 'active' && m.expired);
    return alive(m) && !m.expired && (filter === 'for_me' ? m.assigneeId === meId : m.issuerId === meId);
  });
  const date=useGoalDate();
  return <div className="space-y-5 pt-2">
    <header><MissionBack/><div className="flex items-start justify-between gap-3"><div><p className="eyebrow mb-1 text-rose-2">{t('Made for each other')}</p><h1 className="font-display text-3xl font-bold">{t('Partner goals')}</h1></div><Link href="/storage" className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl border border-line bg-surface-2 text-rose-2" aria-label={t('Storage')}><PackageOpen size={23}/></Link></div></header>
    <section className="relative isolate overflow-hidden rounded-[28px] border border-rose/25 bg-gradient-to-br from-plum/30 via-surface to-surface p-5">
      <div aria-hidden="true" className="pointer-events-none absolute -right-10 -top-10 h-40 w-40 rounded-full bg-rose/15 blur-3xl"/>
      <div className="relative flex items-start gap-4"><span className="flex h-14 w-14 shrink-0 items-center justify-center rounded-[20px] border border-rose/20 bg-rose/10 text-rose-2"><Flag size={27} strokeWidth={1.4}/></span><div><h2 className="font-display text-2xl">{t('Your rules. Their next adventure.')}</h2><p className="mt-2 text-sm leading-relaxed text-ink-2">{t('Set a goal and track your progress with saved records.')}</p></div></div>
      <div className="relative my-5 grid grid-cols-3 divide-x divide-line border-y border-line/60 py-3 text-center"><div><b className="text-xl tabular-nums text-rose-2">{active}</b><p className="mt-1 text-[10px] text-ink-3">{t('Live goals')}</p></div><div><b className="text-xl tabular-nums">{invitations}</b><p className="mt-1 text-[10px] text-ink-3">{t('Invitations')}</p></div><div><b className="text-xl tabular-nums text-luteal">{missions.filter(m=>m.baseComplete).length}</b><p className="mt-1 text-[10px] text-ink-3">{t('Targets reached')}</p></div></div>
      <button className="btn-primary relative w-full" onClick={()=>setCreate(true)}><Plus size={18}/>{t('Create a goal for {name}',{name:partnerName})}</button>
    </section>
    <Link href="/storage" className="flex items-center gap-3 rounded-2xl border border-line bg-surface/70 p-4"><PackageOpen className="text-luteal" size={21}/><span className="flex-1"><b className="block text-sm">{t('Your Storage')}</b><span className="text-xs text-ink-3">{t('Earned surprises, ready when you both are.')}</span></span><ChevronRight size={18} className="text-ink-3"/></Link>
    <div className="flex gap-1 rounded-2xl border border-line bg-bg/30 p-1" role="group" aria-label={t('Goal direction')}>
      {([{key:'for_me',label:'For you',Icon:ArrowDownLeft},{key:'from_me',label:'From you',Icon:ArrowUpRight},{key:'archive',label:'Past goals',Icon:Flag}] as const).map(({key,label,Icon})=><button key={key} onClick={()=>setFilter(key)} aria-pressed={filter===key} className={`flex min-h-11 flex-1 items-center justify-center gap-1.5 rounded-xl px-2 text-xs transition ${filter===key?'bg-rose/15 text-rose-2':'text-ink-3'}`}><Icon size={14}/>{t(label)}</button>)}
    </div>
    {shown.length===0?<div className="rounded-3xl border border-dashed border-line px-5 py-10 text-center"><Sparkles size={26} className="mx-auto mb-3 text-rose-2"/><h2 className="font-display text-xl">{t('A blank page for your next challenge.')}</h2><p className="mt-2 text-sm text-ink-3">{filter==='from_me'?t('Create something only your partner could dream of earning.'):filter==='archive'?t('Past goals will appear here.'):t('Your partner’s invitations will appear here.')}</p>{filter==='for_me'&&<button className="chip mt-4" onClick={()=>setFilter('from_me')}>{t('See goals you created')}</button>}</div>:<div className="space-y-4">{shown.map(m=><MissionCard key={m.id} mission={m} meId={meId} partnerName={partnerName} date={date} now={now}/>)}</div>}
    <p className="px-1 text-xs leading-relaxed text-ink-3">{t('Only joined goals count. Ending an active goal requires both partners to agree.')}</p>
    <Sheet open={create} onClose={()=>setCreate(false)} stableHeight title={t('Create a partner goal')}>{create&&<MissionCreator partnerName={partnerName} onDone={()=>{setCreate(false);setFilter('from_me');}}/>}</Sheet>
  </div>;
}

function useGoalDate(){
  const {lang}=useT();
  return (s:string)=>new Date(s).toLocaleString(lang==='zh'?'zh-CN':'en',{month:'short',day:'numeric',hour:'numeric',minute:'2-digit'});
}

/** A goal card outside the goal list (Inbox invitations). */
export function PartnerGoalCard({mission,meId,partnerName}:{mission:PartnerMission;meId:string;partnerName:string}){
  const date=useGoalDate();
  const [now]=useState(()=>Date.now());
  return <MissionCard mission={mission} meId={meId} partnerName={partnerName} date={date} now={now}/>;
}

function MissionCard({mission:m,meId,partnerName,date,now}:{mission:PartnerMission;meId:string;partnerName:string;date:(s:string)=>string;now:number}){
  const {t,lang}=useT(),action=useRun();const [confirmEnd,setConfirmEnd]=useState(false);
  const [edit,setEdit]=useState(false);
  const windowDate=(instant:string,end=false)=>m.goals?.some(g=>g.dateOnly)?new Intl.DateTimeFormat(lang==='zh'?'zh-CN':'en-US',{timeZone:m.goals[0].timeZone??Intl.DateTimeFormat().resolvedOptions().timeZone,year:'numeric',month:'short',day:'numeric'}).format(new Date(Date.parse(instant)-(end?1:0))):date(instant);
  const mine=m.issuerId===meId,metric=METRICS.find(x=>x.key===m.metric)!;
  const ratio=Math.min(1,m.value/m.target),bonusTarget=m.bonusMultiplier?m.target*m.bonusMultiplier:null;
  const live=m.status==='active'&&!m.expired,invite=m.status==='invited'&&!m.expired;
  const hours=Math.max(0,Math.ceil((Date.parse(m.endsAt)-now)/3600000));
  const state=m.status==='declined'?t('Invitation declined'):m.expired?(m.baseComplete?t('Target reached'):t('Window closed')):invite?t('Invitation'):m.baseComplete?t('Target reached'):t('In progress');
  return <article className={`overflow-hidden rounded-[26px] border bg-surface ${m.baseComplete?'border-luteal/35':'border-line'}`}>
    <div className="p-5"><div className="flex items-start justify-between gap-3"><div className="min-w-0"><p className={`mb-1 text-xs font-semibold ${m.baseComplete?'text-luteal':invite?'text-rose-2':'text-ink-3'}`}>{state}</p><h2 className="break-words font-display text-2xl">{t(m.title==='Partner mission'?'Partner goal':m.title)}</h2><p className="mt-1 text-xs text-ink-3">{mine?t('For {name}',{name:partnerName}):t('From {name}',{name:partnerName})}</p></div><span className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl ${m.baseComplete?'bg-luteal/10 text-luteal':'bg-rose/10 text-rose-2'}`}>{m.baseComplete?<Check size={21}/>:<metric.Icon size={21}/>}</span></div>
      {m.description&&<p className="mt-3 whitespace-pre-wrap break-words text-sm leading-relaxed text-ink-2">{m.description}</p>}
      {m.goals&&<div className="mt-4 space-y-2">{m.goals.map((g,i)=><div key={i} className="rounded-xl border border-line p-3 text-xs">{i>0&&<b className="mr-2 text-rose-2">{t('Also complete')}</b>}{t(GOAL_ACTIVITY_LABELS[g.kind])} {(g.perDay!==undefined||g.dailyTargets)&&<span>· {uniformDaily(g)!==null?t('{minutes} min/day × {days} days',{minutes:uniformDaily(g)!,days:g.days??1}):t('{days} days planned · {total} min',{days:g.days??1,total:g.target})}</span>} · {t(METRICS.find(x=>x.key===g.metric)!.short)}<b className="float-right">{Math.floor((m.goalProgress?.[i]?.value??0)*10)/10} / {g.target}</b>{g.dailyTargets&&uniformDaily(g)===null&&<details className="clear-both pt-2 text-ink-3"><summary className="cursor-pointer py-1">{t('View daily plan')}</summary><div className="mt-2 grid grid-cols-2 gap-2">{Object.entries(g.dailyTargets).map(([day,minutes])=><span key={day}>{day} · {minutes} {t('min')}</span>)}</div></details>}</div>)}</div>}
      <div className="mt-4 rounded-2xl bg-bg/40 p-3"><div className="mb-2 flex items-baseline justify-between gap-2"><span className="text-xs text-ink-3">{m.goals&&m.goals.length>1?t('All goals'):t(metric.label)}</span><b className="tabular-nums text-rose-2">{Math.floor(m.value*10)/10}<span className="text-xs font-normal text-ink-3"> / {m.target}</span></b></div><div className="h-2 overflow-hidden rounded-full bg-line"><motion.div initial={false} animate={{width:`${ratio*100}%`}} transition={{duration:.4}} className={`h-full rounded-full ${m.baseComplete?'bg-luteal':'bg-rose'}`}/></div>{bonusTarget!==null&&<p className="mt-2 flex items-center gap-1.5 text-xs text-ink-3"><Sparkles size={12} className={m.bonusComplete?'text-luteal':''}/>{t('Bonus target')}: {bonusTarget} {t(metric.short)} {m.bonusComplete&&<Check size={12} className="text-luteal"/>}</p>}</div>
      <div className="mt-3 flex items-start gap-2 text-xs leading-relaxed text-ink-3"><Clock3 size={13} className="mt-0.5 shrink-0"/><span>{windowDate(m.startsAt)} → {windowDate(m.endsAt,true)}{live&&hours<=24&&<b className="ml-2 text-luteal">{t('{n}h left',{n:hours})}</b>}</span></div>
      {m.reward?<RewardLine reward={m.reward} label={m.baseComplete?t('Reward unlocked'):t('Reward')}/>:<EmptyOutcome label={t('Reward')} text={t('No reward')}/>}
      {m.bonusReward&&<RewardLine reward={m.bonusReward} label={m.bonusComplete?t('Bonus reward unlocked'):t('Bonus Reward')}/>}
      {m.failureClaim?<RewardLine reward={m.failureClaim} label={t('Punishment')}/>:<EmptyOutcome label={t('Punishment')} text={t('No punishment')}/>}
      {m.baseComplete&&(m.reward||m.bonusReward)&&<Link href="/storage" className="mt-3 inline-flex min-h-11 items-center gap-2 text-sm font-semibold text-luteal"><PackageOpen size={17}/>{t('Open Storage')}<ChevronRight size={14}/></Link>}
      {m.baseComplete&&!m.reward&&!m.bonusReward&&<p className="mt-3 text-sm text-luteal">{t('Target reached. A moment worth celebrating.')}</p>}
      {m.baseComplete&&m.sessionIds.length>0&&<details className="mt-3 rounded-2xl border border-line/60 p-3 text-xs text-ink-2"><summary className="min-h-6 cursor-pointer">{t('Saved record proof')} · {m.sessionIds.length}</summary><div className="mt-2 flex flex-wrap gap-2">{m.sessionIds.map((id,index)=><Link key={id} href={`/insights?session=${id}`} className="chip">{t('Record {n}',{n:index+1})}</Link>)}</div></details>}
      <FormError error={action.error}/>
      {invite&&!mine&&<div className="mt-4 grid grid-cols-2 gap-2"><button className="btn-ghost" disabled={action.pending} onClick={()=>action.run(()=>respondPartnerMission(m.id,'decline'))}>{t('Decline')}</button><button className="btn-primary" disabled={action.pending||!!m.editRequest} onClick={()=>action.run(()=>respondPartnerMission(m.id,'accept',m.termsRevision))}>{t('Join goal')}</button></div>}
      {m.editRequest?<Link href="/inbox" className="mt-3 inline-flex min-h-11 items-center text-sm text-rose-2">{t('Goal changes pending · View Inbox')}</Link>:mine&&(invite||live)&&<button type="button" className="btn-ghost mt-3 w-full" onClick={()=>setEdit(true)}>{t('Propose goal changes')}</button>}
      {live&&m.endRequested&&<Link href="/inbox" className="mt-3 inline-flex min-h-11 items-center text-sm text-rose-2">{t('End request pending · View Inbox')}</Link>}
      {(!m.endRequested&&live||invite&&mine)&&<button className="mt-3 min-h-11 w-full text-xs text-ink-3" disabled={action.pending} onClick={()=>setConfirmEnd(true)}>{invite?t('Withdraw invitation'):t('Request to end goal')}</button>}
    </div>
    <Sheet open={edit} onClose={()=>setEdit(false)} stableHeight title={t('Propose goal changes')}>
      {edit&&<MissionCreator initial={m} partnerName={partnerName} onDone={()=>setEdit(false)}/>}
    </Sheet>
    <Sheet open={confirmEnd} onClose={()=>setConfirmEnd(false)} title={invite?t('Withdraw invitation'):t('Request to end goal')}><p className="mb-4 text-sm text-ink-2">{invite?t('Withdraw this invitation before your partner joins.'):t('Your partner will get a request in Inbox. The goal continues until they agree. Earned items stay in Storage.')}</p><div className="grid grid-cols-2 gap-2"><button className="btn-ghost" onClick={()=>setConfirmEnd(false)}>{t('Keep goal')}</button><button className="btn-primary" disabled={action.pending} onClick={async()=>{if(await action.run(()=>invite?respondPartnerMission(m.id,'cancel'):requestPartnerGoalEnd(m.id))){setConfirmEnd(false);}}}>{invite?t('Withdraw invitation'):t('Send request')}</button></div><FormError error={action.error}/></Sheet>
  </article>;
}
/** Daily minutes when every planned date has the same amount, else null. */
function uniformDaily(goal:MissionGoal){
  if(!goal.dailyTargets)return goal.perDay??null;
  const amounts=new Set(Object.values(goal.dailyTargets));
  return amounts.size===1?[...amounts][0]:null;
}
function EmptyOutcome({label,text}:{label:string;text:string}){return <div className="mt-3 flex items-center gap-3 rounded-2xl border border-dashed border-line/70 p-3"><span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-surface-2 text-ink-3"><Gift size={16}/></span><div><p className="text-[10px] text-ink-3">{label}</p><p className="text-sm text-ink-2">{text}</p></div></div>;}
function RewardLine({reward,label}:{reward:{title:string;details:string;icon:string;quantity?:number;expiresOn?:string};label:string}){const {t,lang}=useT();return <div className="mt-3 flex items-start gap-3 rounded-2xl border border-line/70 bg-bg/20 p-3"><RewardToken small icon={reward.icon}/><div className="min-w-0"><p className="text-[10px] text-ink-3">{label}</p><p className="break-words text-sm font-semibold">{rewardLabel(reward.title,t)}{(reward.quantity??1)>1&& ` ×${reward.quantity}`}</p>{reward.details&&<p className="mt-1 whitespace-pre-wrap break-words text-xs leading-relaxed text-ink-2">{reward.details}</p>}{reward.expiresOn&&<p className="mt-2 text-xs text-ink-3">{t('Expires on {date}',{date:storageExpirationLabel(endOfStorageDate(reward.expiresOn),lang)})}</p>}</div></div>;}

function savedReward(reward:GoalTerms['reward']):Reward {
  if(!reward)return {...blankReward(),catalogKey:'nothing'};
  const money=/^Money contribution · (USD|CNY|EUR|GBP) (\d+(?:\.\d+)?)$/.exec(reward.title);
  if(money)return {...reward,catalogKey:'contribution',currency:money[1],amount:Number(money[2])};
  const preset=REWARD_CATALOG.find(([key,title,icon])=>key!=='nothing'&&key!=='custom'&&title===reward.title&&icon===reward.icon);
  return {...reward,catalogKey:preset?.[0]??'custom'};
}

export function GoalEditCard({mission,meId}:{mission:PartnerMission;meId:string}) {
  const {t}=useT(),action=useRun();
  const request=mission.editRequest;
  if(!request)return null;
  const outgoing=mission.issuerId===meId;
  const respond=(decision:'approve'|'decline'|'withdraw')=>action.run(()=>resolvePartnerGoalEdit(mission.id,request.id,decision));
  return <article className="card space-y-4">
    <h3 className="font-display text-xl">{t(outgoing?'Waiting for your partner':'Review proposed goal changes')}</h3>
    <p className="text-sm text-ink-2">{t('The current goal stays in effect until the changes are approved. Items already earned stay in Storage.')}</p>
    <details className="rounded-2xl border border-line p-3"><summary className="text-sm">{t('Current goal terms')}</summary><TermsSummary terms={mission}/></details>
    <div className="rounded-2xl border border-rose/30 p-3"><h4 className="text-sm font-semibold">{t('Proposed goal terms')}</h4><TermsSummary terms={request.terms}/></div>
    <FormError error={action.error}/>
    {outgoing?<button type="button" className="btn-ghost w-full" disabled={action.pending} onClick={()=>respond('withdraw')}>{t('Withdraw changes')}</button>:
      <div className="grid grid-cols-2 gap-2"><button type="button" className="btn-ghost" disabled={action.pending} onClick={()=>respond('decline')}>{t('Decline')}</button><button type="button" className="btn-primary" disabled={action.pending} onClick={()=>respond('approve')}>{t('Approve changes')}</button></div>}
  </article>;
}

function TermsSummary({terms}:{terms:GoalTerms}) {
  const {t,lang}=useT();
  const goals=terms.goals??[{kind:'intercourse' as const,metric:terms.metric,target:terms.target}];
  const calendar=goals[0].dateOnly;
  const date=(instant:string,end=false)=>new Date(Date.parse(instant)-(calendar&&end?1:0)).toLocaleString(lang==='zh'?'zh-CN':'en',{
    year:'numeric',month:'short',day:'numeric',...(calendar?{timeZone:goals[0].timeZone??'UTC'}:{hour:'numeric',minute:'2-digit'}),
  });
  return <div className="mt-3 space-y-2">
    <p className="text-xs text-ink-3">{date(terms.startsAt)} → {date(terms.endsAt,true)}</p>
    {goals.map((goal,index)=><div key={index} className="rounded-xl bg-bg/40 p-2 text-sm">
      {t(GOAL_ACTIVITY_LABELS[goal.kind])} · {goal.target} {t(METRICS.find(metric=>metric.key===goal.metric)!.short)}
      {goal.dailyTargets&&<details className="mt-1 text-xs text-ink-3"><summary>{t('View daily plan')}</summary><ul className="mt-2 grid grid-cols-2 gap-1">{Object.entries(goal.dailyTargets).sort().map(([day,minutes])=><li key={day}>{day} · {minutes} {t('min')}</li>)}</ul></details>}
    </div>)}
    {terms.reward?<RewardLine reward={terms.reward} label={t('Reward')}/>:<EmptyOutcome label={t('Reward')} text={t('No reward')}/>}
    {terms.bonusReward&&<RewardLine reward={terms.bonusReward} label={`${t('Bonus Reward')} · ×${terms.bonusMultiplier}`}/>}
    {terms.failureClaim?<RewardLine reward={terms.failureClaim} label={t('Punishment')}/>:<EmptyOutcome label={t('Punishment')} text={t('No punishment')}/>}
  </div>;
}

function MissionCreator({partnerName,onDone,initial}:{partnerName:string;onDone:()=>void;initial?:PartnerMission}){
  const {t}=useT(),action=useRun();
  // Minute goals start as "same each day"; the calendar's Minutes plan switches modes.
  const [goals,setGoals]=useState<MissionGoal[]>(()=>initial?.goals?.map(g=>({...g,dailyTargets:g.perDay!==undefined&&g.dailyTargets&&Object.values(g.dailyTargets).every(n=>n===g.perDay)?undefined:g.dailyTargets}))??(initial?[{kind:'intercourse',metric:initial.metric,target:initial.target}]:[{kind:'intercourse',metric:'active_minutes',target:30,perDay:30}]));
  const metric=goals[0].metric,target=String(goals[0].target);
  const minutes=(metric:Metric)=>metric==='active_minutes'||metric==='total_minutes';
  const changeGoal=(index:number,patch:Partial<MissionGoal>)=>setGoals(previous=>previous.map((g,i)=>{
    if(i!==index)return g;
    const next={...g,...patch};
    if(patch.metric&&patch.metric!==g.metric){
      const keepPlan=minutes(patch.metric)&&minutes(g.metric);
      Object.assign(next,keepPlan?{}:{target:patch.metric==='sessions'?1:patch.metric==='positions'?3:30,perDay:minutes(patch.metric)?30:undefined,dailyTargets:undefined});
    }
    if(patch.kind&&g.metric==='positions')next.target=3;
    return next;
  }));
  const deviceZone=Intl.DateTimeFormat().resolvedOptions().timeZone;
  const savedZone=initial?.goals?.[0]?.timeZone??deviceZone;
  const startDay=initial?dayInTz(initial.startsAt,savedZone):localDate(new Date()).slice(0,10);
  const endDay=initial?dayInTz(initial.endsAt,savedZone):localDate(new Date(Date.now()+7*86400000)).slice(0,10);
  const [starts,setStarts]=useState(startDay+'T00:00'),[ends,setEnds]=useState(endDay+'T00:00');
  const dates=localGoalDates(starts,ends);
  const minutePlans=goals.map((g,i)=>({g,i})).filter(({g})=>minutes(g.metric));
  const [bonusOn,setBonusOn]=useState(!!initial?.bonusReward),[multiplier,setMultiplier]=useState(String(initial?.bonusMultiplier??2));
  const [prize,setPrize]=useState<Reward>(()=>initial?savedReward(initial.reward):blankReward()),[bonus,setBonus]=useState<Reward>(()=>initial?.bonusReward?savedReward(initial.bonusReward):blankReward()),[claim,setClaim]=useState<Reward>(()=>initial?savedReward(initial.failureClaim):blankReward());
  return <form className="space-y-5" onSubmit={async e=>{
    e.preventDefault();
    const sameStart=!!initial&&starts===startDay+'T00:00',sameEnd=!!initial&&ends===endDay+'T00:00';
    const start=new Date(sameStart?initial!.startsAt:starts),end=new Date(sameEnd?initial!.endsAt:ends);
    if(!Number.isFinite(start.getTime())||!Number.isFinite(end.getTime())||end<=start){action.setError(t('Choose an end time after the start.'));return;}
    if(end.getTime()<=Date.now()){action.setError(t('Choose an end date of today or later.'));return;}
    const input={dateOnly:sameStart&&sameEnd?!!initial?.goals?.[0]?.dateOnly:true,timeZone:sameStart&&sameEnd?savedZone:deviceZone,
      goals,metric,target:Number(target),startsAt:start.toISOString(),endsAt:end.toISOString(),outcomesRequired:true,reward:prize,
      bonusMultiplier:bonusOn&&bonus.catalogKey!=='nothing'?Number(multiplier):undefined,bonusReward:bonusOn?bonus:undefined,failureClaim:claim};
    if(await action.run(()=>initial?proposePartnerGoalEdit(initial.id,initial.termsRevision,input):createPartnerMission(input)))onDone();
  }}>
    <div className="rounded-2xl border border-rose/20 bg-rose/5 p-4 text-sm leading-relaxed text-ink-2">{initial?t('The current goal stays in effect until the changes are approved. Items already earned stay in Storage.'):t('A personal invitation for {name}. Once they join, records saved inside the goal dates count.',{name:partnerName})}</div>
    <GoalDateRangePicker originalStartDate={initial?startDay:undefined} startsAt={starts} endsAt={ends} onChange={(start,end)=>{setStarts(start);setEnds(end);}} plans={minutePlans.map(({g,i})=>({label:`${i+1}. ${t(GOAL_ACTIVITY_LABELS[g.kind])} · ${t(METRICS.find(m=>m.key===g.metric)!.short)}`,goal:g}))} onPlanChange={(planIndex,patch)=>{const original=minutePlans[planIndex];if(original)changeGoal(original.i,patch);}}/>
    <fieldset className="space-y-3"><legend className="label">{t('Meet all of these targets')}</legend>{goals.map((g,index)=><div key={index} className="rounded-2xl border border-line bg-bg/30 p-3">{index>0&&<p className="mb-2 text-xs font-bold text-rose-2">{t('Also complete')}</p>}<div className="grid grid-cols-2 gap-2"><label className="label">{t('Activity')}<select className="input mt-1" value={g.kind} onChange={e=>changeGoal(index,{kind:e.target.value as MissionGoal['kind']})}>{GOAL_ACTIVITIES.map(kind=><option key={kind} value={kind}>{t(GOAL_ACTIVITY_LABELS[kind])}</option>)}</select></label><label className="label">{t('Measure')}<select className="input mt-1" value={g.metric} onChange={e=>changeGoal(index,{metric:e.target.value as Metric})}>{METRICS.map(m=><option key={m.key} value={m.key}>{t(m.short)}</option>)}</select></label></div>{!minutes(g.metric)&&<label className="label mt-2">{t('Target')}<GoalNumberInput key={g.metric+g.kind} aria-label={t('Target')} className="input mt-1" required min="1" step="1" max={g.metric==='positions'?Math.floor(goalPositionLimit(g.kind)/(bonusOn&&bonus.catalogKey!=='nothing'?Number(multiplier)||2:1)):100000} value={g.target} onValueChange={value=>changeGoal(index,{target:value})}/></label>}{minutes(g.metric)&&<p className="mt-3 flex items-center justify-between gap-2 rounded-xl bg-bg/40 px-3 py-2 text-xs text-ink-3"><span>{t(minutesPlanMode(g)==='total'?'Whole period':minutesPlanMode(g)==='uniform'?'Same each day':'Each day')} · {t('set in Minutes plan above')}</span><b className="shrink-0 tabular-nums text-rose-2">{plannedTotal(g,dates)} {t('min')}</b></p>}{index>0&&<button type="button" className="mt-2 text-xs text-ink-3" onClick={()=>setGoals(previous=>previous.filter((_,i)=>i!==index))}>{t('Remove condition')}</button>}</div>)}{goals.length<8&&<button type="button" className="btn-ghost w-full" onClick={()=>setGoals(previous=>[...previous,{kind:'intercourse',metric:'sessions',target:1}])}>+ {t('Add another condition')}</button>}</fieldset>

    <p className="text-xs leading-relaxed text-ink-3">{t('Choose Either activity to count oral and intercourse toward the same target. Records inside the goal dates count once your partner joins; save them before the deadline. Active minutes exclude breaks.')}</p>
    <p className="text-xs leading-relaxed text-ink-3">{t('Progress adds up across eligible records. Total minutes include breaks; active minutes exclude them.')} {t('Save records before the deadline. The outcome is locked when the window ends.')}</p>
    <OutcomeEditor label={t('Reward')} subtitle={t('Earned when the target is met. You can also choose Nothing.')} enabled={true} value={prize} onChange={setPrize}/>
    <OutcomeEditor label={t('Bonus Reward')} subtitle={t('Earned when the bonus target is met.')} enabled={bonusOn} setEnabled={setBonusOn} value={bonus} onChange={setBonus}>{bonusOn&&bonus.catalogKey!=='nothing'&&<div className="mb-3"><label className="label" htmlFor="partner-mission-multiplier">{t('Target multiplier')}</label><div className="flex items-center gap-3"><input id="partner-mission-multiplier" type="number" min="2" max="10" step="1" required className="input w-24" value={multiplier} onChange={e=>setMultiplier(e.target.value)}/><span className="text-sm text-ink-2">{t('Applies to every goal')}</span></div></div>}</OutcomeEditor>
    <OutcomeEditor label={t('Punishment')} subtitle={t('If the joined goal expires below target, this item goes to your Storage.')} enabled={true} value={claim} onChange={setClaim}>
      {claim.catalogKey&&claim.catalogKey!=='nothing'&&<label className="label mb-3">{t('Punishment expiration date')}
        <input type="date" className="input mt-2" min={ends.slice(0,10)} value={claim.expiresOn??''} onChange={e=>setClaim({...claim,expiresOn:e.target.value||undefined})}/>
        <span className="mt-2 block normal-case tracking-normal text-ink-3">{t('Optional. Leave blank for six months after it enters Storage.')}</span>
      </label>}
    </OutcomeEditor>
    <p className="text-xs leading-relaxed text-ink-3">{t('{name} sees the reward, bonus reward, and punishment in the invitation. All items need the other partner’s approval to use. No automatic payments, deletions or protection changes.',{name:partnerName})}</p>
    <FormError error={action.error}/><button className="btn-primary w-full" disabled={action.pending}><Gift size={17}/>{action.pending?t('Sending…'):t(initial?'Send changes for approval':'Seal & send invitation')}</button>
  </form>;
}
function OutcomeEditor({label,subtitle,enabled,setEnabled,value,onChange,children}:{label:string;subtitle:string;enabled:boolean;setEnabled?:(v:boolean)=>void;value:Reward;onChange:(v:Reward)=>void;children?:React.ReactNode}){
  const {t}=useT();return <fieldset className={`rounded-3xl border p-4 ${enabled?'border-rose/25 bg-rose/5':'border-line bg-bg/20'}`}><label className="flex cursor-pointer items-start gap-3">{setEnabled&&<input type="checkbox" checked={enabled} onChange={e=>setEnabled?.(e.target.checked)} className="mt-1 h-4 w-4 shrink-0"/>}<span><b className="block text-sm">{label}</b><span className="mt-1 block text-xs leading-relaxed text-ink-3">{subtitle}</span></span></label>{enabled&&<div className="mt-4">{children}<label className="label">{t('Choose an item')}<select className="input mt-2 font-normal normal-case tracking-normal" required value={value.catalogKey??''} onChange={e=>{const item=REWARD_CATALOG.find(c=>c[0]===e.target.value)!;onChange({...value,catalogKey:item[0],title:item[0]==='custom'?'':item[1],icon:item[2],amount:item[0]==='contribution'?(value.amount??10):undefined,currency:item[0]==='contribution'?(value.currency??'USD'):undefined});}}><option value="" disabled>{t('Choose an item')}</option>{REWARD_CATALOG.map(item=><option key={item[0]} value={item[0]}>{t(item[1])}</option>)}</select></label>{value.catalogKey==='contribution'&&<div className="mt-3 grid grid-cols-2 gap-2"><label className="label">{t('Amount')}<GoalNumberInput required min="0.01" max="1000000" step="0.01" className="input mt-2" value={value.amount??10} onValueChange={amount=>onChange({...value,amount})}/></label><label className="label">{t('Currency')}<select className="input mt-2" value={value.currency??'USD'} onChange={e=>onChange({...value,currency:e.target.value})}>{['USD','CNY','EUR','GBP'].map(c=><option key={c}>{c}</option>)}</select></label></div>}{value.catalogKey==='custom'&&<label className="label mt-3">{t('Item name')}<input required className="input mt-2 font-normal normal-case tracking-normal" maxLength={100} value={value.title} onChange={e=>onChange({...value,title:e.target.value})}/></label>}{value.catalogKey&&value.catalogKey!=='nothing'&&<label className="label mt-3">{t('Quantity')}<GoalNumberInput required min="1" max="999" step="1" className="input mt-2" value={value.quantity??1} onValueChange={quantity=>onChange({...value,quantity})}/></label>}{value.catalogKey!=='nothing'&&<label className="label mt-3">{t('Restrictions & conditions')}<textarea className="input mt-2 min-h-24 resize-y font-normal normal-case tracking-normal" maxLength={600} value={value.details} onChange={e=>onChange({...value,details:e.target.value})} placeholder={t('What is included? Any conditions before it can be used?')}/></label>}</div>}</fieldset>;
}
