import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'
import { watchViewports } from './viewport'

// Keeps the fixed and sticky bars at the screen's edges on iOS (see viewport.ts).
watchViewports()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
