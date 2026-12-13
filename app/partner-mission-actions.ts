'use server';
import {z} from 'zod';
import {revalidatePath} from 'next/cache';
import {requireCouple} from '@/lib/data';
import {db} from '@/lib/db';
import {endOfStorageDate} from '@/lib/storage-expiration';
import {dayInTz,safeTz} from '@/lib/tz';
import {earliestGoalDate,scheduledGoal} from '@/lib/goal-schedule';
import {createItemAsk,resolveItemAsk,removeItemAsk} from '@/lib/partner-item-asks';
import {REWARD_CATALOG,catalogReward} from '@/lib/reward-catalog';
import {proposeGoalEdit,resolveGoalEdit} from '@/lib/partner-goal-edit';
import type {GoalTerms} from '@/lib/partner-goal-terms';
import {requestGoalEnd,resolveGoalEnd} from '@/lib/partner-goal-end';
import {GOAL_ACTIVITIES, goalPositionLimit} from '@/lib/partner-mission-rules';
import type {ActionResult} from '@/lib/types';
import {insertPartnerMission,decidePartnerMission,changeStorageItem,forfeitStorageItem,dismissDeclinedMission,type PartnerMissionActor} from '@/lib/partner-mission-store';
const reward=z.object({quantity:z.number().int().min(1).max(999).default(1),amount:z.number().finite().min(0.01).multipleOf(0.01).max(1000000).optional(),currency:z.enum(['USD','CNY','EUR','GBP']).optional(),catalogKey:z.string().max(40).optional(),title:z.string().trim().max(100).default(''),details:z.string().trim().max(600).default(''),icon:z.string().optional()});
const goal=z.object({dailyTargets:z.record(z.string().regex(/^\d{4}-\d{2}-\d{2}$/),z.number().finite().min(0).max(1440)).optional(),perDay:z.number().finite().positive().max(1440).optional(),kind:z.enum(GOAL_ACTIVITIES),metric:z.enum(['active_minutes','total_minutes','sessions','positions']),target:z.number().finite().positive().max(1000000)});
const schema=z.object({outcomesRequired:z.boolean().default(false),dateOnly:z.boolean().default(false),timeZone:z.string().max(80).default('UTC'),goals:z.array(goal).min(1).max(8).optional(),metric:z.enum(['active_minutes','total_minutes','sessions','positions']),target:z.number().finite().positive().max(1000000),startsAt:z.string().datetime(),endsAt:z.string().datetime(),reward:reward.nullable().default(null),bonusMultiplier:z.number().finite().min(2).max(10).nullable().default(null),bonusReward:reward.nullable().default(null),failureClaim:reward.extend({expiresOn:z.iso.date().optional()}).nullable().default(null)}).superRefine((v,ctx)=>{
 if(v.outcomesRequired&&(!v.reward?.catalogKey||!v.failureClaim?.catalogKey))ctx.addIssue({code:'custom',message:'Choose prize and return claim, or Nothing.'});
 const start=Date.parse(v.startsAt),end=Date.parse(v.endsAt),now=Date.now();
 if(end<=now||end<=start||end-start>366*86400000)ctx.addIssue({code:'custom',message:'Invalid goal window.'});
 if((v.metric==='sessions'||v.metric==='positions')&&!Number.isInteger(v.target))ctx.addIssue({code:'custom',message:'Use a whole-number target.'});
 if(v.metric==='positions'&&v.target*(v.bonusMultiplier??1)>goalPositionLimit(v.goals?.[0].kind??'intercourse'))ctx.addIssue({code:'custom',message:'The position target exceeds the recorded position types.'});
 for(const g of v.goals??[]){if((g.perDay!==undefined||g.dailyTargets!==undefined)&&!['active_minutes','total_minutes'].includes(g.metric))ctx.addIssue({code:'custom',message:'Daily targets require minutes.'});if((g.metric==='sessions'||g.metric==='positions')&&!Number.isInteger(g.target))ctx.addIssue({code:'custom',message:'Whole-number target required.'});if(g.metric==='positions'&&g.target*(v.bonusMultiplier??1)>goalPositionLimit(g.kind))ctx.addIssue({code:'custom',message:'Position target too high.'});}
 for(const r of [v.reward,v.bonusReward,v.failureClaim])if(r&&((r.catalogKey==='contribution'&&!r.amount)||!catalogReward(r).title.trim()))ctx.addIssue({code:'custom',message:'Choose a prize or enter your own.'});
 if(!!(v.bonusReward&&v.bonusReward.catalogKey!=='nothing')!==!!v.bonusMultiplier)ctx.addIssue({code:'custom',message:'Choose both a bonus target and bonus prize.'});
});
const fail=(error:string):ActionResult=>({ok:false,error});
function finish(ok:boolean):ActionResult{if(!ok)return fail(/*i18n*/'This goal or item changed. Refresh and try again.');revalidatePath('/','layout');return {ok:true};}
async function actor():Promise<PartnerMissionActor>{const ctx=await requireCouple();return {coupleId:ctx.couple.id,userId:ctx.me.userId,partnerId:ctx.partner.userId};}
function parseGoalTerms(input:unknown, editing=false):{terms:GoalTerms;timeZone:string}|{error:string} {
 const parsed=schema.safeParse(input);
 if(!parsed.success)return {error:/*i18n*/'Check the goal conditions, dates and reward details.'};
 const d=parsed.data;
 const expiresOn=d.failureClaim?.catalogKey==='nothing'?undefined:d.failureClaim?.expiresOn;
 if(expiresOn&&Date.parse(endOfStorageDate(expiresOn))<=Date.parse(d.endsAt))return {error:/*i18n*/'Choose a punishment expiration date after the goal ends.'};
 const timeZone=safeTz(d.timeZone);
 if(!editing&&dayInTz(d.startsAt,timeZone)<earliestGoalDate(new Date(),timeZone))return {error:/*i18n*/'Choose a start date within the past two weeks.'};
 const goals=d.goals?.map(g=>({...scheduledGoal(g,d.startsAt,d.endsAt,timeZone),dateOnly:d.dateOnly,timeZone}));
 if(goals?.some(g=>!Number.isFinite(g.target)||g.target<=0))return {error:'Check the goal conditions, dates and reward details.'};
 const outcome=(r:z.infer<typeof reward>|null)=>r&&r.catalogKey!=='nothing'?{...catalogReward(r),quantity:r.quantity}:null;
 const failureClaim=outcome(d.failureClaim);
 return {timeZone,terms:{goals,metric:goals?.[0].metric??d.metric,target:goals?.[0].target??d.target,
   startsAt:d.startsAt,endsAt:d.endsAt,reward:outcome(d.reward),bonusMultiplier:d.bonusMultiplier,
   bonusReward:outcome(d.bonusReward),failureClaim:failureClaim?{...failureClaim,expiresOn}:null}};
}
export async function createPartnerMission(input:unknown):Promise<ActionResult>{
 const a=await actor(),parsed=parseGoalTerms(input);
 if('error' in parsed)return fail(parsed.error);
 return finish(await insertPartnerMission(db(),a,{...parsed.terms,title:'Partner goal',description:''}));
}
export async function proposePartnerGoalEdit(id:string, termsRevision:number, input:unknown):Promise<ActionResult>{
 const a=await actor();
 if(!z.string().uuid().safeParse(id).success||!Number.isSafeInteger(termsRevision)||termsRevision<0)return fail('Invalid goal.');
 const parsed=parseGoalTerms(input,true);
 if('error' in parsed)return fail(parsed.error);
 return finish(await proposeGoalEdit(db(),a,id,termsRevision,parsed.terms,new Date(),parsed.timeZone));
}
export async function resolvePartnerGoalEdit(goalId:string,requestId:string,decision:'approve'|'decline'|'withdraw'):Promise<ActionResult>{
 const a=await actor();
 if(!z.string().uuid().safeParse(goalId).success||!z.string().uuid().safeParse(requestId).success||!['approve','decline','withdraw'].includes(decision))return fail('Invalid goal.');
 return finish(await resolveGoalEdit(db(),a,goalId,requestId,decision));
}
export async function respondPartnerMission(id:string,decision:'accept'|'decline'|'cancel',termsRevision=0):Promise<ActionResult>{
 const a=await actor();if(!z.string().uuid().safeParse(id).success||!['accept','decline','cancel'].includes(decision)||!Number.isSafeInteger(termsRevision)||termsRevision<0)return fail(/*i18n*/'Invalid goal.');
 return finish(await decidePartnerMission(db(),a,id,decision,new Date(),termsRevision));
}
export async function requestStorageItem(id:string):Promise<ActionResult>{const a=await actor();if(!z.string().uuid().safeParse(id).success)return fail(/*i18n*/'Invalid item.');return finish(await changeStorageItem(db(),a,id,'request'));}
export async function withdrawStorageItem(id:string):Promise<ActionResult>{const a=await actor();if(!z.string().uuid().safeParse(id).success)return fail(/*i18n*/'Invalid item.');return finish(await changeStorageItem(db(),a,id,'withdraw'));}
export async function respondStorageItem(id:string,approve:boolean,requestedAt?:string,declineReason=''):Promise<ActionResult>{
 const a=await actor();
 const reason=z.string().trim().max(600).safeParse(declineReason);
 if(!reason.success||!z.string().uuid().safeParse(id).success||typeof approve!=='boolean'||
    (requestedAt!==undefined&&!z.string().datetime().safeParse(requestedAt).success))return fail(/*i18n*/'Invalid item.');
 return finish(await changeStorageItem(db(),a,id,approve?'approve':'decline',new Date(),requestedAt,reason.data));
}

