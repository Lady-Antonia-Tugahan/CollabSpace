// Consistent task scope and progress calculations shared by Dashboard and Board.
export const counts=tasks=>({todo:tasks.filter(t=>t.status==='todo').length,doing:tasks.filter(t=>t.status==='doing').length,done:tasks.filter(t=>t.status==='done').length,total:tasks.length});
export const percent=(done,total)=>total?Math.round(done/total*100):0;
export function taskScope(tasks,userId,scope='mine'){
  return scope==='team'?tasks:tasks.filter(t=>t.assigneeId===userId);
}
export function searchTasks(tasks,query=''){
  const term=query.trim().toLowerCase();
  return tasks.filter(t=>[t.title,t.description||''].join(' ').toLowerCase().includes(term));
}
export function activeAssignedTasks(tasks,userId,limit=5){
  return taskScope(tasks,userId).filter(t=>t.status!=='done').sort((a,b)=>(a.dueDate||'9999').localeCompare(b.dueDate||'9999')).slice(0,limit);
}
