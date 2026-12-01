import React from 'react'
import ReactDOM from 'react-dom/client'
import App from '@/App.jsx'
import '@/index.css'

// Base44 injects its app icon into the published HTML; apply the supplied brand favicon.
for (const icon of document.querySelectorAll('link[rel="icon"], link[rel="shortcut icon"]')) icon.remove();
const favicon = document.createElement('link');
favicon.rel = 'icon';
favicon.type = 'image/svg+xml';
favicon.href = '/brand/favicon.svg?v=detent-v3';
document.head.appendChild(favicon);

ReactDOM.createRoot(document.getElementById('root')).render(
  <App />
)
