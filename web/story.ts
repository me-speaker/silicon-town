import raw from '../content/family_chapter.json';
import { clockLabel, jot, later, meetingFor } from './game';
import { z } from 'zod';
import { errandPlan, zones, type Actor, type Errand, type Point, type State, type Zone } from './state';
const sourceSchema=z.object({name:z.string(),zone:z.enum(zones),point:z.tuple([z.number(),z.number()]),kind:z.enum(['clear','inspect']),clue:z.string().optional(),after:z.string().optional(),actors:z.array(z.string()).optional(),requires_knowledge:z.array(z.string()).optional(),borrowed:z.object({start:z.number(),end:z.number()}).optional(),venue:z.string().optional(),result_text:z.string().optional()});
type Source=z.infer<typeof sourceSchema>;
export const story={...raw,sources:z.record(z.string(),sourceSchema).parse(raw.sources),clues:raw.clues as Record<string,{title:string;source:string;text:string;show_label:string}>,people:raw.people as Record<string,string>,witnesses:raw.witnesses as Record<string,{reactions:Record<string,{clue:string;text:string}>}>,errand:{...raw.errand,host:raw.errand.host as Actor}};
export const distance=(a:Point,b:Point)=>Math.hypot(a[0]-b[0],a[1]-b[1]);
export const knows=(s:State,actor:string,id:string)=>Object.hasOwn(s.chapter.knowledge[actor]??{},id);
export function record(s:State,actor:string,id:string,from:string){
  if(!Object.hasOwn(story.clues,id)||knows(s,actor,id)) return false;
  (s.chapter.knowledge[actor]??={})[id]={day:s.day,minute:s.minutes,from};
  return true;
}
function reactions(s:State,actor:string){
  const known=s.chapter.knowledge[actor]??{};
  const witness=story.witnesses[actor];
  return Object.entries(witness?.reactions??{}).filter(([,r])=>Object.hasOwn(known,r.clue))
    .map(([id,r])=>({id,clue:r.clue,line:r.text}));
}
export function showTo(s:State,actor:string,id:string){
  if(!Object.hasOwn(story.witnesses,actor)||!knows(s,'player',id)) return false;
  record(s,actor,id,'player');
  const seen=s.chapter.testimonies[actor]??={};
  for(const row of reactions(s,actor)) if(row.clue===id) seen[row.id]??={day:s.day,minute:s.minutes};
  return true;
}
export const memories=(s:State,actor:string)=>reactions(s,actor).map(r=>r.line);
export function testimony(s:State){
  return Object.keys(story.witnesses).flatMap(actor=>reactions(s,actor)
    .filter(row=>Object.hasOwn(s.chapter.testimonies[actor]??{},row.id)||s.chapter.knowledge[actor]?.[row.clue]?.from==='player')
    .map(row=>({actor,...row})));
}
export function contextFor(s:State,actor:string){
  return {
    personal_memory:memories(s,actor),
    evidence:Object.fromEntries(Object.entries(s.chapter.knowledge[actor]??{}).filter(([id])=>Object.hasOwn(story.clues,id)).map(([id,value])=>[id,{text:story.clues[id].text,provenance:value}])),
  };
}
export function canInspect(s:State,actor:string,source:Source){
  return (source.actors??['player']).includes(actor)
    && (source.requires_knowledge??[]).every(id=>knows(s,actor,id))
    && (!source.after||s.chapter.cleared.includes(source.after));
}
export function inspect(s:State,actor:string,id:string,zone:Zone,at:Point){
  const source=story.sources[id];
  if(!source||!canInspect(s,actor,source)||zone!==source.zone||distance(at,source.point)>60) return {status:'unreachable',message:'请先到现场，核对线索。'} as const;
  if(source.kind==='clear'){
    if(!s.chapter.cleared.includes(id)){s.chapter.cleared.push(id);later(s,5);}
    return {status:'cleared',message:source.result_text??'已收拾好。'} as const;
  }
  const clue=source.clue!;
  if(knows(s,actor,clue)) return {status:'found',clue} as const;
  if(source.borrowed&&s.minutes>=source.borrowed.start&&s.minutes<source.borrowed.end)
    return {status:'waiting',until:source.borrowed.end,message:`这会儿有人借走了，${clockLabel(source.borrowed.end)} 归还。`} as const;
  record(s,actor,clue,id);
  return {status:'found',clue} as const;
}
export function currentErrand(s:State):Errand|undefined {
  const job=s.chapter.errand;
  return typeof job.status==='string'?job as Errand:undefined;
}
export function activeErrand(s:State){
  const job=currentErrand(s);
  return job&&['scheduled','working','waiting'].includes(job.status)?job:undefined;
}
export function errandOffer(s:State,host:Actor){
  const o=story.errand,source=story.sources[o.target];
  return host===o.host&&!activeErrand(s)&&!knows(s,'player',source.clue!)&&canInspect(s,host,source)&&o.requires_knowledge.every(id=>knows(s,host,id))?o:undefined;
}
export const defaultPlan=()=>({steps:[{skill:'go_to',target:story.errand.target},{skill:'inspect',target:story.errand.target},{skill:'report',target:'player'}],on_unavailable:'wait'});
export function validatePlan(input:unknown){
  const p=errandPlan.parse(input), id=story.errand.target;
  if(![id,story.sources[id].venue].includes(p.steps[0].target)||p.steps[1].target!==id||p.steps[2].target!=='player'||!p.steps.every((s,i)=>s.skill===['go_to','inspect','report'][i]))throw new Error('查阅计划的目标或步骤有变。');
  if(p.start_minute!==undefined&&(p.start_minute<story.errand.not_before||p.start_minute>1200))throw new Error('需在周叔有空的时段出发。');
  return p;
}
export function assign(s:State,host:Actor,input:unknown,quote?:string,agreedDay?:number){
  const offer=errandOffer(s,host);if(!offer)throw new Error('这次代查的条件已经改变。');
  const plan=validatePlan(input),start=plan.start_minute??offer.not_before,tomorrow=s.minutes>1200;
  s.chapter.errand={host,target:offer.target,plan,status:'scheduled',day:s.day+(tomorrow?1:0),minute:tomorrow?start:Math.max(s.minutes,start),step:0,agreement_quote:quote,agreed_day:agreedDay};
}
export const errandDestination=(s:State,actor:Actor)=>{
  const job=activeErrand(s);
  return job?.host===actor&&job.status==='working'&&job.step<2?story.sources[job.target]?.point:undefined;
};
export const errandStatus=(job:Errand)=>({
  scheduled:`第 ${job.day} 日 ${clockLabel(job.minute)} 后动身`,working:'正在查阅',waiting:`${clockLabel(job.minute)} 归还后再查`,
  done:'查阅结果已捎回',covered:'你已找到这条记录，托付已收尾',blocked:'这趟暂时没查到'
}[job.status]);
export function advanceErrand(s:State,position?:Point){
  const job=activeErrand(s);if(!job)return '';
  const source=story.sources[job.target];if(!source?.clue){job.status='blocked';return '待查的记录找不到了。';}
  const name=story.people[job.host];
  if(knows(s,'player',source.clue)){job.status='covered';return jot(s,'你已查到记录，'+name+'的托付收尾了。');}
  if(s.day<job.day||(s.day===job.day&&s.minutes<job.minute)||meetingFor(s,job.host))return '';
  if(job.status!=='working'){job.status='working';job.arrival=s.day*1440+s.minutes+10;return jot(s,name+'出发去查记录。');}
  const at=s.zone===source.zone?position:((s.day*1440+s.minutes>=(job.arrival??0))?source.point:undefined);
  if(job.step===0){if(!at||distance(at,source.point)>8)return '';job.step=1;return jot(s,name+'到了存放记录的地方。');}
  if(job.step===1&&at){
    const found=inspect(s,job.host,job.target,source.zone,at);
    if(found.status==='found'){job.step=2;return jot(s,name+'查到了记录。');}
    if(found.status==='waiting'&&job.plan.on_unavailable==='wait'){job.status='waiting';job.day=s.day;job.minute=found.until;job.step=0;return jot(s,name+'等船簿归还再查。');}
    if(found.status==='waiting'){job.status='blocked';return jot(s,found.message);}
  }
  if(job.step===2&&knows(s,job.host,source.clue)){
    record(s,'player',source.clue,job.host);job.status='done';job.step=3;return jot(s,name+'托人捎回了「'+story.clues[source.clue].title+'」。');
  }
  return '';
}
