import {proposeGoalEdit,resolveGoalEdit} from './partner-goal-edit.ts';
import {createItemAsk,listItemAsks,resolveItemAsk} from "./partner-item-asks.ts";
import {listGoalEndRequests, requestGoalEnd, resolveGoalEnd} from './partner-goal-end.ts';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {before,after,beforeEach,test} from 'node:test';
import {PGlite} from '@electric-sql/pglite';
import type {NeonQueryFunction} from '@neondatabase/serverless';
import {getPartnerMissionBoard,insertPartnerMission,decidePartnerMission,changeStorageItem,forfeitStorageItem,dismissDeclinedMission,type MissionInput} from './partner-mission-store.ts';
const pg=new PGlite();
type Statement={text:string;values:unknown[]};
const tag=(parts:TemplateStringsArray,...values:unknown[]):Statement=>({text:parts.reduce((s,p,i)=>s+(i?`$${i}`:'')+p,''),values});
const client=Object.assign(async(parts:TemplateStringsArray,...values:unknown[])=>{const q=tag(parts,...values);return(await pg.query(q.text,q.values)).rows;},{transaction:async(queries:(tx:typeof tag)=>Statement[])=>pg.transaction(async tx=>{const results=[];for(const q of queries(tag))results.push((await tx.query(q.text,q.values)).rows);return results;})}) as unknown as NeonQueryFunction<false,false>;
const coupleId='10000000-0000-4000-8000-000000000001';
const me={coupleId,userId:'me',partnerId:'partner'},partner={coupleId,userId:'partner',partnerId:'me'},outsider={coupleId,userId:'outsider',partnerId:'me'};
const schema=await readFile(new URL('../db/schema.sql',import.meta.url),'utf8');
const at=(time:string)=>new Date(`2026-01-${time.length>5?time:('01T'+time+':00Z')}`);
const begin=new Date('2026-01-01T00:00:00Z'),end=new Date('2026-01-02T00:00:00Z');
const gift={title:'Secret cinema night',details:'Only the two of us',icon:'ticket' as const},bonus={title:'Secret double prize',details:'Custom bonus terms',icon:'crown' as const},claim={title:'Secret claim',details:'A custom favour',icon:'gift' as const};
const input:MissionInput={title:'Our challenge',description:'A shared goal',metric:'active_minutes',target:10,startsAt:begin.toISOString(),endsAt:end.toISOString(),reward:gift,bonusMultiplier:2,bonusReward:bonus,failureClaim:claim};
before(async()=>{await pg.exec(schema);await pg.exec(schema);});after(()=>pg.close());
beforeEach(async()=>{await pg.exec("truncate profiles,couples,sessions cascade; insert into profiles(user_id,name,invite_code) values('me','Me','ME'),('partner','Partner','PARTNER'),('outsider','Outsider','OUTSIDE')");await pg.query("insert into couples(id,male_id,female_id) values($1,'me','partner')",[coupleId]);await pg.query("update profiles set couple_id=$1 where user_id in ('me','partner')",[coupleId]);});
async function invited(){assert(await insertPartnerMission(client,me,input,begin));return (await getPartnerMissionBoard(client,me,begin)).missions.find(m=>m.status==='invited')!.id;}
async function active(){const id=await invited();assert(await decidePartnerMission(client,partner,id,'accept',at('00:05')));return id;}
async function session(minute=10,kind='intercourse',duration=600){const started=new Date(begin.getTime()+minute*60000),ended=new Date(started.getTime()+duration*1000);return (await pg.query<{id:string}>("insert into sessions(couple_id,created_by,kind,status,started_at,ended_at,duration_sec,paused_sec,tags,created_at,mission_saved_at) values($1,'me',$2,'done',$3,$4,$5,0,array['Missionary'],$3,$4) returning id",[coupleId,kind,started.toISOString(),ended.toISOString(),duration])).rows[0].id;}

