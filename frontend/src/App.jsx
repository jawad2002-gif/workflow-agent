import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from './api.js';
import { useFetch } from './hooks.js';
import { useLive } from './live.js';
import { useLang } from './i18n.jsx';
import { AuthProvider, useAuth } from './auth.jsx';
import Shell from './components/dashboard/Shell.jsx';
import Login from './components/Login.jsx';
import { Toast } from './components/ui.jsx';

function Dashboard() {
  const { t } = useLang();
  const overview = useFetch(() => api.overview(), [], 4000);
  const approvals = useFetch(() => api.approvals(), [], 3000);
  const runs = useFetch(() => api.runs(), [], 3000);
  const analytics = useFetch(() => api.analytics(30), [], 15000);

  // Live updates: when a teammate changes something, refresh at once (the timers above stay as a safety net).
  useLive(() => { overview.reload(); approvals.reload(); runs.reload(); });

  const [selectedId, setSelectedId] = useState(null);
  const [toast, setToast] = useState('');
  const [checkedAt, setCheckedAt] = useState(null);
  const timer = useRef(0);

  // "Last checked" on the System Status card: the last time the API answered.
  useEffect(() => {
    if (overview.data) setCheckedAt(new Date().toISOString());
  }, [overview.data]);

  const notify = useCallback(
    (message) => {
      setToast(message === 'NETWORK' ? t('common.errorApi') : message);
      clearTimeout(timer.current);
      timer.current = setTimeout(() => setToast(''), 4500);
    },
    [t],
  );

  const runList = runs.data?.data ?? [];
  const activeId = selectedId ?? runList[0]?.id ?? null;
  const pendingTotal = approvals.data?.pagination?.total ?? 0;
  const apiDown = Boolean(overview.error);

  const reloadAll = useCallback(
    () => Promise.all([overview.reload(), approvals.reload(), runs.reload(), analytics.reload()]),
    [overview.reload, approvals.reload, runs.reload, analytics.reload],
  );

  return (
    <>
      <Shell
        overview={overview.data?.data}
        approvals={approvals.data?.data ?? []}
        pendingTotal={pendingTotal}
        runs={runList}
        analytics={analytics.data?.data}
        apiDown={apiDown}
        checkedAt={checkedAt}
        reloadAll={reloadAll}
        notify={notify}
        selectedId={activeId}
        onSelectRun={setSelectedId}
      />
      <Toast message={toast} />
    </>
  );
}

function Gate() {
  const { user } = useAuth();
  return user ? <Dashboard /> : <Login />;
}

export default function App() {
  return (
    <AuthProvider>
      <Gate />
    </AuthProvider>
  );
}
