import React, {useEffect, useRef, useState} from 'react';
import {Icon, Mark} from './Icons';
import {Result} from './Overview';
import {headline, relativeTime, suspectsReason} from '../lib/plain';
import {priorityFilter} from '../lib/priority';

function respond(input, rows, detail, now) {
  const query = input.toLowerCase();
  const current = rows.filter((r) => r.status !== 'resolved');
  const key = detail || current[0];
  if (/cause|commit|why|fix|analysis/.test(query)) {
    if (!detail) return {text: 'Open an incident to review its suspected cause.', items: current.slice(0, 3)};
    const suspect = [...detail.suspects].sort((a, b) => a.rank - b.rank)[0];
    const text = detail.llmStatus === 'done' && (detail.llmRootCause || detail.llmSummary);
    return {
      text: text
        ? 'Model finding — ' + text
        : suspectsReason(detail, now)?.text ||
          'Possible cause — ' +
            suspect.commitSha.slice(0, 7) +
            ' · ' +
            suspect.message +
            '. Review the evidence before making changes.',
    };
  }
  if (/urgent|priorit|triage|attention|first/.test(query)) {
    const urgent = current.filter((r) => priorityFilter(r) === 'urgent');
    return {
      text: headline(rows) + (current.length ? ' Ranked by priority and event count.' : ''),
      items: (urgent.length ? urgent : current).slice(0, 4),
    };
  }
  if (/\bresolved|closed/.test(query)) {
    const fixed = rows.filter((r) => r.status === 'resolved');
    return {text: fixed.length + ' resolved. Most recently seen first.', items: fixed.slice(0, 4)};
  }
  if (/timeline|when|latest/.test(query) && key) {
    return {
      text:
        key.message +
        ' — First seen ' +
        relativeTime(now, key.firstSeen) +
        ', last seen ' +
        relativeTime(now, key.lastSeen) +
        '. ' +
        key.eventCount +
        ' events.',
    };
  }
  if (/summar|overview|status|active|events|unresolved/.test(query)) {
    return {
      text:
        headline(rows) +
        ' ' +
        rows.filter((r) => r.status === 'investigating').length +
        ' under investigation. ' +
        rows.reduce((n, r) => n + r.eventCount, 0) +
        ' events across all incidents.',
      items: current.slice(0, 2),
    };
  }
  const terms = query.split(/\W+/).filter((t) => t.length > 3);
  const matches = rows.filter((r) => terms.some((t) => (r.label + ' ' + r.message).toLowerCase().includes(t)));
  return matches.length
    ? {text: matches.length + ' matching incidents.', items: matches.slice(0, 5)}
    : {
        text: 'I can summarize activity, find matching incidents, or show the cause reported for a selected incident.',
      };
}

function Assistant({rows, detail, now, inspect, inspector}) {
  const [messages, setMessages] = useState([]);
  const [prompt, setPrompt] = useState('');
  const log = useRef(null);
  useEffect(() => {
    log.current.scrollTop = log.current.scrollHeight;
  }, [messages]);
  const [busy,setBusy]=useState(false);
  const [useModel,setUseModel]=useState(false);
  async function ask(input) {
    if (!input.trim()) return;
    if(busy)return;
    setPrompt('');
    if(!detail || !inspector?.ask || /^(Summarize activity|What needs attention\?|Show resolved)$/.test(input)){
      setMessages(m=>[...m,{question:input,...respond(input,rows,detail,now)}]);return;
    }
    setBusy(true);
    try{
      const history=messages.filter(m=>m.source).slice(-2).flatMap(m=>[m.question,m.text.slice(0,800)]);
      const result=await inspector.ask(detail.id,input,history,useModel);
      setMessages(m=>[...m,{question:input,text:result.answer,source:result.source,citations:result.citations}]);
    }catch(error){setMessages(m=>[...m,{question:input,text:error.message}]);}
    finally{setBusy(false);}
  }
  return (
    <>
      {detail && inspector?.ask ? (inspector.demo?<p>Simulation · Answers use the six demo scenarios.</p>:
        <><p>Questions go to your project API. Evidence mode uses recorded facts.</p>
        <label className="model-choice"><input type="checkbox" checked={useModel} onChange={e=>setUseModel(e.target.checked)}/> Send this question, recent chat and incident evidence to the configured AI provider</label></>):
        <p>Local incident lookup · Uses saved model findings when available. No prompts leave this browser.</p>}
      {detail && <strong className="context">{detail.message}</strong>}
      <div className="conversation" ref={log} role="log">
        {messages.map(({question, text, items, source, citations}, i) => (
          <div key={i}>
            <p>{question}</p>
            <p className="answer">{text}</p>
            {source&&<details><summary>{source} · {citations.length} {citations.length===1?'source':'sources'}</summary>
              {citations.map((c,k)=><p key={k}>{c}</p>)}</details>}
            {items?.map((r) => (
              <Result key={r.projectId + r.id} row={r} {...{inspect, now}} />
            ))}
          </div>
        ))}
      </div>
      {busy&&<p role="status">Reviewing evidence…</p>}
      <div className="suggestions">
        {['Summarize activity', 'What needs attention?', detail ? 'Likely cause' : 'Show resolved'].map((q) => (
          <button key={q} onClick={() => ask(q)}>
            {q}
          </button>
        ))}
      </div>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          ask(prompt);
        }}
      >
        <input
          aria-label="Ask about incidents"
          maxLength={800} placeholder="Ask about incidents…"
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
        />
        <button className="solid" disabled={busy||!prompt.trim()} aria-label="Send question">
          <Icon name="arrow" />
        </button>
      </form>
    </>
  );
}

