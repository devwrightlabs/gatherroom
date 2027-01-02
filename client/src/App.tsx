import { useEffect, useState } from 'react';
import { BrowserRouter, Route, Routes } from 'react-router-dom';
import { Header } from './components/Header';
import { Footer } from './components/Footer';
import { WriteNotifications, WriteProvider } from './components/WriteFeedback';
import { WriteController } from './utils/writes';
import { HomePage } from './pages/HomePage';
import { HostRoomPage } from './pages/HostRoomPage';
import { BigScreenPage } from './pages/BigScreenPage';
import { PartySuitePage } from './pages/PartySuitePage';
import { KeepsakesPage } from './pages/KeepsakesPage';
import { LeaguesPage } from './pages/LeaguesPage';
import { PricingPage } from './pages/PricingPage';
import { NotFoundPage } from './pages/NotFoundPage';
import { apiJson } from './utils/api';
import { initPiSdk, type PiUser } from './utils/piSdk';

export function App() {
  const [user, setUser] = useState<PiUser | null>(null);
  const [toast, setToast] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);

  useEffect(() => {
    initPiSdk();
    apiJson<{ authenticated?: boolean; user: PiUser | null }>('/api/auth/me')
      .then((res) => setUser(res.authenticated === false || !res.user ? null : res.user))
      .catch(() => setUser(null));
  }, []);

  const [writes] = useState(() => new WriteController((kind, text) => showToast(kind, text)));
  const [sessionScope] = useState(() => ({ active: true }));

  function showToast(kind: 'success' | 'error', text: string) {
    setToast({ kind, text });
    window.setTimeout(() => {
      setToast((prev) => (prev?.text === text ? null : prev));
    }, 4200);
  }

  async function handleSignOut() {
    await writes.write<{ ok: boolean }>(sessionScope, {
      key: 'signout',
      path: '/api/auth/logout',
      expect: { ok: 'boolean' },
      validate: (data) => data.ok === true,
      failure: 'Could not sign you out',
      success: 'Signed out cleanly.',
      onSuccess: () => {
        writes.reset();
        setUser(null);
      },
    });
  }

  return (
    <BrowserRouter>
      <WriteProvider controller={writes}>
      <div className="flex min-h-screen flex-col bg-[#FAF8F5] text-[#14162B]">
        <Header user={user} onSignOut={handleSignOut} />
        <div className="flex-1">
          <Routes>
            <Route path="/" element={<HomePage user={user} onSignedIn={setUser} onToast={showToast} />} />
            <Route path="/host" element={<HostRoomPage user={user} onSignedIn={setUser} onToast={showToast} />} />
            <Route path="/room/:code" element={<HostRoomPage user={user} onSignedIn={setUser} onToast={showToast} />} />
            <Route path="/room/:code/screen" element={<BigScreenPage />} />
            <Route path="/room/:code/play" element={<PartySuitePage onToast={showToast} />} />
            <Route path="/room/:code/keepsakes" element={<KeepsakesPage onToast={showToast} />} />
            <Route path="/leagues" element={<LeaguesPage />} />
            <Route path="/pricing" element={<PricingPage onToast={showToast} />} />
            <Route path="*" element={<NotFoundPage />} />
          </Routes>
        </div>
        <Footer />
        <WriteNotifications controller={writes} toast={toast} onDismissToast={() => setToast(null)} />
      </div>
      </WriteProvider>
    </BrowserRouter>
  );
}

export default App;
