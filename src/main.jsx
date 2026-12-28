import React,{useState,useEffect,useRef,useCallback} from 'react';
import {createRoot} from 'react-dom/client';
import {io} from 'socket.io-client';
import {LayoutDashboard,MessageSquare,Kanban,FolderOpen,Users,Plus,LogOut,ChevronDown,ChevronRight,Copy,Check,Send,Video,Phone,PhoneOff,Mic,MicOff,VideoOff,Trash2,CalendarDays,Menu,X,Settings,ArrowUpRight,Link2,LoaderCircle,CheckCircle2,Clock,MoreHorizontal,Layers3,LockKeyhole,AlertCircle,Search,ShieldCheck,UserMinus,UserRound,Minimize2,Maximize2,PanelRightClose,ArrowRight,CheckSquare,AudioLines,Inbox,Archive,RotateCcw,Flag,AlertTriangle} from 'lucide-react';
import {useCall} from './useCall';
import {Verification,AccountDashboard,AccountProjects,AccountTasks,AccountRequests,AccountSecurity,ProjectStatus,projectStatus,titleCase} from './account-ui';
import {counts,percent,taskScope,searchTasks,activeAssignedTasks} from './task-model';
import {SecureFiles,SecurityCenter} from './security-ui';
import './style.css';
import './experience.css';
import './refinement.css';
import './polish.css';
import './layout-fix.css';