test('invites show reward, bonus, and punishment to both partners, require partner acceptance, then count the whole window',async()=>{
 const id=await invited();await session(0);await session(10,'oral');
 const incoming=await getPartnerMissionBoard(client,partner,at('00:25'));
 assert.equal(incoming.missions[0].value,0);assert.equal(incoming.missions[0].reward?.title,gift.title);assert.equal(incoming.missions[0].bonusReward?.title,bonus.title);assert.deepEqual(incoming.missions[0].failureClaim,claim);
 assert.deepEqual((await getPartnerMissionBoard(client,outsider,at('00:25'))).missions,[]);
 assert.deepEqual((await getPartnerMissionBoard(client,me,at('00:25'))).missions[0].failureClaim,claim);
 assert.equal(await decidePartnerMission(client,me,id,'accept',at('00:05')),false);assert.equal(await decidePartnerMission(client,outsider,id,'accept',at('00:05')),false);
 assert(await decidePartnerMission(client,partner,id,'accept',at('00:05')));assert.equal(await decidePartnerMission(client,partner,id,'accept',at('00:05')),false);
 // The record saved inside the window before joining now counts; oral does not count toward an intercourse goal.
 let earned=await getPartnerMissionBoard(client,partner,at('00:25'));
 assert.deepEqual(earned.missions[0].failureClaim,claim);
 assert.equal(earned.missions[0].value,10);assert.equal(earned.missions[0].baseComplete,true);assert.equal(earned.missions[0].bonusComplete,false);assert.equal(earned.items.length,1);
 await session(20);earned=await getPartnerMissionBoard(client,partner,at('00:35'));
 assert.equal(earned.missions[0].value,20);assert(earned.missions[0].bonusComplete);assert.equal(earned.items.length,2);
});

test('goals both partners set for each other each progress from the same session',async()=>{
 const forPartner={...input,title:'For partner',bonusMultiplier:null,bonusReward:null,target:30};
 const forMe={...input,title:'For me',bonusMultiplier:null,bonusReward:null,target:30};
 assert(await insertPartnerMission(client,me,forPartner,begin));
 assert(await insertPartnerMission(client,partner,forMe,begin));
 const invites=(await getPartnerMissionBoard(client,me,begin)).missions;
 assert(await decidePartnerMission(client,partner,invites.find(m=>m.title==='For partner')!.id,'accept',at('00:05')));
 assert(await decidePartnerMission(client,me,invites.find(m=>m.title==='For me')!.id,'accept',at('00:05')));
 const shared=await session(10,'intercourse',1200);
 let board=await getPartnerMissionBoard(client,me,at('00:40'));
 assert.equal(board.missions.find(m=>m.title==='For partner')?.value,20);
 assert.equal(board.missions.find(m=>m.title==='For me')?.value,20);
 await session(40,'intercourse',600);
 board=await getPartnerMissionBoard(client,partner,at('01:00'));
 for(const title of ['For partner','For me']){
  const goal=board.missions.find(m=>m.title===title)!;
  assert.equal(goal.value,30);assert(goal.baseComplete);assert.equal(goal.sessionIds[0],shared);
 }
 assert.equal((await pg.query<{owner_id:string}>("select owner_id from partner_storage_items where kind='prize' order by owner_id")).rows.map(r=>r.owner_id).join(),'me,partner');
});

test('base and bonus pay once; redeemed rewards disappear and cannot be reused',async()=>{
 await active();await session();await session(30);
 let board=await getPartnerMissionBoard(client,partner,at('00:45'));assert.equal(board.items.length,2);assert(board.missions[0].bonusComplete);assert.equal(board.missions[0].bonusReward?.title,bonus.title);
 await Promise.all([getPartnerMissionBoard(client,partner,at('00:45')),getPartnerMissionBoard(client,me,at('00:45'))]);
 assert.equal((await pg.query('select * from partner_storage_items')).rows.length,2);
 const item=board.items.find(i=>i.kind==='prize')!;
 assert.equal(await changeStorageItem(client,me,item.id,'request',at('00:45')),false);
 assert(await changeStorageItem(client,partner,item.id,'request',at('00:45')));
 assert.equal(await changeStorageItem(client,partner,item.id,'approve',at('00:45')),false);
 assert.equal((await getPartnerMissionBoard(client,me,at('00:45'))).items[0].status,'requested');
 assert(await changeStorageItem(client,me,item.id,'decline',at('00:45'),undefined,'Could we save it for the weekend?'));
 assert.equal(await changeStorageItem(client,me,item.id,'decline',at('00:45')),false);
 const {rows:replies}=await pg.query('select recipient_id,title,reason from partner_storage_declines');
 assert.deepEqual(replies,[{recipient_id:partner.userId,title:gift.title,reason:'Could we save it for the weekend?'}]);
 assert.equal((await getPartnerMissionBoard(client,partner,at('00:45'))).items.find(i=>i.id===item.id)?.status,'ready');
 assert(await changeStorageItem(client,partner,item.id,'request',at('00:45')));assert(await changeStorageItem(client,partner,item.id,'withdraw',at('00:45')));
 assert(await changeStorageItem(client,partner,item.id,'request',at('00:45')));assert(await changeStorageItem(client,me,item.id,'approve',at('00:45')));
 assert.equal(await changeStorageItem(client,me,item.id,'approve',at('00:45')),false);assert.equal(await changeStorageItem(client,partner,item.id,'request',at('00:45')),false);
 board=await getPartnerMissionBoard(client,partner,at('00:45'));assert.equal(board.items.filter(i=>i.status!=='used').length,1);assert.equal(board.items.find(i=>i.status!=='used')!.kind,'bonus');
});

