import {createDemo} from '../lib/demo';
import {Operations} from './Operations';
import {ServiceMap} from './ServiceMap';
import '../workspace.css';
import {tokens,lightTokens} from '../styles/tokens';
import {needsAttention} from '../lib/plain';
import {Overview} from './Overview';
import {WorldDock} from './WorldDock';
import {Toolbar} from './Toolbar';
import React, {useCallback, useEffect, useMemo, useLayoutEffect, useRef, useState} from 'react';
import {createApiClient, pollErrorMessage} from '../lib/api';
import {addConnection, readConnections, removeConnection} from '../lib/connections';
import {mergeIncidents} from '../lib/incidents';
import {createPoller} from '../lib/poller';
import {ConnectForm} from './ConnectForm';
import {DetailPanel} from './DetailPanel';
import {Sidebar} from './Sidebar';
import {Notice} from './Notice';
import {Priority, QuarterMark} from './Priority';
import {priorities, priorityFilter} from '../lib/priority';
import {IncidentList} from './IncidentList';
import {GettingStarted} from './GettingStarted';
import {Stats} from './Stats';
const WorldView = React.lazy(() => import('./WorldView').then(m=>({default:m.WorldView})));

// Each project backs off independently so an unreachable endpoint cannot stall another island.
function ProjectSync({client, id, onRows, onError}) {
  useEffect(() => {
    let live = true;
    const refresh = async () => {
      const rows = await client.fetchAllIncidents();
      if (live) onRows(id, rows);
    };
    const poller = createPoller(refresh, {immediate: true,
      onError: (error, delay) => onError(id, pollErrorMessage(error, delay))});
    const unsubscribe = client.subscribe?.(poller.refresh);
    return () => { live = false; poller.stop(); unsubscribe?.(); };
  }, [client, id, onRows, onError]);
  return null;
}

export function App(props) {
  const [demo,setDemo] = useState(location.hash==='#demo');
  useEffect(()=>{
    function route(){setDemo(location.hash==='#demo');}
    window.addEventListener('hashchange',route);
    return ()=>window.removeEventListener('hashchange',route);
  },[]);
  function switchMode(){
    history.replaceState(history.state,'',location.pathname+location.search+(demo?'':'#demo'));
    setDemo(!demo);
  }
  return <Workspace key={String(demo)} {...props} demo={demo} switchMode={switchMode}/>;
}

