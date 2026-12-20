import React from 'react';
import ReactDOM from 'react-dom/client';
import { App } from './App';
import { QuickDropPill } from './components/QuickDropPill';
import './styles.css';

const isQuickDrop = window.location.hash === '#/quickdrop';

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    {isQuickDrop ? <QuickDropPill /> : <App />}
  </React.StrictMode>
);
