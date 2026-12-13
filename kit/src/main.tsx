import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './styles/tokens.css';
import './styles/base.css';
import './styles/components.css';
import './styles/object.css';
import './styles/screens.css';
import './styles/kit.css';
import { KitPage } from './KitPage';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <KitPage />
  </StrictMode>,
);
