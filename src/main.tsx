import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { registerSW } from 'virtual:pwa-register';
import App from './App';
import { initTips } from './lib/tips';
import './styles.css';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: { staleTime: 60_000, retry: 1, refetchOnWindowFocus: false },
  },
});

registerSW({ immediate: true });
initTips();

// Si en otra pestaña se desconecta o cambia una cuenta, aquí no debe quedar nada de la anterior.
window.addEventListener('storage', (e) => {
  if ((e.key === 'anilistUser' || e.key === 'malUser') && e.newValue === null) void queryClient.resetQueries();
});

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <App />
      </BrowserRouter>
    </QueryClientProvider>
  </StrictMode>,
);
