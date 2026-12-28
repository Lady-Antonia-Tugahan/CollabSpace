import {test, before, after} from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {createServer} from 'vite';

let vite, accountUI, workspaceUI, securityUI;
const noop=()=>{};
const render=(Component,props)=>renderToStaticMarkup(React.createElement(Component,props));
const user={id:'u',name:'LADY EXAMPLE',initials:'LE',email:'lady@example.test',emailVerified:true,mfaEnabled:true,authMethod:'google'};
const space={id:'p',name:'Team Workspace',ownerId:'u',role:'Owner',memberCount:1,taskCount:2,doneCount:1,status:'active'};
const tasks=[{id:'a',spaceId:'p',spaceName:space.name,title:'My Task',status:'doing',assigneeId:'u'}, {id:'b',spaceId:'p',spaceName:space.name,title:'Another Task',status:'done',assigneeId:'another'}];
const account={projects:[space],tasks:tasks.slice(0,1),incoming:[],outgoing:[]};
before(async()=>{
  vite=await createServer({configFile:false,appType:'custom',server:{middlewareMode:true,watch:null},logLevel:'error'});
  accountUI=await vite.ssrLoadModule('/src/account-ui.jsx');
  workspaceUI=await vite.ssrLoadModule('/src/main.jsx');
  securityUI=await vite.ssrLoadModule('/src/security-ui.jsx');
});
after(async()=>{await vite?.close()});
test('Account dashboard remains analytics-only and uses four pastel section accents',()=>{
  const markup=render(accountUI.AccountDashboard,{user,account,onCreate:noop,onJoin:noop,onNavigate:noop});
  assert.match(markup,/dashboard-welcome/);
  assert.match(markup,/Hello, <span class="welcome-name">Lady<\/span>!/);
  for(const tone of ['violet','mint','amber','blue'])assert.ok(markup.includes('tone-'+tone));
  for(const heading of ['Personal Task Progress','Project Overview','Deadline Overview','Join Request Overview'])assert.ok(markup.includes(heading));
  assert.ok(!markup.includes(space.name));assert.ok(!markup.includes('project-tile'));
});
test('Every separate account section uses the same banner markup and retains its contents',()=>{
  for(const [name,title,props,detail] of [
    ['AccountProjects','My Projects',{account,onOpen:noop,onCreate:noop,onJoin:noop},'Team Workspace'],
    ['AccountTasks','My Tasks',{account,onOpenTask:noop},'My Task'],
    ['AccountRequests','Join Requests',{account,onRequest:noop},'Sent Requests'],
    ['AccountSecurity','Account Security',{user,api:noop,onUser:noop,toast:noop,onLogout:noop},'Google Account']
  ]){
    const markup=render(accountUI[name],props);
    assert.ok(markup.includes('page-heading account-page-heading'));assert.ok(markup.includes('<h1>'+title+'</h1>'));assert.ok(markup.includes(detail));
  }
});
test('Task board uses three status-colored lanes without changing personal/team scope or closed-project controls',()=>{
  const props={tasks,user,members:[user],member:()=>user,scope:'mine',setScope:noop,search:'',setSearch:noop,onNew:noop,onEdit:noop,onMove:noop};
  const personal=render(workspaceUI.TaskBoard,props);
  for(const lane of ['todo','doing','done'])assert.ok(personal.includes('kanban-column lane-'+lane));
  assert.match(personal,/<h1>Task Board<\/h1>/);assert.match(personal,/Personal Progress/);
  assert.ok(personal.includes('My Task'));assert.ok(!personal.includes('Another Task'));assert.ok(personal.includes('lane-empty-icon'));
  const team=render(workspaceUI.TaskBoard,{...props,scope:'team'});
  assert.ok(team.includes('Another Task'));assert.ok(team.includes('Team Progress'));
  const closed=render(workspaceUI.TaskBoard,{...props,readOnly:true});
  assert.ok(!closed.includes('New Task'));assert.ok(!closed.includes('move-select'));assert.ok(closed.includes('draggable="false"'));
});
test('Workspace security pages and project dashboard use the shared page treatment',()=>{
  const overview=render(workspaceUI.Overview,{space,user,members:[user],tasks,files:[],navigate:noop,openMembers:noop,onNew:noop,onEdit:noop});
  assert.ok(overview.includes('dashboard-welcome'));assert.ok(overview.includes('Project Progress'));
  const files=render(securityUI.SecureFiles,{space,user,files:[],member:()=>user,api:noop,mutate:noop,toast:noop});
  assert.match(files,/class="page-heading"/);assert.match(files,/<h1>Secure Files<\/h1>/);
  const center=render(securityUI.SecurityCenter,{space,api:noop,mutate:noop,toast:noop,member:()=>user});
  assert.match(center,/class="page-heading"/);assert.match(center,/<h1>Security Center<\/h1>/);
});