test('record corrections revoke unspent rewards and restore only the same item; settled proof is stable',async()=>{
 await active();const s=await session();let board=await getPartnerMissionBoard(client,partner,at('00:25'));const item=board.items[0].id;
 await changeStorageItem(client,partner,item,'request',at('00:25'));await pg.query('update sessions set duration_sec=60 where id=$1',[s]);
 assert.equal(await changeStorageItem(client,me,item,'approve',at('00:25')),false);assert.equal((await getPartnerMissionBoard(client,partner,at('00:25'))).items.length,0);
 await pg.query('update sessions set duration_sec=600 where id=$1',[s]);board=await getPartnerMissionBoard(client,partner,at('00:25'));assert.equal(board.items[0].id,item);assert.equal(board.items[0].status,'ready');
 board=await getPartnerMissionBoard(client,partner,end);assert.equal(board.missions[0].status,'settled');assert.deepEqual(board.missions[0].sessionIds,[s]);
 await pg.query('delete from sessions where id=$1',[s]);assert.equal((await getPartnerMissionBoard(client,partner,new Date(end.getTime()+60000))).missions[0].value,10);
});

test('failure after deadline creates a reverse claim for creator, with the Storage item visible to the partner upon redemption request',async()=>{
 await active();let board=await getPartnerMissionBoard(client,partner,end);assert.equal(board.items.length,0);assert.equal(board.missions[0].reward?.title,gift.title);assert.deepEqual(board.missions[0].failureClaim,claim);
 board=await getPartnerMissionBoard(client,me,end);assert.equal(board.items.length,1);const item=board.items[0];assert.equal(item.kind,'claim');assert.equal(item.ownerId,'me');assert.equal(item.issuerId,'partner');assert.equal(item.title,claim.title);
 await getPartnerMissionBoard(client,me,end);assert.equal((await pg.query('select * from partner_storage_items')).rows.length,1);
 assert(await changeStorageItem(client,me,item.id,'request',end));assert.equal((await getPartnerMissionBoard(client,partner,end)).items[0].title,claim.title);assert(await changeStorageItem(client,partner,item.id,'approve',end));assert.equal((await getPartnerMissionBoard(client,me,end)).items.filter(i=>i.status!=='used').length,0);
});