function Drawer({mode, close, inspect, rows, now, detail, inspector}) {
  const dialog = useRef(null);
  const [query, setQuery] = useState('');
  useEffect(() => {
    const node = dialog.current;
    node.showModal();
    node.querySelector('input')?.focus();
    return () => node.close();
  }, []);
  const results =
    mode === 'alerts'
      ? rows.filter((r) => r.fresh || priorityFilter(r) === 'urgent')
      : rows.filter((r) =>
          [r.message, r.label, r.id, r.status, priorityFilter(r)]
            .join(' ')
            .toLowerCase()
            .includes(query.trim().toLowerCase()),
        );
  const pick = (row) => {
    close();
    inspect(row);
  };
  return (
    <dialog
      className="drawer"
      ref={dialog}
      aria-labelledby="drawer-title"
      onCancel={close}
      onClick={(e) => {
        if (e.target === dialog.current) close();
      }}
    >
      <div>
        <div className="subhead">
          <h2 id="drawer-title">
            {{search: 'Search incidents', assistant: 'Incident Copilot', alerts: 'New and urgent'}[mode]}
          </h2>
          <button className="bare" onClick={close} aria-label="Close panel">
            <Icon name="close" />
          </button>
        </div>
        {mode === 'assistant' ? (
          <Assistant key={detail?.id} {...{rows, detail, now, inspector}} inspect={pick} />
        ) : (
          <>
            {mode === 'search' && (
              <input
                type="search"
                aria-label="Search incidents"
                placeholder="Project, error, status or priority"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            )}
            <div className="results">
              {!results.length && (
                <p>{mode === 'search' ? 'No matching incidents.' : 'No new or urgent incidents.'}</p>
              )}
              {results.map((row) => (
                <Result key={row.projectId + row.id} {...{row, now}} inspect={pick} />
              ))}
            </div>
          </>
        )}
      </div>
    </dialog>
  );
}

export function Toolbar({view, go, light, toggle, rows, now, inspect, detail, first, unavailable, configure, demo, switchMode, restart, inspector}) {
  const [mode, setMode] = useState(null);
  const [menu, setMenu] = useState(false);
  useEffect(() => {
    function shortcut(e) {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setMode('search');
        setMenu(false);
      }
      if (e.key === 'Escape') setMenu(false);
    }
    window.addEventListener('keydown', shortcut);
    return () => window.removeEventListener('keydown', shortcut);
  }, []);
  const links = {overview: 'Overview', list: 'Incidents', world: unavailable?'2D World':'3D World', map:'Replay',analytics:'Analytics',monitor:'Monitor'};
  const tool = (name, label, action) => (
    <button
      className="bare tool"
      title={label}
      aria-label={label}
      onClick={() => {
        setMenu(false);
        action();
      }}
    >
      <Icon name={name} size={19} />
    </button>
  );
  return (
    <header className="mast workspace-mast">
      <button
        className="wordmark bare"
        onClick={() => {
          setMenu(false);
          go('overview');
        }}
      >
        <Mark />
        Incident Copilot
      </button>
      <div className={'links' + (menu ? ' expanded' : '')} role="group" aria-label="Views">
        {Object.entries(links).map(([id, label]) => (
          <button
            key={id}
            className="bare"

            aria-current={id === view ? 'page' : undefined}
            onClick={() => {
              setMenu(false);
              go(id);
            }}
          >
            {label}
          </button>
        ))}
        {demo&&<><button className="bare" onClick={()=>{setMenu(false);restart();}}>Reset demo</button><button className="bare exit-trial" onClick={switchMode}>Exit demo</button></>}
      </div>
      <div className="utilities">
        {tool('search', 'Search incidents (Ctrl or ⌘ K)', () => setMode('search'))}
        {tool(light ? 'moon' : 'sun', light ? 'Use dark mode' : 'Use light mode', toggle)}
        {!first && (
          <span className={rows.some((r) => r.fresh || priorityFilter(r) === 'urgent') ? 'notify' : ''}>
            {tool('bell', 'New and urgent incidents', () => setMode('alerts'))}
          </span>
        )}
        {first ? (
          <button className="ask" onClick={configure}>
            Connect
          </button>
        ) : (
          <button
            className="ask"
            aria-label="Ask Copilot"
            onClick={() => {
              setMenu(false);
              setMode('assistant');
            }}
          >
            <Icon name="spark" />
            <span>Ask Copilot</span>
          </button>
        )}
        <button
          className="bare menu-toggle"
          aria-label="Toggle navigation"
          aria-expanded={menu}
          onClick={() => setMenu(!menu)}
        >
          <Icon name={menu ? 'close' : 'menu'} />
        </button>
      </div>
      {mode && <Drawer key={mode} {...{mode, rows, now, inspect, detail, inspector}} close={() => setMode(null)} />}
    </header>
  );
}