test('Sidebar separates the project list from workspace navigation for selected, unselected and read-only workspaces',()=>{
  const longName='A very long workspace name that must be safely truncated';
  const archived={id:'q',name:'Archived Workspace',memberCount:2,status:'completed'};
  const spaces=[space,...Array.from({length:12},(_,i)=>({id:'x'+i,name:longName+' '+i,memberCount:2,status:'active'})),archived];
  const props={user,spaces,nav:'overview',connected:true,incomingCount:0,home:noop,switchSpace:noop,navigate:noop,logout:noop,onCreate:noop,onJoin:noop,onSettings:noop};
  const markup=render(workspaceUI.Sidebar,{...props,sid:space.id,isOwner:true,mobile:false});
  assert.match(markup,/class="sidebar-scroll"/);
  assert.match(markup,/class="workspace-item selected" aria-pressed="true" title="Team Workspace"/);
  assert.match(markup,/<\/div><\/section><section class="sidebar-workspace-nav"/);
  assert.match(markup,/<div class="workspace-label nav-label">Workspace<\/div><nav aria-label="Workspace navigation">/);
  assert.ok(markup.indexOf('Join With Code')<markup.indexOf('sidebar-workspace-nav'));
  assert.ok(markup.indexOf('sidebar-workspace-nav')<markup.indexOf('sidebar-bottom'));
  assert.ok(markup.includes('Workspace Settings'));assert.ok(markup.includes('Security Center'));
  assert.ok(markup.includes('workspace-item-text'));assert.ok(markup.includes(longName));
  const unselected=render(workspaceUI.Sidebar,{...props,sid:'',isOwner:false,mobile:true});
  assert.ok(!unselected.includes('sidebar-workspace-nav'));assert.ok(!unselected.includes('workspace-item selected'));
  const closed=render(workspaceUI.Sidebar,{...props,sid:archived.id,isOwner:false});
  assert.match(closed,/workspace-item selected" aria-pressed="true" title="Archived Workspace"/);
  assert.ok(closed.includes('Read-only'));assert.ok(!closed.includes('Workspace Settings'));assert.ok(!closed.includes('Security Center'));
});

test('My Dashboard uses four distinct data-appropriate chart presentations and preserves real zero states',()=>{
  const none=render(accountUI.AccountDashboard,{user,account:{projects:[],tasks:[],incoming:[],outgoing:[]},onCreate:noop,onJoin:noop,onNavigate:noop});
  for(const chart of ['analytics-ring','project-distribution','deadline-columns','request-comparison'])assert.ok(none.includes(chart));
  assert.match(none,/Project status: Active 0, Completed 0, Terminated 0; total 0/);
  assert.match(none,/Pending task deadlines: Overdue 0, Due Within 7 Days 0, Due Later 0, No Due Date 0/);
  assert.match(none,/Pending join requests: Incoming 0, Awaiting Approval 0; total 0/);
  assert.ok(!none.includes('NaN'));assert.ok(!none.includes('Infinity'));
  // Use local date boundaries, matching the browser date logic.
  const dateOffset=offset=>{const d=new Date();d.setDate(d.getDate()+offset);return [d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-')};
  const populated={projects:[space,{id:'closed',status:'completed'},{id:'terminated',status:'terminated'},{id:'another',status:'active'}],tasks:[
    {status:'todo',spaceStatus:'active',dueDate:dateOffset(-1)}, {status:'doing',dueDate:dateOffset(0)},
    {status:'todo',dueDate:dateOffset(7)}, {status:'todo',dueDate:dateOffset(8)}, {status:'todo'},
    {status:'done',dueDate:dateOffset(-1)},{status:'todo',spaceStatus:'completed',dueDate:dateOffset(-1)}
  ],incoming:[{id:'r'}],outgoing:[{id:'a',status:'pending'},{id:'b',status:'accepted'},{id:'c',status:'declined'},{id:'d',status:'pending'}]};
  const markup=render(accountUI.AccountDashboard,{user,account:populated,onCreate:noop,onJoin:noop,onNavigate:noop});
  assert.match(markup,/Project status: Active 2, Completed 1, Terminated 1; total 4/);
  assert.match(markup,/Pending task deadlines: Overdue 1, Due Within 7 Days 2, Due Later 1, No Due Date 1/);
  assert.match(markup,/Pending join requests: Incoming 1, Awaiting Approval 2; total 3/);
  assert.match(markup,/17 percent complete/);
  assert.match(markup,/class="deadline-column-fill" style="height:100%"/);
  assert.ok(!markup.includes('NaN'));
});
