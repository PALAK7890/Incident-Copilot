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


createRoot(document.getElementById('root')).render(<App initialView={location.hash==='#world'?'world':'overview'}/>);