test('cancellation and declined/expired invites never punish; outsiders and unpaired couples cannot read or mutate',async()=>{
 const id=await active();await session();let board=await getPartnerMissionBoard(client,partner,at('00:25'));assert.equal(board.items.length,1);
 assert.equal(await decidePartnerMission(client,me,id,'cancel',at('00:25')),false);
 assert(await requestGoalEnd(client,me,id,at('00:25')));
 const [request]=await listGoalEndRequests(client,partner,at('00:25'));
 assert.equal(await resolveGoalEnd(client,me,request.id,'approve',at('00:25')),false);
 assert.equal(await requestGoalEnd(client,partner,id,at('00:25')),false);
 assert(await resolveGoalEnd(client,partner,request.id,'decline',at('00:25')));
 assert.equal((await getPartnerMissionBoard(client,partner,at('00:25'))).missions[0].status,'active');
 assert(await requestGoalEnd(client,me,id,at('00:25')));
 assert.equal(await resolveGoalEnd(client,partner,request.id,'approve',at('00:25')),false);
 const [replacement]=await listGoalEndRequests(client,partner,at('00:25'));
 assert(await resolveGoalEnd(client,partner,replacement.id,'approve',at('00:25')));board=await getPartnerMissionBoard(client,me,end);assert.equal(board.missions[0].status,'cancelled');assert.equal(board.items.length,0);assert.equal((await getPartnerMissionBoard(client,partner,end)).items.length,1);
 const pending=await invited();assert(await decidePartnerMission(client,partner,pending,'decline',at('00:25')));
 await invited();await getPartnerMissionBoard(client,me,end);assert.equal((await pg.query("select * from partner_storage_items where kind='claim'")).rows.length,0);
 assert.deepEqual(await getPartnerMissionBoard(client,outsider,end),{missions:[],items:[]});assert.equal(await insertPartnerMission(client,outsider,input,begin),false);
 await pg.query('update couples set unpaired_at=now() where id=$1',[coupleId]);assert.deepEqual(await getPartnerMissionBoard(client,me,end),{missions:[],items:[]});assert.equal(await changeStorageItem(client,partner,board.items[0]?.id??'20000000-0000-4000-8000-000000000001','request',end),false);
});

test('backfilled records saved after deadline cannot change first settlement; metadata stamps live completion only once',async()=>{
 await active();const id=await session();await pg.query('update sessions set mission_saved_at=$1 where id=$2',[new Date(end.getTime()+1000).toISOString(),id]);
 const board=await getPartnerMissionBoard(client,partner,end);assert.equal(board.missions[0].value,0);assert.equal(board.missions[0].status,'settled');assert.equal(board.items.length,0);
 const live=(await pg.query<{id:string;mission_saved_at:string|null}>("insert into sessions(couple_id,created_by,status,started_at,mission_saved_at) values($1,'me','active',now(),$2) returning id,mission_saved_at",[coupleId,begin.toISOString()])).rows[0];assert.equal(live.mission_saved_at,null);
 await pg.query("update sessions set status='done',ended_at=now(),duration_sec=60 where id=$1",[live.id]);
 const stamped=(await pg.query<{mission_saved_at:Date}>("select mission_saved_at from sessions where id=$1",[live.id])).rows[0].mission_saved_at;assert(stamped);
 await pg.query("update sessions set status='done',duration_sec=120 where id=$1",[live.id]);
 assert.equal(String((await pg.query<{mission_saved_at:Date}>("select mission_saved_at from sessions where id=$1",[live.id])).rows[0].mission_saved_at),String(stamped));
});

test('unchanged polls do not rewrite missions; cancellation never revokes already-used items or creates a failure claim',async()=>{
 const id=await active();await session();let board=await getPartnerMissionBoard(client,partner,at('00:25'));const item=board.items[0].id;
 const before=(await pg.query<{revision:number}>("select revision from partner_missions where id=$1",[id])).rows[0].revision;
 await getPartnerMissionBoard(client,partner,at('00:26'));assert.equal((await pg.query<{revision:number}>("select revision from partner_missions where id=$1",[id])).rows[0].revision,before);
 assert(await changeStorageItem(client,partner,item,'request',at('00:26')));assert(await changeStorageItem(client,me,item,'approve',at('00:26')));assert(await requestGoalEnd(client,partner,id,at('00:27'))); const [request]=await listGoalEndRequests(client,me,at('00:27')); assert(await resolveGoalEnd(client,me,request.id,'approve',at('00:27')));
 board=await getPartnerMissionBoard(client,partner,end);assert.equal(board.items[0].status,'used');assert.equal(board.missions[0].status,'cancelled');assert.equal((await pg.query("select * from partner_storage_items where kind='claim'")).rows.length,0);
});

