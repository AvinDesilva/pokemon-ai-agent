// The hand-check as one HTML file (built by vite.mistake-handcheck.config.ts), for sharing as a Claude artifact.
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '../src/index.css';
import '../src/handcheck/handcheck.css';
import './page.css';
import { App } from './App';

createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>);
