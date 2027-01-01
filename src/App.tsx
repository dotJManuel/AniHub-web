import { useCallback, useRef, useState } from 'react';
import { Route, Routes, useLocation } from 'react-router-dom';
import { ToastContext, useApplyLang, useApplyTheme, type ToastFn } from './hooks';
import * as storage from './lib/storage';
import Home from './pages/Home';
import Search from './pages/Search';
import Detail from './pages/Detail';
import Notifications from './pages/Notifications';
import Calendar from './pages/Calendar';
import Settings from './pages/Settings';
import Callback from './pages/Callback';
import ScrollTop from './components/ScrollTop';
import BottomNav from './components/BottomNav';
import SwipePages from './components/SwipePages';

// Al abrir la app (una vez por sesión) se aplican la "Fuente predeterminada" y la "Pantalla inicial" de Ajustes.
function applyLaunchPrefs() {
  try {
    if (sessionStorage.getItem('anihub:init')) return;
    sessionStorage.setItem('anihub:init', '1');
    const def = storage.getPref('defaultSource');
    if (def === 'mal' || def === 'anilist') storage.setPref('activeTab', def);
    // Solo al entrar por la raíz: un enlace directo a otra pantalla se respeta.
    if (location.pathname === '/' && storage.getPref('startPage') === 'calendar') history.replaceState(null, '', '/calendar');
  } catch {
    /* sin sessionStorage */
  }
}
applyLaunchPrefs();

export default function App() {
  useApplyTheme();
  useApplyLang();
  const { pathname } = useLocation();
  // La barra inferior vive aquí (no en cada página) para que el valle se mueva entre pantallas; el detalle y el callback no la llevan.
  const showNav = !/^\/(detail|callback)(\/|$)/.test(pathname);
  const [swipeTo, setSwipeTo] = useState<number | null>(null);
  const [toast, setToast] = useState<{ msg: string; err: boolean; show: boolean }>({
    msg: '',
    err: false,
    show: false,
  });
  const timer = useRef<number | undefined>(undefined);

  const showToast = useCallback<ToastFn>((msg, isErr = false) => {
    setToast({ msg, err: isErr, show: true });
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setToast((t) => ({ ...t, show: false })), 2600);
  }, []);

  return (
    <ToastContext.Provider value={showToast}>
      <SwipePages onTarget={setSwipeTo}>
        {(location) => (
          <Routes location={location}>
            <Route path="/" element={<Home />} />
            <Route path="/search" element={<Search />} />
            <Route path="/detail/:service/:type/:id" element={<Detail />} />
            <Route path="/calendar" element={<Calendar />} />
            <Route path="/notifications" element={<Notifications />} />
            <Route path="/settings" element={<Settings />} />
            <Route path="/callback" element={<Callback />} />
            <Route path="*" element={<Home />} />
          </Routes>
        )}
      </SwipePages>
      {showNav && <BottomNav target={swipeTo} />}
      <ScrollTop />
      <div className={`toast${toast.show ? ' show' : ''}${toast.err ? ' err' : ''}`} role="status">
        {toast.msg}
      </div>
    </ToastContext.Provider>
  );
}
