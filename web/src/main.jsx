import React from 'react';
import {createRoot} from 'react-dom/client';
import {App} from './components/App';
import '@fontsource/abril-fatface/latin-400.css';
import '@fontsource/hanken-grotesk/latin-400.css';
import '@fontsource/hanken-grotesk/latin-700.css';
import '@astryxdesign/core/astryx.css';
import {tokens} from './styles/tokens';
import './styles.css';

for (const [name, value] of Object.entries(tokens)) document.documentElement.style.setProperty('--' + name, value);

createRoot(document.getElementById('root')).render(<App/>);