function Workspace({makeClient=createApiClient,createRenderer,initialView='world',demo,switchMode,accountCallback=false}) {
  const [trial,setTrial]=useState(()=>demo?createDemo():null);
  const [connections,setConnections]=useState(()=>demo?[{id:'demo',label:'Storefront demo'}]:readConnections());
  const [projects, setProjects] = useState({});
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const clock = setInterval(() => setNow(Date.now()), 15000);
    return () => clearInterval(clock);
  }, []);
  const [settings, setSettings] = useState(accountCallback && !demo);
  const [view, setView] = useState(demo?'world':initialView), [unavailable, setUnavailable] = useState(false);
  const [active, setActive] = useState(() => new Set(priorities));
  const [selected, setSelected] = useState(null), [detailState, setDetailState] = useState(null);
  const detailRequest = useRef(null);
  const clients = useMemo(() => new Map(connections.map(c => [c.id, trial??makeClient(c)])), [connections, makeClient,trial]);
  const islands = useMemo(() => connections.map(({id, label}) => ({id, label, incidents: projects[id]?.rows ?? []})), [connections, projects]);
  const empty = islands.filter(p => projects[p.id]?.loaded && !p.incidents.length);
  const loading = islands.filter(p => !projects[p.id]?.loaded && !projects[p.id]?.error);
  const first = !connections.length;
  const visible = islands.flatMap(p => p.incidents.filter(i => active.has(priorityFilter(i))));
  const updated = Math.max(0, ...islands.map(p => projects[p.id]?.updated ?? 0));
  const attention = updated ? {now, updated, rows: islands.flatMap(p =>
    p.incidents.filter(i => active.has(priorityFilter(i))).map(i => ({...i, projectId:p.id, label:p.label,
      fresh:projects[p.id]?.fresh?.has(i.id)})))} : null;
  const detail = selected === detailState?.selection ? detailState?.data ?? null : null;
  const model = useMemo(() => ({islands, selection: selected, detail}), [islands, selected, detail]);
  const onRows = useCallback((id, rows) => {
    const updated = Date.now();
    setNow(updated);
    setProjects(prev => {
      const previous = prev[id];
      const merged = mergeIncidents(previous?.rows ?? [], rows);
      const fresh = new Set(previous?.fresh);
      if (previous?.loaded) for (const added of merged.added) fresh.add(added);
      for (const removed of merged.removed) fresh.delete(removed);
      return {...prev, [id]: {rows:merged.incidents, loaded:true, updated, fresh}};
    });
  }, []);
  const onError = useCallback((id, error) => {
    setProjects(prev => ({...prev, [id]: {...prev[id], error, failedAt: Date.now()}}));
  }, []);
  useEffect(() => {
    const client = selected && clients.get(selected.projectId);
    if (!client) return;
    let live = true, sequence = 0;
    function showError(message) {
      setDetailState(prev => ({
        selection: selected, data: prev?.selection === selected ? prev.data : null, error: message, failedAt: Date.now(),
      }));
    }
    async function refresh(polling = false) {
      const version = ++sequence;
      try {
        const data = await client.getIncident(selected.id);
        if (!live || sequence !== version) return;
        setDetailState({selection: selected, data});
        setProjects(prev => {
          const p = prev[selected.projectId];
          if (!p?.rows) return prev;
          const rows = p.rows.map(row => row.id === data.id ? {
            ...row, status: data.status, eventCount: data.eventCount, lastSeen: data.lastSeen, message: data.message,
          } : row);
          return {...prev, [selected.projectId]: {...p, rows: mergeIncidents(p.rows, rows).incidents}};
        });
      } catch (error) {
        if (!live || version !== sequence) return;
        if (!polling) showError(error.message);
        throw error;
      }
    }
    const poller = createPoller(() => refresh(true), {immediate: true,
      onError: (error, delay) => showError(pollErrorMessage(error, delay))});
    detailRequest.current = {selection: selected, refresh};
    return () => { live = false; poller.stop(); detailRequest.current = null; };
  }, [selected, clients]);
  const choose = value => {
    setExpanded(false);
    setSettings(false);
    setSelected(value);
    if (value) setProjects(prev => {
      const project = prev[value.projectId];
      if (!project?.fresh?.has(value.id)) return prev;
      const fresh = new Set(project.fresh);
      fresh.delete(value.id);
      return {...prev, [value.projectId]: {...project, fresh}};
    });
  };
  const disconnect = id => {
    setConnections(removeConnection(id));
    if (selected?.projectId === id) setSelected(null);
    setProjects(prev => { const next = {...prev}; delete next[id]; return next; });
  };
  const closeDetail = () => setSelected(null);
  useEffect(() => {
    if (!settings && !selected) return;
    const esc = e => { if (e.key === 'Escape' && !document.querySelector('dialog[open]')) { setSettings(false); setSelected(null); } };
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, [settings, selected]);
  const showForm = !demo && (!connections.length || settings);
  const [compact, setCompact] = useState(() => window.innerWidth < 720);
  useEffect(() => {
    const resize = () => setCompact(window.innerWidth < 720);
    window.addEventListener('resize', resize);
    return () => window.removeEventListener('resize', resize);
  }, []);
  const [light,setLight]=useState(()=>{
    try { return localStorage.getItem('incident-theme')==='light'; } catch { return false; }
  });
  useLayoutEffect(()=>{
    const root=document.documentElement;
    for(const [name,value] of Object.entries(light?lightTokens:tokens)) root.style.setProperty('--'+name,value);
    root.style.colorScheme=light?'light':'dark';
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content',(light?lightTokens:tokens).butter);
  },[light]);
  function toggle(){
    try { localStorage.setItem('incident-theme',light?'dark':'light'); } catch { /* Session-only theme */ }
    setLight(!light);
  }
  const [collapsed,setCollapsed]=useState(false);
  const rows=useMemo(()=>{
    const all=islands.flatMap(p=>p.incidents.map(r=>({...r,label:p.label,projectId:p.id,fresh:projects[p.id]?.fresh?.has(r.id)})));
    return [...needsAttention(all,all.length),...all.filter(r=>r.status==='resolved').sort((a,b)=>Date.parse(b.lastSeen)-Date.parse(a.lastSeen))];
  },[islands,projects]);
  const camera=useRef(null);
  const [labels,setLabels]=useState(true);
  const [expanded,setExpanded]=useState(false);
  const immersive=view==='world' && islands.some(p=>p.incidents.length);
  useEffect(()=>{
    if(!immersive || selected || settings) setExpanded(false);
  },[immersive,selected,settings]);
  useEffect(()=>{
    if(view!=='world' && location.hash==='#world')
      history.replaceState(history.state,'',location.pathname+location.search);
    function openWorld(){if(location.hash==='#world' && !unavailable) setView('world');}
    window.addEventListener('hashchange',openWorld);
    return ()=>window.removeEventListener('hashchange',openWorld);
  },[view,unavailable]);
  const home=view==='overview'||view==='analytics';
  function go(next){
    if(next==='world' && unavailable)next='map';
    if(next!==view) {
      if(next==='map'||next==='monitor')choose(null);
      setView(next);
      if(home||next==='overview'||next==='analytics') choose(null);
      if(window.scrollY) window.scrollTo({top:0,behavior:'instant'});
    }
  }
  function inspect(row) {
    go('list');
    setActive(new Set(priorities));
    choose({id:row.id,projectId:row.projectId});
  }
  function configure(){if(demo){switchMode();return;} go('list');setSelected(null);setSettings(true);}
  function restart(){choose(null);setTrial(createDemo());setView('world');setActive(new Set(priorities));}
  const inspector=selected&&clients.get(selected.projectId);
  return <>
    <Toolbar {...{view,go,light,rows,now,inspect,detail,first,unavailable,configure,toggle,demo,switchMode,restart,inspector}}/>
      {connections.map(c => <ProjectSync key={c.id} id={c.id} client={clients.get(c.id)} onRows={onRows} onError={onError}/>)}
    {view==='map'?<ServiceMap {...{islands,inspect,go,demo,unavailable,switchMode,light}}/>:
     view==='monitor'?<Operations {...{connections,clients,go,rows,inspect,demo,switchMode}}/>:
     home?<Overview {...{rows,islands,now,inspect,go,light,configure,switchMode,demo}} analytics={view==='analytics'}
      loading={loading.length>0} errors={islands.some(p=>projects[p.id]?.error)}/>:
    <div className={'dashboard'+(immersive?' city-view'+(expanded?' expanded-world':''):(collapsed&&!compact?' collapsed':''))}>
    {!immersive&&!compact&&<button className="rail-switch" aria-label={collapsed?'Show sidebar':'Hide sidebar'}
      aria-expanded={!collapsed} onClick={()=>setCollapsed(!collapsed)}>{collapsed?'›':'‹'}</button>}
    {!immersive&&<Sidebar attention={attention} islands={islands} active={active} onFilter={setActive} selected={selected} onSelect={choose}
      compact={compact} view={view} onView={go} unavailable={unavailable} settings={showForm}
      onSettings={() => demo ? switchMode() : setSettings(s => !s)}/>}
    <main className={first ? 'first-run' : undefined}><header className="page-head">
      <h1>{first ? 'Get started' : view === 'list' ? 'Incident list' : 'Incident world'}{immersive&&<span className="world-dot">.</span>}</h1>
      {!first && <Stats projects={connections.length} incidents={visible}/>}</header>

      <div className={'workspace' + (showForm || selected ? ' with-panel' : '')}>
        <section className="map-panel" aria-label="Incident workspace">
          {!immersive&&<div className="map-head"><h2>{first ? 'Set up the dashboard' : view === 'world' ? 'Project islands' : 'All projects'}</h2>
            {!first && <span className="poll-label">Updates every 15s</span>}</div>}
          {!first && unavailable && <Notice title="2D map available" message="WebGL is unavailable. Explore services in the 2D map." action={<button onClick={()=>go('map')}>Open map</button>}/>}
          {islands.filter(p => projects[p.id]?.error).map(p => <Notice key={p.id + projects[p.id].failedAt} kind="connection" role="alert"
            title={p.label} message={projects[p.id].error}/>)}
          <div className={'stage ' + view}>
            <React.Suspense fallback={view==='world'?<div className="empty-world">Loading 3D world…</div>:null}>
            <WorldView light={light} camera={camera} labels={labels&&!expanded} hidden={first || view !== 'world' || empty.length === islands.length} model={model} active={active} onSelect={choose} createRenderer={createRenderer}
              onUnavailable={() => { setUnavailable(true); setView(v=>v==='world'&&(demo||location.hash==='#world')?'map':'list'); }}/></React.Suspense>
            {immersive&&<WorldDock {...{islands,active,visible,camera,selected,expanded,setExpanded,labels,setLabels}}
              onSelect={choose} onFilter={setActive} onList={()=>go('list')} onSettings={()=>demo?switchMode():setSettings(s=>!s)}
              demo={demo} onMap={()=>go('map')} live={!demo && !loading.length && !islands.some(p=>projects[p.id]?.error)}/>}
            {first ? <div className="start-guide"><GettingStarted first/></div> : view === 'list' ?
              <IncidentList attention={attention} projects={projects} islands={islands} selected={selected} active={active} onSelect={choose} compact={compact}/> :
              <>
                {loading.length > 0 && <div className="empty-world">Loading incidents for {loading.map(p=>p.label).join(', ')}…</div>}
                {!!empty.length && <div className={empty.length === islands.length ? 'start-guide' : 'island-note'}>
                  <h3>{empty.map(p => p.label).join(', ')} {empty.length === 1 ? 'has' : 'have'} no incidents yet.</h3>
                  <GettingStarted/>
                </div>}
              </>}
          </div>
          {!first && !immersive && <footer className="map-footer"><div className="legend" aria-label="Priority legend"><QuarterMark/>
            {priorities.map(level => <Priority key={level} level={level}/>)}</div>
            <small>{view === 'world' ? 'Drag to orbit. Scroll or pinch to zoom.' : 'Press Enter to inspect an incident.'}</small></footer>}
        </section>
        {showForm ? <ConnectForm connections={connections} onRemove={disconnect} onClose={connections.length ? () => setSettings(false) : null}
          onAdd={async input => {
            await makeClient(input).listIncidents({limit: 1});
            setConnections(addConnection(input)); setSettings(false);
            if(input.account || (first && initialView==='overview')) go('overview');
          }}/> : selected && <div className={'detail-wrap' + (compact ? ' bottom-sheet' : '')}>
            {detailState?.selection === selected && detailState.error && <Notice key={detailState.failedAt} kind="connection" role="alert" title="Incident unavailable" message={detailState.error}/>}
            {detail ? <DetailPanel key={selected.projectId + selected.id} incident={detail} now={now} client={clients.get(selected.projectId)}
              label={connections.find(c => c.id === selected.projectId)?.label} onClose={closeDetail} onAction={async (kind, ...args) => {
                await clients.get(selected.projectId)[kind](selected.id, ...args);
                if (detailRequest.current?.selection === selected) await detailRequest.current.refresh();
              }}/> : <div className="panel pending"><span>{detailState?.selection === selected && detailState.error ? 'Incident unavailable' : 'Loading incident…'}</span>
                <button onClick={closeDetail}>Close</button></div>}
          </div>}
      </div>
    </main></div>}
  </>;
}
