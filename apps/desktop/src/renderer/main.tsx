import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { countDoubleClicksOnce } from './lib/double-click';
import './styles.css';

const container = document.getElementById('root');
if (container) {
  countDoubleClicksOnce();
  createRoot(container).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
}
