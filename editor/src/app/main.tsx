import React from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource-variable/inter';
import './styles.css';
import { App } from './App';

const root = createRoot(document.getElementById('root')!);
// `npm run dev` + ?demo: the templates on their own, without a curator (see Demo.tsx). Never in the built app.
if (import.meta.env.DEV && new URLSearchParams(window.location.search).has('demo')) {
  import('./Demo').then(({ Demo, DemoEditor }) => root.render(new URLSearchParams(window.location.search).get('demo') === 'editor' ? <DemoEditor /> : <Demo />));
} else {
  root.render(<App />);
}