export async function requestPartnerGoalEnd(id:string):Promise<ActionResult> {
  const a=await actor();
  if (!z.string().uuid().safeParse(id).success) return fail('Invalid goal.');
  return finish(await requestGoalEnd(db(),a,id));
}

export async function resolvePartnerGoalEnd(id:string, decision:'approve'|'decline'|'withdraw'):Promise<ActionResult> {
  const a=await actor();
  if (!z.string().uuid().safeParse(id).success||!['approve','decline','withdraw'].includes(decision)) return fail('Invalid goal.');
  return finish(await resolveGoalEnd(db(),a,id,decision));
}


export async function askPartnerForItem(input:unknown):Promise<ActionResult> {
  const a=await actor();
  const parsed=reward.extend({reason:z.string().trim().min(1).max(600)}).safeParse(input);
  if (!parsed.success) return fail(/*i18n*/'Choose an item and enter a reason.');
  const value=parsed.data;
  const valid=REWARD_CATALOG.some(([key])=>key===value.catalogKey && key!=='nothing');
  const item=catalogReward(value);
  if (!valid||!item.title||(value.catalogKey==='contribution'&&!value.amount)) return fail('Choose an item and enter a reason.');
  return finish(await createItemAsk(db(),a,{...item,details:''},value.reason));
}