test('seven-day invitation and redemption-request expiry does not shorten item validity',async()=>{
 const longInput={...input,endsAt:'2026-01-20T00:00:00Z'};
 assert(await insertPartnerMission(client,me,longInput,begin));
 const invite=(await getPartnerMissionBoard(client,partner,begin)).missions[0].id;
 const eightDays=new Date('2026-01-09T00:00:00Z');
 assert.equal(await decidePartnerMission(client,partner,invite,'accept',eightDays),false);
 assert.equal((await getPartnerMissionBoard(client,partner,eightDays)).missions[0].status,'cancelled');
 assert.equal((await pg.query("select * from partner_storage_items where kind='claim'")).rows.length,0);
 assert(await insertPartnerMission(client,me,longInput,begin));
 const accepted=(await getPartnerMissionBoard(client,partner,begin)).missions.find(m=>m.status==='invited')!.id;
 assert(await decidePartnerMission(client,partner,accepted,'accept',at('00:05')));await session();
 const earned=(await getPartnerMissionBoard(client,partner,at('00:25'))).items[0];
 assert(await changeStorageItem(client,partner,earned.id,'request',at('00:25')));
 assert.equal((await getPartnerMissionBoard(client,me,at('00:25'))).items[0].status,'requested');
 assert.equal(await changeStorageItem(client,me,earned.id,'approve',eightDays),false);
 const ready=(await getPartnerMissionBoard(client,partner,eightDays)).items.find(i=>i.id===earned.id)!;
 assert.equal(ready.status,'ready');assert.equal(ready.requestedAt,null);
 assert.equal((await getPartnerMissionBoard(client,me,eightDays)).items.length,0);
 assert(await changeStorageItem(client,partner,earned.id,'request',eightDays));
 assert(await changeStorageItem(client,me,earned.id,'approve',eightDays));
 assert.equal((await getPartnerMissionBoard(client,partner,eightDays)).items.find(i=>i.id===earned.id)!.status,'used');
});

test('AND goals persist separate activity progress and only award after every goal qualifies',async()=>{
 const custom={...input,goals:[{kind:'intercourse' as const,metric:'active_minutes' as const,target:10},{kind:'oral' as const,metric:'sessions' as const,target:1}]};
 assert(await insertPartnerMission(client,me,custom,begin));const id=(await getPartnerMissionBoard(client,me,begin)).missions[0].id;
 assert(await decidePartnerMission(client,partner,id,'accept',at('00:05')));await session();
 let board=await getPartnerMissionBoard(client,partner,at('00:25'));assert.equal(board.items.length,0);assert.equal(board.missions[0].baseComplete,false);assert.deepEqual(board.missions[0].goalProgress?.map(g=>g.value),[10,0]);
 await session(10,'oral');board=await getPartnerMissionBoard(client,partner,at('00:25'));assert.equal(board.items.length,1);assert(board.missions[0].baseComplete);assert.deepEqual(board.missions[0].goalProgress?.map(g=>g.value),[10,1]);
});

test('a saved either-activity goal tracks one total and unlocks its prize from mixed records', async () => {
 const goal = {kind:'either' as const, metric:'active_minutes' as const, target:20};
 assert(await insertPartnerMission(client,me,{...input,target:goal.target,goals:[goal]},begin));
 const [invitation] = (await getPartnerMissionBoard(client,partner,begin)).missions;
 assert.deepEqual(invitation.goals,[goal]);
 assert(await decidePartnerMission(client,partner,invitation.id,'accept',at('00:05')));
 const oralId = await session(10,'oral');
 let board = await getPartnerMissionBoard(client,partner,at('00:20'));
 assert.equal(board.missions[0].value,10);
 assert.equal(board.items.length,0);
 const intercourseId = await session(20,'intercourse');
 board = await getPartnerMissionBoard(client,partner,at('00:30'));
 assert.deepEqual(board.missions[0].goalProgress,[{...goal,value:20}]);
 assert.deepEqual(board.missions[0].sessionIds,[oralId,intercourseId]);
 assert.equal(board.items.length,1);
});

