import {test} from 'node:test';
import assert from 'node:assert/strict';
import {counts,percent,taskScope,searchTasks,activeAssignedTasks} from '../src/task-model.js';

const tasks=[
  {id:'a',assigneeId:'one',title:'Design Screen',description:'Layout',status:'doing',dueDate:'2027-01-15'},
  {id:'b',assigneeId:'one',title:'Finished Login',status:'done'},
  {id:'c',assigneeId:'two',title:'Team Report',status:'todo'},
  {id:'d',assigneeId:'',title:'Unassigned',status:'done'},
  {id:'e',assigneeId:'one',title:'Test',description:'Authentication',status:'todo',dueDate:'2027-01-04'},
  {id:'f',assigneeId:'one',title:'No Due Date',status:'todo'}
];
test('Task scope defaults to my assigned tasks, excludes unassigned and other member tasks',()=>{
  assert.deepEqual(taskScope(tasks,'one').map(t=>t.id),['a','b','e','f']);
  assert.deepEqual(taskScope(tasks,'one','team'),tasks);
  assert.deepEqual(taskScope(tasks,'absent'),[]);
});
test('Personal/team completion denominators and zero-task state are accurate',()=>{
  assert.deepEqual(counts(taskScope(tasks,'one')),{todo:2,doing:1,done:1,total:4});
  assert.deepEqual(counts(taskScope(tasks,'one','team')),{todo:3,doing:1,done:2,total:6});
  assert.equal(percent(1,4),25);assert.equal(percent(2,6),33);assert.equal(percent(0,0),0);
});
test('Search stays within selected scope, active dashboard list excludes completed work and sorts due dates',()=>{
  assert.deepEqual(searchTasks(taskScope(tasks,'one'),' TEAM ').map(t=>t.id),[]);
  assert.deepEqual(searchTasks(taskScope(tasks,'one','team'),' TEAM ').map(t=>t.id),['c']);
  assert.deepEqual(activeAssignedTasks(tasks,'one').map(t=>t.id),['e','a','f']);
  assert.deepEqual(activeAssignedTasks(tasks,'one',1).map(t=>t.id),['e']);
});