export async function answerPartnerItemAsk(id:string, decision:'approved'|'declined', responseText:string):Promise<ActionResult> {
  const a=await actor();
  const detail=z.string().trim().max(600).safeParse(responseText);
  if (!z.string().uuid().safeParse(id).success||!detail.success||!['approved','declined'].includes(decision)) return fail('Invalid item.');
  return finish(await resolveItemAsk(db(),a,id,decision,detail.data));
}

export async function dismissPartnerItemAsk(id:string):Promise<ActionResult> {
  const a=await actor();
  if (!z.string().uuid().safeParse(id).success) return fail('Invalid item.');
  return finish(await removeItemAsk(db(),a,id));
}

export async function giveUpStorageItem(id:string):Promise<ActionResult> {
  const a=await actor();
  if (!z.string().uuid().safeParse(id).success) return fail('Invalid item.');
  return finish(await forfeitStorageItem(db(),a,id));
}


export async function dismissStorageDecline(id:string):Promise<ActionResult>{
  const a=await actor();
  if (!z.string().uuid().safeParse(id).success) return fail('Invalid item.');
  const rows=await db()`delete from partner_storage_declines where id=${id}
    and couple_id=${a.coupleId} and recipient_id=${a.userId} returning id`;
  return finish(rows.length>0);
}

export async function dismissDeclinedPartnerGoal(id:string):Promise<ActionResult>{
  const a=await actor();
  if (!z.string().uuid().safeParse(id).success) return fail('Invalid goal.');
  return finish(await dismissDeclinedMission(db(),a,id));
}