test('overlapping goals use each session once and prioritize the shorter goal before the deadline',async()=>{
 const configs=[
  {...input,title:'Earlier but longer',target:60,endsAt:at('04:00').toISOString(),bonusMultiplier:null,bonusReward:null},
  {...input,title:'Shorter',target:30,endsAt:at('05:00').toISOString(),bonusMultiplier:null,bonusReward:null},
 ];
 for(const config of configs) assert(await insertPartnerMission(client,me,config,begin));
 const invited=(await getPartnerMissionBoard(client,partner,begin)).missions;
 for(const mission of invited) assert(await decidePartnerMission(client,partner,mission.id,'accept',at('00:05')));
 const first=await session(10,'intercourse',1800);
 let board=await getPartnerMissionBoard(client,partner,at('00:45'));
 assert.equal(board.missions.find(m=>m.title==='Shorter')?.baseComplete,true);
 assert.equal(board.missions.find(m=>m.title==='Earlier but longer')?.value,0);
 const second=await session(60,'intercourse',3600);
 board=await getPartnerMissionBoard(client,partner,at('02:01'));
 assert.deepEqual(board.missions.find(m=>m.title==='Shorter')?.sessionIds,[first]);
 assert.deepEqual(board.missions.find(m=>m.title==='Earlier but longer')?.sessionIds,[second]);
});

test('several prize units require one separate approval each',async()=>{
 assert(await insertPartnerMission(client,me,{...input,reward:{...gift,quantity:2}},begin));
 const [goal]=(await getPartnerMissionBoard(client,partner,begin)).missions;
 assert(await decidePartnerMission(client,partner,goal.id,'accept',at('00:05')));
 await session();
 const [item]=(await getPartnerMissionBoard(client,partner,at('00:25'))).items;
 assert.equal(item.quantityRemaining,2);
 for (const remaining of [1,0]) {
  assert(await changeStorageItem(client,partner,item.id,'request',at('00:26')));
  assert(await changeStorageItem(client,me,item.id,'approve',at('00:27')));
  assert.equal(await changeStorageItem(client,me,item.id,'approve',at('00:27')),false);
  const [latest]=(await getPartnerMissionBoard(client,partner,at('00:28'))).items;
  assert.equal(latest.quantityRemaining,remaining);
  assert.equal(latest.status,remaining?'ready':'used');
 }
});

test('an approved custom item reaches Storage with partner restrictions even without a goal',async()=>{
 assert(await createItemAsk(client,partner,{...gift,title:'My custom pass'},'A special occasion'));
 const [ask]=await listItemAsks(client,me);
 assert.equal(ask.reason,'A special occasion');
 assert.equal(await resolveItemAsk(client,partner,ask.id,'approved',''),false);
 assert(await resolveItemAsk(client,me,ask.id,'approved','Weekends only'));
 assert.equal(await resolveItemAsk(client,me,ask.id,'approved',''),false);
 assert.deepEqual(await listItemAsks(client,me),[]);
 assert.equal((await listItemAsks(client,partner))[0].decision,'approved');
 const [item]=(await getPartnerMissionBoard(client,partner)).items;
 assert.equal(item.title,'My custom pass');
 assert.equal(item.details,'Weekends only');
 assert.equal(item.kind,'ask');
 assert(await createItemAsk(client,partner,gift,'Another occasion'));
 const [decline]=await listItemAsks(client,me);
 assert(await resolveItemAsk(client,me,decline.id,'declined','I would prefer another time.'));
 assert.equal((await listItemAsks(client,partner)).find(item=>item.id===decline.id)?.declineReason,'I would prefer another time.');
 assert.equal((await getPartnerMissionBoard(client,partner)).items.length,1);
});

test('giving up a prize is owner-only, clears the pending request and cannot be reversed by reevaluation',async()=>{
 const id=await active();
 await session();
 const [item]=(await getPartnerMissionBoard(client,partner,at('00:25'))).items;
 assert.equal(await forfeitStorageItem(client,me,item.id),false);
 assert(await changeStorageItem(client,partner,item.id,'request',at('00:26')));
 assert(await forfeitStorageItem(client,partner,item.id));
 assert.equal(await changeStorageItem(client,me,item.id,'approve',at('00:27')),false);
 assert.deepEqual((await getPartnerMissionBoard(client,partner,at('00:27'))).items,[]);
 await pg.query('update partner_missions set goal_progress=null where id=$1',[id]);
 assert.deepEqual((await getPartnerMissionBoard(client,partner,at('00:28'))).items,[]);
 const [stored]=(await pg.query('select status,quantity_remaining,requested_at from partner_storage_items')).rows;
 assert.deepEqual(stored,{status:'forfeited',quantity_remaining:0,requested_at:null});
});