async function api(url,method='GET',body){
  const res=await fetch('/api'+url,{method,credentials:'same-origin',...(body instanceof FormData?{body}:body!==undefined?{headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{})});
  const data=await res.json().catch(()=>({}));if(!res.ok)throw Error(data.error||'Request failed.');return data;
}
const dateLabel=v=>new Date(v.includes?.('T')?v:v+'T00:00:00').toLocaleDateString(undefined,{month:'short',day:'numeric',year:'numeric'});
const timeLabel=v=>new Date(v).toLocaleTimeString(undefined,{hour:'numeric',minute:'2-digit'});
const NAV=[['overview','Dashboard',LayoutDashboard],['tasks','Task Board',Kanban],['files','Files',FolderOpen],['security','Security Center',ShieldCheck]];
const ACCOUNT_NAV=[['overview','My Dashboard',LayoutDashboard],['projects','My Projects',FolderOpen],['account-tasks','My Tasks',CalendarDays],['requests','Join Requests',Inbox],['account-security','Account Security',LockKeyhole]];
const STATUS=[['todo','To Do'],['doing','In Progress'],['done','Done']];
const firstLetter=s=>s?.slice(0,1).toUpperCase()||'C';
function Logo(){return <div className="brand"><div className="brand-mark"><ShieldCheck size={23}/></div><span className="secure-brand-label">Collab<span>Space</span><small>Secure</small></span></div>}
function Avatar({user,size=36,online=false}){return <span className="avatar" style={{width:size,height:size,background:user?.color||'#8c92a4',fontSize:size*.34}} title={user?.name||'Member'}>{user?.initials||'?'}{online&&<i/>}</span>}
function Button({children,icon:Icon,kind='primary',...props}){return <button className={'btn '+kind} {...props}>{Icon&&<Icon size={17}/>} {children}</button>}
function Modal({title,subtitle,children,onClose}){return <div className="overlay" onMouseDown={e=>{if(e.target===e.currentTarget)onClose()}}><section className="modal" role="dialog" aria-modal="true" aria-label={title}><div className="modal-top"><div><h2>{title}</h2>{subtitle&&<p>{subtitle}</p>}</div><button className="icon-btn" aria-label="Close" onClick={onClose}><X/></button></div>{children}</section></div>}
function Empty({icon:Icon,title,description,action}){return <div className="empty"><span className="empty-icon"><Icon size={28}/></span><h3>{title}</h3>{description&&<p>{description}</p>}{action}</div>}

function Login({config,onLogin}){
  const [pending,setPending]=useState(null),[mode,setMode]=useState('login'),[name,setName]=useState(''),[email,setEmail]=useState(''),[password,setPassword]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState(new URLSearchParams(location.search).get('authError')||'');
  useEffect(()=>{if(new URLSearchParams(location.search).has('authError'))history.replaceState({},'',location.pathname);api('/auth/pending').then(r=>{if(r.stage)setPending(r)}).catch(()=>{})},[]);
  async function action(e){e.preventDefault();setBusy(true);setError('');try{const r=await api(mode==='login'?'/login':'/register','POST',{name,email,password});if(r.stage){setPending(r);setPassword('')}else if(r.user)onLogin(r.user);history.replaceState({},'',location.pathname);}catch(e){setError(e.message)}finally{setBusy(false)}}
  return <main className="entry-screen">
    <div className="entry-decoration d-one"/><div className="entry-decoration d-two"/>
    <header className="entry-header"><Logo/></header>
    <div className="entry-layout">
      <section className="entry-brand">
        <div className="entry-emblem" aria-hidden="true"><div className="emblem-orbit"/><span className="emblem-dot dot-one"/><span className="emblem-dot dot-two"/><span className="emblem-dot dot-three"/><div className="emblem-core"><ShieldCheck strokeWidth={1.55} size={110}/></div></div>
        <h1>Better Work.<br/><span>Together.</span></h1>
        <p>Connect with your team, manage your work, and share files securely in one space.</p>
        <div className="entry-features"><span><Users size={18}/> Real-Time Collaboration</span><span><LockKeyhole size={18}/> Protected Workspaces</span></div>
      </section>
      <section className="entry-card">
        <div className="entry-card-brand"><div className="entry-mini-mark"><ShieldCheck size={21}/></div><span>CollabSpace Secure</span></div>
        {pending?<Verification pending={pending} setPending={setPending} api={api} onDone={onLogin} onCancel={()=>{setPending(null);setMode('login')}}/>:<><h2>{mode==='login'?'Welcome Back':'Create Your Account'}</h2>
        {mode==='register'&&config&&!config.emailReady&&<div className="error">Email verification is not configured. Contact the administrator or use Google sign-in.</div>}
        {error&&<div className="error" role="alert"><AlertCircle size={17}/> {error}</div>}
        {config?.oauth&&<><a href="/auth/google" className="btn secondary google entry-google"><span className="google-g" aria-hidden="true">G</span> Continue with Google</a><div className="or"><span/>{mode==='login'?'Or Sign In With Email':'Or Register With Email'}<span/></div></>}
        <form className="entry-form" onSubmit={action}>
          {mode==='register'&&<label>Full Name<input autoComplete="name" required value={name} onChange={e=>setName(e.target.value)} placeholder="Your full name"/></label>}
          <label>Email Address<input type="email" autoComplete="email" required value={email} onChange={e=>setEmail(e.target.value)} placeholder="you@example.com"/></label>
          <label>Password<input type="password" autoComplete={mode==='login'?'current-password':'new-password'} minLength={mode==='register'?8:undefined} required value={password} onChange={e=>setPassword(e.target.value)} placeholder="Enter your password"/></label>
          <button className="btn primary entry-submit" disabled={busy||(mode==='register'&&config&&!config.emailReady)}>{busy?<LoaderCircle className="spin" size={18}/>:null}{mode==='login'?'Sign In':'Create Account'}<ArrowRight size={17}/></button>
        </form>
        <p className="switch-mode">{mode==='login'?'New to CollabSpace?':'Already registered?'} <button onClick={()=>{setMode(mode==='login'?'register':'login');setError('');setPassword('')}}>{mode==='login'?'Create Account':'Sign In'}</button></p></>}
      </section>
    </div>
    <footer className="entry-footer"><LockKeyhole size={14}/> Secure, private team collaboration</footer>
  </main>
}

function Media({stream,muted=false,video=true}){const ref=useRef(null);useEffect(()=>{if(ref.current)ref.current.srcObject=stream||null},[stream]);return video?<video ref={ref} autoPlay playsInline muted={muted}/>:<audio ref={ref} autoPlay muted={muted}/>}
function CallModal({callApi,user}){
  const {call,local,remotes,peerStatus,muted,cameraOff}=callApi;
  if(!call)return null;
  const others=call.participants.filter(p=>p.userId!==user.id),host=call.participants.find(p=>p.userId===call.hostId),accepted=others.filter(p=>p.status==='joined'),active=accepted.filter(p=>peerStatus[p.userId]==='Connected').length;
  const heading=call.group?call.spaceName+' · Group Call':(others[0]?.name||'Direct Call');
  const failed=accepted.filter(p=>peerStatus[p.userId]==='Connection Failed').length,recovering=accepted.some(p=>peerStatus[p.userId]==='Reconnecting');
  const phase=call.phase==='incoming'?'Incoming '+(call.group?'Group ':'')+(call.mode==='video'?'Video':'Audio')+' Call':call.phase==='preparing'?'Preparing Call…':call.phase==='ringing'?'Ringing Room Members…':active?active+' Connected · '+(accepted.length+1)+' In Call':failed&&failed===accepted.length?'Connection Failed':recovering?'Reconnecting Through Available Routes…':'Connecting to Participants…';
  return <div className="overlay call-overlay"><section className="call-modal group-call-modal" role="dialog" aria-label="Team Call">
    <div className="call-heading"><div><h2>{heading}</h2><p>{phase}</p></div><span className="call-mode">{call.mode==='video'?<Video size={16}/>:<Phone size={16}/>} {call.mode==='video'?'Video':'Audio'}</span></div>
    {call.phase==='incoming'?<div className="call-incoming"><Avatar user={host} size={88}/><h3>{host?.name||'A Workspace Member'} Is Calling</h3><p>{call.group?'Join the room call with your teammates.':'Accept to join the call.'}</p></div>:<div className="call-grid">
      <div className="call-tile self">{call.mode==='video'&&local&&!cameraOff?<Media stream={local} muted/>:<Avatar user={user} size={68}/>}<div className="tile-label"><span>You {muted&&<MicOff size={13}/>}</span><small>{local?'Ready':'Preparing'}</small></div></div>
      {others.map(p=><div className="call-tile" key={p.userId}>{call.mode==='video'&&remotes[p.userId]?<Media stream={remotes[p.userId]}/>:<><Avatar user={p} size={68}/>{remotes[p.userId]&&<Media video={false} stream={remotes[p.userId]}/>}</>}<div className="tile-label"><span>{p.name}</span><small>{p.status==='invited'?'Ringing':peerStatus[p.userId]||'Joining'}</small></div></div>)}
    </div>}
    <div className="call-controls">{call.phase==='incoming'?<><Button icon={Phone} onClick={callApi.accept}>Accept</Button><Button kind="danger" icon={PhoneOff} onClick={callApi.end}>Decline</Button></>:<><button className={'call-control '+(muted?'off':'')} onClick={callApi.toggleMute} title="Toggle Microphone" disabled={!local}>{muted?<MicOff/>:<Mic/>}</button>{call.mode==='video'&&<button className={'call-control '+(cameraOff?'off':'')} onClick={callApi.toggleCamera} title="Toggle Camera" disabled={!local}>{cameraOff?<VideoOff/>:<Video/>}</button>}<button className="call-control end" onClick={callApi.end} title="Leave Call"><PhoneOff/></button></>}</div>
  </section></div>
}

export function Sidebar({mobile,user,spaces,sid,nav,isOwner,incomingCount,connected,home,switchSpace,navigate,logout,onCreate,onJoin,onSettings}){
  const visibleSpaces=spaces.filter(s=>projectStatus(s)==='active'||s.id===sid);
  const archived=spaces.some(s=>projectStatus(s)!=='active');
  return <aside className={'sidebar '+(mobile?'open':'')}>
    <Logo/>
    <div className="sidebar-scroll">
      <nav className="account-nav" aria-label="Account navigation">
        {ACCOUNT_NAV.map(([key,label,Icon])=><button key={key} className={'nav-item '+(!sid&&nav===key?'active':'')} aria-current={!sid&&nav===key?'page':undefined} onClick={()=>home(key)}><Icon size={19}/><span>{label}</span>{key==='requests'&&incomingCount>0&&<span className="nav-count">{incomingCount}</span>}</button>)}
      </nav>
      <section className="sidebar-workspaces" aria-label="Workspaces">
        <div className="workspace-label">Active Workspaces <button className="sidebar-icon" aria-label="New Workspace" title="New Workspace" onClick={onCreate}><Plus size={17}/></button></div>
        <div className="workspace-list">
          {visibleSpaces.map(s=><button key={s.id} className={'workspace-item '+(sid===s.id?'selected':'')} aria-pressed={sid===s.id} title={s.name} onClick={()=>switchSpace(s.id)}>
            <span className="workspace-icon">{firstLetter(s.name)}</span>
            <span className="workspace-item-text"><span className="workspace-name">{s.name}</span><small>{projectStatus(s)==='active'?s.memberCount+' member'+(s.memberCount===1?'':'s'):titleCase(projectStatus(s))+' · Read-only'}</small></span>
            {sid===s.id&&<ChevronDown size={15} className="workspace-chevron"/>}
          </button>)}
          <button className="join-link" onClick={onJoin}><Link2 size={17}/> Join With Code</button>
          {archived&&<button className="join-link" onClick={()=>home('projects')}><Archive size={16}/> Closed Projects</button>}
        </div>
      </section>
      {sid&&<section className="sidebar-workspace-nav" aria-label="Selected workspace">
        <div className="workspace-label nav-label">Workspace</div>
        <nav aria-label="Workspace navigation">
          {NAV.filter(([key])=>key!=='security'||isOwner).map(([key,label,Icon])=><button key={key} className={'nav-item '+(nav===key?'active':'')} aria-current={nav===key?'page':undefined} onClick={()=>navigate(key)}><Icon size={19}/><span>{label}</span></button>)}
          {isOwner&&<button className="nav-item workspace-settings" onClick={onSettings}><Settings size={19}/><span>Workspace Settings</span></button>}
        </nav>
      </section>}
    </div>
    <div className="sidebar-bottom"><div className="connection"><span className={'connection-dot '+(connected?'on':'')}/>{connected?'Connected Live':'Connecting…'}</div><div className="profile"><Avatar user={user} size={38}/><div><b>{titleCase(user.name)}</b><small>{user.email}</small></div><button className="sidebar-icon" title="Sign Out" onClick={logout}><LogOut size={19}/></button></div></div>
  </aside>;
}

function App(){
  const [user,setUser]=useState(null),[config,setConfig]=useState(null),[initial,setInitial]=useState(true),[spaces,setSpaces]=useState([]),[account,setAccount]=useState(null),[chatOpen,setChatOpen]=useState(false),[chatPicker,setChatPicker]=useState(false),[unread,setUnread]=useState(0),[sid,setSid]=useState(''),[data,setData]=useState(null),[nav,setNav]=useState('overview'),[socket,setSocket]=useState(null),[connected,setConnected]=useState(false),[modal,setModal]=useState(null),[toastMessage,setToastMessage]=useState(''),[mobile,setMobile]=useState(false),[showMembers,setShowMembers]=useState(false),[loading,setLoading]=useState(false),[search,setSearch]=useState(''),[taskScope,setTaskScope]=useState('mine');
  const toastTimer=useRef(null),activeSid=useRef(''),requestNo=useRef(0),listRequest=useRef(0),pendingTask=useRef(null);
  const toast=useCallback(m=>{setToastMessage(m);clearTimeout(toastTimer.current);toastTimer.current=setTimeout(()=>setToastMessage(''),4000)},[]);
  const calls=useCall(socket,config,toast,user?.id);
  const refreshSpaces=useCallback(async(preferred)=>{const n=++listRequest.current;try{const r=await api('/account');if(n!==listRequest.current)return;setAccount(r);setSpaces(r.projects);setSid(old=>r.projects.some(s=>s.id===(preferred||old))?(preferred||old):'')}catch(e){toast(e.message)}},[toast]);
  const refresh=useCallback(async(spaceId)=>{if(!spaceId)return;const n=++requestNo.current;try{const r=await api('/spaces/'+spaceId);if(activeSid.current===spaceId&&n===requestNo.current){setData(r);if(pendingTask.current?.spaceId===spaceId){const task=r.tasks.find(t=>t.id===pendingTask.current.id);pendingTask.current=null;if(task)setModal({type:'task',task});}setSpaces(old=>old.map(s=>s.id===spaceId?{...s,...r.space}:s));}}catch(e){if(activeSid.current===spaceId)toast(e.message)}finally{if(activeSid.current===spaceId&&n===requestNo.current)setLoading(false)}},[toast]);
  useEffect(()=>{Promise.all([api('/config').then(setConfig).catch(()=>{}),api('/me').then(r=>setUser(r.user)).catch(()=>{})]).finally(()=>setInitial(false))},[]);
  useEffect(()=>{if(!user)return;refreshSpaces();api('/ice').then(r=>setConfig(old=>({...old,...r}))).catch(()=>{});const s=io({transports:['websocket','polling']});setSocket(s);
    s.on('workspace:revoked',p=>{if(p.spaceId===activeSid.current){setNav('overview');setData(null);setModal(null);setSid('');setChatOpen(false);refreshSpaces();toast('Your workspace access was revoked.')}});
    s.on('account:changed',()=>refreshSpaces());s.on('connect',()=>{setConnected(true);refreshSpaces();if(activeSid.current)s.emit('workspace:join',activeSid.current);});s.on('disconnect',()=>setConnected(false));s.on('space:changed',p=>{if(p.spaceId===activeSid.current)refresh(p.spaceId)});
    return()=>{s.disconnect();setSocket(null);setConnected(false);};
  },[user,refreshSpaces,refresh]);
  useEffect(()=>{activeSid.current=sid;setData(null);setSearch('');setTaskScope('mine');if(sid){setLoading(true);refresh(sid);if(socket?.connected)socket.emit('workspace:join',sid);}else{setLoading(false);if(socket?.connected)socket.emit('workspace:leave');}},[sid,refresh,socket]);
  useEffect(()=>{if(calls.call&&calls.call.spaceId!==sid)calls.end();},[sid]);
  async function logout(){try{calls.end();await api('/logout','POST');setUser(null);setSpaces([]);setAccount(null);setChatOpen(false);setSid('');setData(null);setNav('overview');setModal(null);setShowMembers(false)}catch(e){toast(e.message)}}
  function switchSpace(next){if(next===sid){setMobile(false);return;}calls.end();setSid(next);setModal(null);setNav('overview');setMobile(false);setShowMembers(false);setChatOpen(false);setChatPicker(false);setUnread(0);window.scrollTo(0,0);}
  async function mutate(url,method,body){try{const r=await api(url,method,body);if(activeSid.current)refresh(activeSid.current);refreshSpaces();return r;}catch(e){toast(e.message);throw e}}
  async function copyInvite(){try{await navigator.clipboard.writeText(data.space.inviteCode);toast('Invitation code copied.')}catch{toast('Invitation code: '+data.space.inviteCode)}}
  const activeData=data?.space.id===sid?data:null;
  const members=activeData?.members||[],space=activeData?.space,tasks=activeData?.tasks||[],messages=activeData?.messages||[],files=activeData?.files||[];
  const member=id=>members.find(m=>m.id===id),present=members.filter(m=>m.present),roomOthers=present.filter(m=>m.id!==user?.id);
  const isOwner=!!user&&space?.ownerId===user.id,closed=!!space&&projectStatus(space)!=='active';
  const incomingCount=account?.incoming?.length||0;
  function navigate(v,scope='mine'){setNav(v);if(v==='tasks')setTaskScope(scope);setMobile(false);setSearch('');window.scrollTo(0,0);}
  const newTask=()=>{if(!closed)setModal({type:'task',assigneeId:user.id})};
  function groupCall(mode){if(closed)return;calls.start(null,sid,mode,true,space.name);}
  function home(section='overview'){pendingTask.current=null;window.scrollTo(0,0);calls.end();setSid('');setNav(section);setChatOpen(false);setUnread(0);setShowMembers(false);setChatPicker(false);setMobile(false);setModal(null);refreshSpaces();}
  async function requestAction(id,action){try{await api('/join-requests/'+id,'PATCH',{action});await refreshSpaces();toast(action==='accept'?'Membership approved.':action==='decline'?'Request declined.':'Request cancelled.')}catch(e){toast(e.message)}}
  function openTask(t){switchSpace(t.spaceId);pendingTask.current=t;setNav('tasks');setTaskScope('mine');}
  function openChat(project){switchSpace(project);setChatPicker(false);setChatOpen(true);}
  async function removeMember(m){if(!isOwner||m.id===user.id)return;if(!confirm('Remove '+m.name+' from '+space.name+'? They will lose access to all project content'+(closed?'.':'; unfinished tasks will be unassigned and the invitation code changed.')))return;try{await mutate('/spaces/'+sid+'/members/'+m.id,'DELETE');toast('Member removed. Project access revoked.');}catch{}}
  if(initial)return <div className="boot"><Logo/><LoaderCircle className="spin"/></div>;
  if(!user)return <Login config={config} onLogin={setUser}/>;
  return <div className="app-shell refreshed-shell">
    {mobile&&<div className="mobile-shade" onClick={()=>setMobile(false)}/>}
    <Sidebar {...{mobile,user,spaces,sid,nav,isOwner,incomingCount,connected,home,switchSpace,navigate,logout}} onCreate={()=>setModal({type:'create'})} onJoin={()=>setModal({type:'join'})} onSettings={()=>{setModal({type:'settings'});setMobile(false)}}/>
    <div className="main-shell">
      <header className="topbar refreshed-topbar">
        <button className="icon-btn mobile-menu" aria-label="Open Menu" onClick={()=>setMobile(true)}><Menu/></button>
        <div className="breadcrumb">{sid?<><span>{space?.name||'Workspace'}</span><ChevronRight size={15}/><b>{NAV.find(n=>n[0]===nav)?.[1]||'Dashboard'}</b></>:<b>{ACCOUNT_NAV.find(n=>n[0]===nav)?.[1]||'My Dashboard'}</b>}</div>
        <div className="top-actions">{space&&<>
          <button className={'btn secondary '+(showMembers?'members-selected':'')} aria-label={showMembers?'Hide Team Members':'Show Team Members'} aria-expanded={showMembers} onClick={()=>setShowMembers(!showMembers)}><Users size={17}/><span className="hide-small">Members</span><span>{members.length}</span></button>
          {isOwner&&!closed&&<Button icon={Plus} onClick={()=>setModal({type:'invite'})}>Invite</Button>}
        </>}
        <div className="call-menu-wrap"><button className={'btn room-call-button '+(chatOpen?'messages-active':'')} aria-expanded={sid?chatOpen:chatPicker} aria-label="Messages" onClick={()=>sid?setChatOpen(!chatOpen):setChatPicker(!chatPicker)}><MessageSquare size={18}/><span className="hide-small">Messages</span>{unread>0&&!chatOpen&&<span className="unread-count">{unread}</span>}</button>{chatPicker&&!sid&&<div className="call-menu message-picker"><h3>Messages</h3>{spaces.length?spaces.map(p=><button key={p.id} onClick={()=>openChat(p.id)}><MessageSquare size={16}/>{p.name}{projectStatus(p)!=='active'&&<Archive size={13}/>}<ChevronRight size={15}/></button>):<small>No project conversations yet.</small>}</div>}</div></div>
      </header>
      {!sid?(nav==='account-security'?<AccountSecurity user={user} api={api} onUser={setUser} toast={toast} onLogout={logout}/>:!account?<div className="no-workspace"><LoaderCircle className="spin"/><p>Loading Dashboard…</p><Button kind="secondary" onClick={()=>refreshSpaces()}>Refresh</Button></div>:nav==='projects'?<AccountProjects account={account} onOpen={switchSpace} onCreate={()=>setModal({type:'create'})} onJoin={()=>setModal({type:'join'})}/>:nav==='account-tasks'?<AccountTasks account={account} onOpenTask={openTask}/>:nav==='requests'?<AccountRequests account={account} onRequest={requestAction}/>:<AccountDashboard user={user} account={account} onNavigate={home} onCreate={()=>setModal({type:'create'})} onJoin={()=>setModal({type:'join'})}/>):loading||!space?<div className="no-workspace"><LoaderCircle className="spin"/><p>Loading Workspace…</p></div>:
      <div className={'workspace-body refreshed-body '+(showMembers?'with-members':'')}>
        <main className="content refreshed-content">
          {closed&&<div className="closed-project-notice"><Archive size={20}/><div><b>{titleCase(projectStatus(space))} Project · Read-only</b><p>{space.closureReason?space.closureReason+' · ':''}Records are retained. Collaboration and changes are disabled.</p></div>{isOwner&&<Button kind="secondary" icon={Settings} onClick={()=>setModal({type:'settings'})}>Manage</Button>}</div>}
          {nav==='overview'&&<Overview space={space} user={user} members={members} tasks={tasks} files={files} navigate={navigate} openMembers={()=>setShowMembers(true)} onNew={newTask} onEdit={task=>setModal({type:'task',task})} readOnly={closed}/>}
          {nav==='tasks'&&<TaskBoard tasks={tasks} user={user} members={members} member={member} scope={taskScope} setScope={setTaskScope} search={search} setSearch={setSearch} onNew={newTask} onEdit={task=>setModal({type:'task',task})} onMove={(task,status)=>mutate('/spaces/'+sid+'/tasks/'+task.id,'PATCH',{status}).catch(()=>{})} readOnly={closed}/>}
          {nav==='files'&&<SecureFiles key={sid} files={files} member={member} space={space} user={user} api={api} mutate={mutate} toast={toast}/>}
          {nav==='security'&&isOwner&&<SecurityCenter key={sid} space={space} revision={data} api={api} mutate={mutate} toast={toast} member={member}/>}
          {nav==='security'&&!isOwner&&<Empty icon={ShieldCheck} title="Owner Access Required" description="This security dashboard is restricted to the workspace owner."/>}
        </main>
        {showMembers&&<><button className="members-shade" aria-label="Close Team Members" onClick={()=>setShowMembers(false)}/><aside className="members-panel expanded refreshed-members">
          <div className="members-heading"><div><h3>Team Members</h3><p>{present.length} in room · {members.length} total</p></div><button className="icon-btn close-members" onClick={()=>setShowMembers(false)} aria-label="Collapse Team Members"><PanelRightClose size={19}/></button></div>
          <div className="member-list">{[...members].sort((a,b)=>Number(b.present)-Number(a.present)).map(m=><div className="member-row" key={m.id}><Avatar user={m} online={m.present}/><div className="member-info"><b>{m.name}{m.id===user.id&&' (You)'}</b><small>{m.role} · {m.present?'In Room':m.online?'Elsewhere':'Offline'}</small></div>{m.id!==user.id&&<div className="member-calls"><button className="icon-btn" title={'Audio Call '+m.name} disabled={closed||!m.present||!!calls.call} onClick={()=>calls.start(m.id,sid,'audio',false,space.name)}><Phone size={16}/></button><button className="icon-btn" title={'Video Call '+m.name} disabled={closed||!m.present||!!calls.call} onClick={()=>calls.start(m.id,sid,'video',false,space.name)}><Video size={17}/></button>{isOwner&&<button className="icon-btn remove-member-icon" title={'Remove '+m.name} aria-label={'Remove '+m.name} onClick={()=>removeMember(m)}><UserMinus size={17}/></button>}</div>}</div>)}</div>
        </aside></>}
        <ChatDock key={sid} space={space} messages={messages} user={user} member={member} open={chatOpen} setOpen={setChatOpen} setUnread={setUnread} roomOthers={roomOthers} calls={calls} groupCall={groupCall} connected={connected} readOnly={closed} onSend={body=>mutate('/spaces/'+sid+'/messages','POST',{body})}/>
      </div>}
    </div>
    {modal?.type==='settings'&&space&&isOwner?<WorkspaceSettings key={sid} space={space} user={user} members={members} removeMember={removeMember} mutate={mutate} close={()=>setModal(null)} toast={toast}/>:modal&&modal.type!=='settings'&&<WorkspaceModal modal={modal} close={()=>setModal(null)} data={activeData} user={user} members={members} copyInvite={copyInvite} mutate={mutate} refreshSpaces={refreshSpaces} onOpen={switchSpace} setNav={setNav} toast={toast}/>}
    <CallModal callApi={calls} user={user}/>
    {toastMessage&&<div className="toast" role="status"><span><Check size={17}/></span>{toastMessage}<button className="icon-btn" aria-label="Dismiss" onClick={()=>setToastMessage('')}><X size={17}/></button></div>}
  </div>
}

function ProgressCard({title,subtitle,tasks,kind,onView}){
  const n=counts(tasks),pct=percent(n.done,n.total);
  return <section className={'card focus-card '+kind}>
    <div className="focus-heading"><div><h2>{title}</h2></div><span className="focus-icon">{kind==='personal'?<UserRound size={21}/>:<Users size={21}/>}</span></div>
    {kind==='team'?<div className="project-chart"><div className="chart-total"><b>{n.done}/{n.total}</b><span>Completed · {pct}%</span></div><div className="project-bars" role="img" aria-label={n.todo+' to do, '+n.doing+' in progress, '+n.done+' done'}>{STATUS.map(([k,l])=><div className="project-bar-row" key={k}><span>{l}</span><div className="project-bar-track"><i className={k} style={{width:(n.total?n[k]/n.total*100:0)+'%'}}/></div><b>{n[k]}</b></div>)}</div></div>:<div className="focus-main"><div className="progress-ring" role="img" aria-label={n.total?pct+' percent complete':'No tasks yet'} style={{'--progress':pct+'%'}}><div><strong>{n.total?pct+'%':'—'}</strong><small>{n.total?'Complete':'No Tasks'}</small></div></div><div className="focus-details"><strong>{n.done}<span> / {n.total}</span></strong><p>Tasks Completed</p>{STATUS.map(([k,l])=><div className="focus-status" key={k}><span className={'status-dot '+k}/><span>{l}</span><b>{n[k]}</b></div>)}</div></div>}
    {kind==='personal'&&<div className="stacked-progress" role="img" aria-label={n.todo+' to do, '+n.doing+' in progress, '+n.done+' done'}>{STATUS.map(([k])=>n[k]>0&&<i key={k} className={k} style={{flex:n[k]}}/>)}</div>}
    <button className="focus-link" onClick={onView}>View {kind==='personal'?'My':'Team'} Tasks <ArrowRight size={15}/></button>
  </section>
}
export function Overview({space,user,members,tasks,files,navigate,openMembers,onNew,onEdit,readOnly}){
  const mine=taskScope(tasks,user.id),n=counts(mine),present=members.filter(m=>m.present).length,upcoming=activeAssignedTasks(tasks,user.id);
  return <>
    <div className="dashboard-welcome"><div><span className="welcome-context">{space.name}</span><h1>Hello, <span className="welcome-name">{titleCase(user.name.split(/\s+/)[0])}</span>!</h1>{space.description&&<p>{space.description}</p>}</div>{!readOnly&&<button className="btn welcome-button" onClick={onNew}><Plus size={17}/> New Task</button>}</div>
    <div className="compact-metrics">{[[CheckSquare,'My Tasks',n.total,()=>navigate('tasks','mine'),'lavender'],[CheckCircle2,'My Completed',n.done,()=>navigate('tasks','mine'),'mint'],[FolderOpen,'Shared Files',files.length,()=>navigate('files'),'peach'],[Users,'Members in Room',present,openMembers,'sky']].map(([Icon,label,value,action,theme])=><button className={'metric-card '+theme} key={label} onClick={action}><div className="metric-top"><span className="metric-icon"><Icon size={18}/></span><ArrowUpRight size={15}/></div><span className="metric-label">{label}</span><strong>{value}</strong></button>)}</div>
    <div className="section-heading"><h2>Progress Overview</h2></div>
    <div className="progress-overview"><ProgressCard title="Personal Progress" subtitle="Tasks Assigned to You" tasks={mine} kind="personal" onView={()=>navigate('tasks','mine')}/><ProgressCard title="Project Progress" subtitle="All Workspace Tasks" tasks={tasks} kind="team" onView={()=>navigate('tasks','team')}/></div>
    <section className="card personal-task-list"><div className="active-task-heading"><h2>My Active Tasks</h2></div><div className="active-board-link"><button className="text-link" onClick={()=>navigate('tasks','mine')}>View Board <ArrowRight size={16}/></button></div>
      {upcoming.length?upcoming.map(t=><button className="dashboard-task" key={t.id} onClick={()=>onEdit(t)}><span className={'task-status-icon '+t.status}>{t.status==='doing'?<Clock size={17}/>:<CheckSquare size={17}/>}</span><span className="dashboard-task-title"><b>{t.title}</b><small>{t.dueDate?'Due '+dateLabel(t.dueDate):'No Due Date'}</small></span><span className={'status-tag '+t.status}>{STATUS.find(s=>s[0]===t.status)?.[1]}</span><ChevronRight size={16}/></button>):<Empty icon={CheckCircle2} title="No Active Tasks"/>}
    </section>
  </>
}

function ChatDock({space,messages,user,member,onSend,open,setOpen,setUnread,roomOthers,calls,groupCall,connected,readOnly}){
  const [body,setBody]=useState(''),[busy,setBusy]=useState(false),[selected,setSelected]=useState('');
  const scroll=useRef(null),last=useRef(messages.at(-1)?.id||null);
  useEffect(()=>{const latest=messages.at(-1)?.id||null;if(latest===last.current)return;const index=messages.findIndex(m=>m.id===last.current);const fresh=(last.current&&index<0?messages.slice(-1):messages.slice(index+1)).filter(m=>m.userId!==user.id);last.current=latest;if(!open)setUnread(n=>n+fresh.length);},[messages,open,user.id]);
  useEffect(()=>{if(open&&scroll.current){scroll.current.scrollTop=scroll.current.scrollHeight;setUnread(0)}},[messages,open]);
  async function send(e){e.preventDefault();if(!body.trim()||busy)return;setBusy(true);try{await onSend(body);setBody('')}catch{}finally{setBusy(false)}}
  if(!open)return null;
  const canCall=!readOnly&&connected&&!calls.call,chosen=roomOthers.find(m=>m.id===selected);
  return <aside className="chat-dock open top-chat" aria-label="Workspace Messages">
    <div className="dock-header"><span className="dock-icon"><MessageSquare size={20}/></span><div><strong>{space.name}</strong><small>Workspace Chat</small></div><button className="chat-header-icon" title="Group Audio Call" aria-label="Group Audio Call" disabled={!canCall||!roomOthers.length} onClick={()=>groupCall('audio')}><Phone size={19}/></button><button className="chat-header-icon" title="Group Video Call" aria-label="Group Video Call" disabled={!canCall||!roomOthers.length} onClick={()=>groupCall('video')}><Video size={20}/></button><button className="chat-header-icon" title="Minimize Messages" aria-label="Minimize Messages" onClick={()=>setOpen(false)}><Minimize2 size={18}/></button></div>
    {!readOnly&&<div className="direct-call-row"><select aria-label="Select member for direct call" value={chosen?selected:''} onChange={e=>setSelected(e.target.value)}><option value="">Call a Member</option>{roomOthers.map(m=><option key={m.id} value={m.id}>{m.name}</option>)}</select><button className="icon-btn" title="Direct Audio Call" aria-label="Direct Audio Call" disabled={!canCall||!chosen} onClick={()=>calls.start(selected,space.id,'audio',false,space.name)}><Phone size={17}/></button><button className="icon-btn" title="Direct Video Call" aria-label="Direct Video Call" disabled={!canCall||!chosen} onClick={()=>calls.start(selected,space.id,'video',false,space.name)}><Video size={18}/></button></div>}
    <div className="dock-messages" ref={scroll} role="log" aria-label="Team Messages">{!messages.length&&<div className="dock-empty"><MessageSquare size={27}/><h3>No Messages Yet</h3></div>}{messages.map((m,i)=>{const own=m.userId===user.id,showDate=i===0||dateLabel(m.createdAt)!==dateLabel(messages[i-1].createdAt);return <React.Fragment key={m.id}>{showDate&&<div className="date-divider"><span/>{dateLabel(m.createdAt)}<span/></div>}<div className={'dock-message '+(own?'own':'')}>{!own&&<Avatar user={member(m.userId)} size={27}/>}<div><div className="dock-meta">{own?'You':member(m.userId)?.name||'Former Member'} <time>{timeLabel(m.createdAt)}</time></div><div className="dock-bubble">{m.body}</div></div></div></React.Fragment>})}</div>{readOnly?<div className="chat-archive-note"><Archive size={15}/> Closed Project · Read-only</div>:<form className="dock-composer" onSubmit={send}><input value={body} onChange={e=>setBody(e.target.value)} maxLength={3000} placeholder="Write a message…" aria-label="Message"/><button className="btn primary" disabled={busy||!body.trim()} title="Send Message" aria-label="Send"><Send size={18}/></button></form>}
  </aside>
}
export function TaskBoard({tasks,user,members,member,scope,setScope,search,setSearch,onNew,onEdit,onMove,readOnly}){
  const scoped=taskScope(tasks,user.id,scope);
  const visible=searchTasks(scoped,search);
  const n=counts(scoped);
  return <><div className="page-heading refresh-heading"><div><h1>Task Board</h1></div>{!readOnly&&<Button icon={Plus} onClick={onNew}>New Task</Button>}</div>
    <div className="task-board-summary card"><div className="board-scope" role="group" aria-label="Task View"><button aria-pressed={scope==='mine'} className={scope==='mine'?'active':''} onClick={()=>{setScope('mine');setSearch('')}}><UserRound size={17}/> My Tasks</button><button aria-pressed={scope==='team'} className={scope==='team'?'active':''} onClick={()=>{setScope('team');setSearch('')}}><Users size={17}/> Team Tasks</button></div><div className="board-progress"><div><b>{scope==='mine'?'Personal Progress':'Team Progress'}</b><span>{n.done}/{n.total} Completed {n.total?'· '+percent(n.done,n.total)+'%':''}</span></div><div className="stacked-progress">{STATUS.map(([k])=>n[k]>0&&<i className={k} key={k} style={{flex:n[k]}}/>)}</div></div></div>
    {scope==='team'&&<section className="card team-breakdown"><h2>Progress by Member</h2><div className="team-progress-grid">{members.map(m=>{const c=counts(tasks.filter(t=>t.assigneeId===m.id));return <div className="member-progress" key={m.id}><Avatar user={m} size={30}/><div><b>{m.name}</b><div className="mini-progress"><i style={{width:percent(c.done,c.total)+'%'}}/></div></div><span>{c.done}/{c.total}</span></div>})}</div>{tasks.some(t=>!t.assigneeId||!members.some(m=>m.id===t.assigneeId))&&<p className="muted">{tasks.filter(t=>!t.assigneeId).length} unassigned and {tasks.filter(t=>t.assigneeId&&!members.some(m=>m.id===t.assigneeId)).length} former-member task(s) are also included in Team Progress.</p>}</section>}
    <div className="board-toolbar"><div className="search"><Search size={17}/><input aria-label="Search Tasks" placeholder="Search tasks" value={search} onChange={e=>setSearch(e.target.value)}/></div><span>{visible.length} task{visible.length!==1?'s':''}</span></div>
    <div className="kanban">{STATUS.map(([key,label])=><section className={'kanban-column lane-'+key} key={key} onDragOver={e=>e.preventDefault()} onDrop={e=>{e.preventDefault();const t=visible.find(t=>t.id===e.dataTransfer.getData('text/plain'));if(t&&!readOnly)onMove(t,key)}}><div className="column-title"><span className={'status-dot '+key}/><b>{label}</b><span className="count">{visible.filter(t=>t.status===key).length}</span></div>{visible.filter(t=>t.status===key).map(t=><article className="task-card" draggable={!readOnly} onDragStart={e=>e.dataTransfer.setData('text/plain',t.id)} key={t.id}><div className="task-card-top"><span className={'status-tag '+key}>{label}</span><button className="icon-btn" aria-label={(readOnly?'View ':'Edit ')+t.title} onClick={()=>onEdit(t)}><MoreHorizontal size={19}/></button></div><button className="task-title" onClick={()=>onEdit(t)}>{t.title}</button>{t.description&&<p>{t.description}</p>}<div className="task-card-bottom">{t.assigneeId?<div className="task-assignee"><Avatar user={member(t.assigneeId)} size={28}/><span>{member(t.assigneeId)?.name.split(' ')[0]||'Former Member'}</span></div>:<span className="muted">Unassigned</span>}{t.dueDate&&<span className="due"><CalendarDays size={14}/>{t.dueDate}</span>}</div>{!readOnly&&<select className="move-select" aria-label={'Move '+t.title} value={t.status} onChange={e=>onMove(t,e.target.value)}>{STATUS.map(([v,l])=><option key={v} value={v}>{l}</option>)}</select>}</article>)}{!visible.some(t=>t.status===key)&&<div className="column-empty"><span className="lane-empty-icon" aria-hidden="true">{key==='todo'?<CheckSquare size={19}/>:key==='doing'?<Clock size={19}/>:<CheckCircle2 size={19}/>}</span><span>No Tasks</span></div>}</section>)}</div>
  </>
}
function WorkspaceSettings({space,user,members,removeMember,mutate,close,toast}){
 const [name,setName]=useState(space.name),[description,setDescription]=useState(space.description||''),[reason,setReason]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const closed=projectStatus(space)!=='active',prefix='/spaces/'+space.id;
 async function act(fn,message){if(busy)return;setBusy(true);setError('');try{await fn();toast(message);}catch(e){setError(e.message)}finally{setBusy(false)}}
 async function changeStatus(status){const verb=status==='active'?'Reopen':status==='completed'?'Complete':'Terminate';const detail=status==='active'?'Collaboration will resume and a fresh invitation code will be issued.':'Calls and collaboration will stop, pending join requests will close, and project records will remain read-only.';if(!confirm(verb+' '+space.name+'? '+detail))return;await act(()=>mutate(prefix+'/status','PATCH',{status,reason}),status==='active'?'Project reopened.':'Project '+status+'.');}
 return <Modal title="Workspace Settings" subtitle={space.name} onClose={close}><div className="settings-stack">
 <section className="settings-section"><div className="settings-section-heading"><h3>Project Details</h3><ProjectStatus status={projectStatus(space)}/></div>{closed?<p className="muted">{space.closureReason||'Project records are archived.'}{space.closedAt?' Closed '+dateLabel(space.closedAt)+'.':''}</p>:<form className="modal-form" onSubmit={e=>{e.preventDefault();act(()=>mutate(prefix,'PATCH',{name,description}),'Workspace updated.')}}><label>Workspace Name<input required maxLength={60} value={name} onChange={e=>setName(e.target.value)}/></label><label>Description<textarea maxLength={250} rows={3} value={description} onChange={e=>setDescription(e.target.value)}/></label><div className="settings-actions"><Button disabled={busy} type="submit">Save Details</Button><Button type="button" kind="secondary" disabled={busy} onClick={()=>{if(confirm('Generate a new invitation code? The old code will stop working.'))act(()=>mutate(prefix,'PATCH',{rotateCode:true}),'Invitation code updated.')}}>Rotate Invite Code</Button></div></form>}</section>
 <section className="settings-section"><div className="settings-section-heading"><h3>Team Members</h3><span className="quiet-count">{members.length}</span></div><div className="settings-members">{members.map(m=><div key={m.id}><Avatar user={m} size={34}/><span><b>{m.name}</b><small>{m.role}</small></span>{m.id!==user.id&&<Button kind="secondary" type="button" icon={UserMinus} disabled={busy} onClick={()=>removeMember(m)}>Remove</Button>}</div>)}</div></section>
 <section className="settings-section lifecycle-section"><div className="settings-section-heading"><h3>Project Lifecycle</h3></div><p>{closed?'Reopen this project to resume collaboration. Previous join requests remain closed.':'Closing this project keeps its files, tasks, messages and audit history. Members can view retained records, but cannot collaborate or change content.'}</p>{closed?<Button kind="secondary" icon={RotateCcw} disabled={busy} onClick={()=>changeStatus('active')}>Reopen Project</Button>:<><label>Closing Note (Optional)<textarea maxLength={250} value={reason} onChange={e=>setReason(e.target.value)} placeholder="Reason or completion summary" rows={2}/></label><div className="settings-actions"><Button kind="secondary" icon={CheckCircle2} disabled={busy} onClick={()=>changeStatus('completed')}>Mark Completed</Button><Button kind="danger" icon={Flag} disabled={busy} onClick={()=>changeStatus('terminated')}>Terminate Project</Button></div></>}</section>
 {error&&<div className="error" role="alert">{error}</div>}<div className="modal-actions"><Button kind="secondary" onClick={close}>Done</Button></div></div></Modal>;
}
function WorkspaceModal({modal,close,data,user,members,copyInvite,mutate,refreshSpaces,onOpen,setNav,toast}){
 const t=modal.task, s=data?.space, type=modal.type;
 const [name,setName]=useState(type==='settings'?s?.name||'':t?.title||''),[description,setDescription]=useState(type==='settings'?s?.description||'':t?.description||''),[code,setCode]=useState(''),[status,setStatus]=useState(t?.status||'todo'),[assignee,setAssignee]=useState(t?t.assigneeId||'':modal.assigneeId||''),[due,setDue]=useState(t?.dueDate||''),[busy,setBusy]=useState(false),[error,setError]=useState('');
 async function submit(e){e.preventDefault();setBusy(true);setError('');try{
  if(type==='create'||type==='join'){const r=await api(type==='create'?'/spaces':'/spaces/join','POST',type==='create'?{name,description}:{code});if(r.space){onOpen(r.space.id);setNav('overview');}await refreshSpaces(r.space?.id);toast(type==='create'?'Workspace created.':r.status==='pending'?'Join request sent. Awaiting approval.':'Workspace opened.');}
  if(type==='task'){await mutate('/spaces/'+s.id+'/tasks'+(t?'/'+t.id:''),t?'PATCH':'POST',{title:name,description,status,assigneeId:assignee,dueDate:due});toast(t?'Task updated.':'Task created.');}
  if(type==='settings'){await mutate('/spaces/'+s.id,'PATCH',{name,description});toast('Workspace updated.');}
  close();}catch(e){setError(e.message)}finally{setBusy(false)}}
 if(type==='task'&&t&&s&&projectStatus(s)!=='active')return <Modal title={t.title} subtitle="Closed Project · Read-only" onClose={close}><div className="read-task-detail"><span className={'status-tag '+t.status}>{STATUS.find(([v])=>v===t.status)?.[1]}</span><p>{t.description||'No description.'}</p><dl><dt>Assigned To</dt><dd>{members.find(m=>m.id===t.assigneeId)?.name||(t.assigneeId?'Former Member':'Unassigned')}</dd><dt>Due Date</dt><dd>{t.dueDate?dateLabel(t.dueDate):'No due date'}</dd></dl></div><div className="modal-actions"><Button kind="secondary" onClick={close}>Close</Button></div></Modal>;
 if(type==='invite'&&(!s||projectStatus(s)!=='active'))return <Modal title="Invitation Unavailable" onClose={close}><p>This project is closed. Invitations are disabled.</p></Modal>;
 const titles={create:'Create Workspace',join:'Join a Workspace',invite:'Invite Teammates',task:t?'Edit Task':'Create Task',settings:'Workspace Settings'};
 return <Modal title={titles[type]} subtitle={{create:'A shared home for your team.',join:'Enter the code shared by your teammate.',invite:'A current member must approve each join request.',task:'Organize and assign project work.',settings:'Manage your workspace details.'}[type]} onClose={close}>
 {type==='invite'?<><div className="large-invite"><span>{s.inviteCode}</span><Button kind="secondary" icon={Copy} onClick={copyInvite}>Copy Code</Button></div><p className="muted">Share your CollabSpace website address and this invitation code with your team.</p><div className="modal-actions"><Button onClick={close}>Done</Button></div></>:<form onSubmit={submit} className="modal-form">
 {type==='join'?<label>Invitation Code<input required value={code} onChange={e=>setCode(e.target.value.toUpperCase())} placeholder="A1B2C3D4E5F6" maxLength={20}/></label>:<><label>{type==='task'?'Task Title':'Workspace Name'}<input required value={name} maxLength={type==='task'?100:60} onChange={e=>setName(e.target.value)} placeholder={type==='task'?'Review project requirements':'Project team'}/></label><label>Description<textarea value={description} onChange={e=>setDescription(e.target.value)} maxLength={type==='task'?500:250} placeholder="Add details…" rows={3}/></label></>}
 {type==='task'&&<><div className="form-grid"><label>Status<select value={status} onChange={e=>setStatus(e.target.value)}>{STATUS.map(([v,l])=><option key={v} value={v}>{l}</option>)}</select></label><label>Assign To<select value={assignee} onChange={e=>setAssignee(e.target.value)}><option value="">Unassigned</option>{assignee&&!members.some(m=>m.id===assignee)&&<option value={assignee}>Former Member</option>}{members.map(m=><option key={m.id} value={m.id}>{m.name}</option>)}</select></label></div><label>Due Date<input type="date" value={due} onChange={e=>setDue(e.target.value)}/></label></>}
 {type==='settings'&&<div className="member-management"><h3>Member Access</h3><p>Revoking a member also rotates the invitation code.</p>{members.filter(m=>m.id!==user.id).map(m=><div key={m.id}><Avatar user={m} size={30}/><span>{m.name}</span><Button type="button" kind="secondary" icon={UserMinus} onClick={async()=>{if(confirm('Remove '+m.name+' from this workspace?'))try{await mutate('/spaces/'+s.id+'/members/'+m.id,'DELETE');toast('Access revoked and invitation code rotated.');close()}catch{}}}>Remove</Button></div>)}</div>}
 {type==='settings'&&<Button type="button" kind="secondary" onClick={async()=>{if(confirm('Generate a new invitation code? The old code will stop working.'))try{await mutate('/spaces/'+s.id,'PATCH',{rotateCode:true});toast('Invitation code updated.');close()}catch{}}}>Regenerate Invitation Code</Button>}
 {error&&<div className="error">{error}</div>}<div className="modal-actions">{t&&(t.createdBy===user.id||s.ownerId===user.id)&&<Button type="button" kind="danger" icon={Trash2} onClick={async()=>{if(confirm('Delete this task?'))try{await mutate('/spaces/'+s.id+'/tasks/'+t.id,'DELETE');close()}catch{}}}>Delete</Button>}<div className="spacer"/><Button type="button" kind="secondary" onClick={close}>Cancel</Button><Button disabled={busy}>{busy?'Saving…':type==='join'?'Request to Join':type==='create'?'Create Workspace':'Save'}</Button></div></form>}
 </Modal>
}
if(typeof document!=='undefined'){createRoot(document.getElementById('root')).render(<App/>);}
