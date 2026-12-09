import type {MissionInput} from './partner-mission-store.ts';

export type GoalTerms = Omit<MissionInput,'title'|'description'>;
export type GoalEditRequest = {id:string;createdAt:string;terms:GoalTerms};

export function pendingGoalEdit(request:GoalEditRequest|null|undefined, now:Date) {
  return request && Date.parse(request.createdAt)+7*86_400_000>now.getTime()
    && Date.parse(request.terms.endsAt)>now.getTime() ? request : null;
}