test('a declined invitation stays only until the sender dismisses it or seven days pass',async()=>{
 const id=await invited();
 assert(await decidePartnerMission(client,partner,id,'decline',at('00:05')));
 assert.equal((await getPartnerMissionBoard(client,me,at('00:06'))).missions[0].status,'declined');
 assert.equal(await dismissDeclinedMission(client,partner,id),false,'only the sender can dismiss');
 assert(await dismissDeclinedMission(client,me,id));
 assert.equal((await getPartnerMissionBoard(client,me,at('00:07'))).missions.length,0);
 const stale=await invited();
 assert(await decidePartnerMission(client,partner,stale,'decline',at('00:05')));
 assert.equal((await getPartnerMissionBoard(client,me,new Date('2026-01-09T00:00:00Z'))).missions.length,0);
});

test('existing Storage prizes expire after June 9, including pending approvals',async()=>{
 await active();await session();
 const item=(await getPartnerMissionBoard(client,partner,at('00:25'))).items[0];
 assert.equal(item.expiresAt,'2027-06-10T00:00:00.000Z');
 const beforeExpiry=new Date('2027-06-09T23:59:59Z');
 const deadline=new Date(item.expiresAt);
 assert(await changeStorageItem(client,partner,item.id,'request',beforeExpiry));
 assert.equal((await getPartnerMissionBoard(client,me,beforeExpiry)).items[0].id,item.id);
 assert.equal(await changeStorageItem(client,me,item.id,'approve',deadline),false);
 assert.equal(await changeStorageItem(client,partner,item.id,'request',deadline),false);
 assert.equal((await getPartnerMissionBoard(client,partner,deadline)).items.length,0);
 assert.equal((await getPartnerMissionBoard(client,me,deadline)).items.length,0);
 assert.equal((await pg.query('select id from partner_storage_items where id=$1',[item.id])).rows.length,1);
});

test('a punishment keeps its chosen expiration date from the invitation through Storage',async()=>{
 const expiresOn='2026-01-04';
 assert(await insertPartnerMission(client,me,{...input,failureClaim:{...claim,expiresOn}},begin));
 const [invitation]=(await getPartnerMissionBoard(client,partner,begin)).missions;
 assert.equal(invitation.failureClaim?.expiresOn,expiresOn);
 assert(await decidePartnerMission(client,partner,invitation.id,'accept',at('00:05')));
 const [item]=(await getPartnerMissionBoard(client,me,end)).items;
 assert.equal(item.expiresAt,'2026-01-05T00:00:00.000Z');
 assert.equal((await getPartnerMissionBoard(client,me,new Date(item.expiresAt))).items.length,0);
});

test('items granted after rollout receive six calendar months, clamped at month end',async()=>{
 const createdAt='2026-12-31T19:00:00Z';
 await pg.query(`insert into partner_storage_items(couple_id,owner_id,issuer_id,kind,title,icon,created_at)
   values($1,'me','partner','ask','Custom item','gift',$2)`,[coupleId,createdAt]);
 const [item]=(await getPartnerMissionBoard(client,me,new Date(createdAt))).items;
 assert.equal(item.expiresAt,'2027-07-01T00:00:00.000Z');
 assert.equal((await getPartnerMissionBoard(client,me,new Date(item.expiresAt))).items.length,0);
});


test('editing a sent goal requires the partner to approve the exact proposal before joining',async()=>{
 const id=await invited();
 const now=at('00:10');
 const proposal={...input,target:20,failureClaim:{...claim,expiresOn:'2026-01-10'}};
 assert.equal(await proposeGoalEdit(client,partner,id,0,proposal,now),false);
 assert(await proposeGoalEdit(client,me,id,0,proposal,now));
 assert.equal(await proposeGoalEdit(client,me,id,0,{...proposal,target:25},now),false);
 const [pending]=(await getPartnerMissionBoard(client,partner,now)).missions;
 assert.equal(pending.target,10);
 assert.equal(pending.editRequest?.terms.target,20);
 assert.equal(await decidePartnerMission(client,partner,id,'accept',now),false);
 const request=pending.editRequest!;
 assert.equal(await resolveGoalEdit(client,me,id,request.id,'approve',now),false);
 assert.equal(await resolveGoalEdit(client,outsider,id,request.id,'approve',now),false);
 assert(await resolveGoalEdit(client,partner,id,request.id,'approve',now));
 assert.equal(await resolveGoalEdit(client,partner,id,request.id,'approve',now),false);
 const [updated]=(await getPartnerMissionBoard(client,partner,now)).missions;
 assert.equal(updated.target,20);
 assert.equal(updated.status,'invited');
 assert.equal(updated.editRequest,null);
 assert.equal(updated.failureClaim?.expiresOn,'2026-01-10');
 assert.equal(await decidePartnerMission(client,partner,id,'accept',now,0),false);
 assert(await decidePartnerMission(client,partner,id,'accept',now,updated.termsRevision));
});

