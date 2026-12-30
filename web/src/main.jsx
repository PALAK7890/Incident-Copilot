import {handleAuthCallback} from '@netlify/identity';
import React from 'react';
import {createRoot} from 'react-dom/client';
import {App} from './components/App';
import '@fontsource/abril-fatface/latin-400.css';
import '@fontsource/hanken-grotesk/latin-400.css';
import '@fontsource/hanken-grotesk/latin-700.css';
import '@astryxdesign/core/astryx.css';
import './styles.css';
import "./overview.css";
import "./world.css";


async function start() {
  const callback = new URLSearchParams(location.hash.slice(1)).has('access_token');
  if(callback){
    try { await handleAuthCallback(); }
    catch { /* Allow a fresh login if the provider response expired. */ }
    finally { history.replaceState(null,'',location.pathname); }
  }
  createRoot(document.getElementById('root')).render(
    <App accountCallback={callback} initialView={callback?'list':location.hash==='#world'?'world':'overview'}/>
  );
}
start();
