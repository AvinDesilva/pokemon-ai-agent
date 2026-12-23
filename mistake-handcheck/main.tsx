// The Mistake hand-check page (App.tsx): built into one HTML file by vite.mistake-handcheck.config.ts.
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '../src/index.css';
import './handcheck.css';
import { App } from './App';

createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>);