test('active goals keep earned items and recalculate progress only after edit approval',async()=>{
 const id=await active();await session();
 const now=at('00:25');
 const original=await getPartnerMissionBoard(client,partner,now);
 const item=original.items[0];
 assert(original.missions[0].baseComplete);
 assert(await changeStorageItem(client,partner,item.id,'request',now));
 assert(await proposeGoalEdit(client,me,id,0,{...input,target:25,reward:null},now));
 const [pending]=(await getPartnerMissionBoard(client,partner,now)).missions;
 assert.equal(pending.target,10);
 assert(await resolveGoalEdit(client,partner,id,pending.editRequest!.id,'approve',now));
 const edited=await getPartnerMissionBoard(client,partner,now);
 assert.equal(edited.missions[0].target,25);
 assert.equal(edited.missions[0].value,10);
 assert.equal(edited.missions[0].baseComplete,false);
 assert.equal(edited.items[0].id,item.id);
 assert.equal(edited.items[0].status,'requested');
 assert(await changeStorageItem(client,me,item.id,'approve',now));
});

test('declined, withdrawn and expired goal edits cannot change the goal',async()=>{
 const id=await active();
 const now=at('00:25');
 const proposed={...input,target:25};
 assert(await proposeGoalEdit(client,me,id,0,proposed,now));
 let pending=(await getPartnerMissionBoard(client,me,now)).missions[0].editRequest!;
 assert.equal(await resolveGoalEdit(client,partner,id,pending.id,'withdraw',now),false);
 assert(await resolveGoalEdit(client,partner,id,pending.id,'decline',now));
 assert(await proposeGoalEdit(client,me,id,0,proposed,now));
 const replacement=(await getPartnerMissionBoard(client,me,now)).missions[0].editRequest!;
 assert.equal(await resolveGoalEdit(client,partner,id,pending.id,'approve',now),false);
 assert(await resolveGoalEdit(client,me,id,replacement.id,'withdraw',now));
 assert(await proposeGoalEdit(client,me,id,0,proposed,now));
 pending=(await getPartnerMissionBoard(client,me,now)).missions[0].editRequest!;
 assert.equal(await resolveGoalEdit(client,partner,id,pending.id,'approve',end),false);
 const [goal]=(await getPartnerMissionBoard(client,partner,end)).missions;
 assert.equal(goal.target,10);
 assert.equal(goal.editRequest,null);
});


test('a goal edit accepts the full 14-day local lookback and rejects an earlier new start',async()=>{
 const id=await active();
 const now=new Date('2026-01-01T23:30:00Z');
 const zone='America/New_York';
 // In New York, Jan 1 minus 14 calendar days is December 18.
 assert.equal(await proposeGoalEdit(client,me,id,0,{...input,startsAt:'2025-12-18T04:59:59.999Z'},now,zone),false);
 const startsAt='2025-12-18T05:00:00.000Z';
 assert(await proposeGoalEdit(client,me,id,0,{...input,startsAt},now,zone));
 const [goal]=(await getPartnerMissionBoard(client,partner,now)).missions;
 assert.equal(goal.startsAt,input.startsAt);
 assert.equal(goal.editRequest?.terms.startsAt,startsAt);
 assert(await resolveGoalEdit(client,partner,id,goal.editRequest!.id,'approve',now));
 assert.equal((await getPartnerMissionBoard(client,partner,now)).missions[0].startsAt,startsAt);
});
