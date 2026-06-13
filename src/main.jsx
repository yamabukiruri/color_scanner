import React from 'react'
import { createRoot } from 'react-dom/client'
import './global.css'
import ColorScanner from './color-scanner.jsx'

createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <ColorScanner />
  </React.StrictMode>,
)
