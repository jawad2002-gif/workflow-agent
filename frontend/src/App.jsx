import { useCallback, useRef, useState } from 'react';
import { api } from './api.js';
import { useFetch } from './hooks.js';
import { useLang } from './i18n.jsx';
import { AuthProvider, useAuth } from './auth.jsx';
import Shell from './components/dashboard/Shell.jsx';
import Login from './components/Login.jsx';
import { Toast } from './components/ui.jsx';

function Dashboard() {
  const { t } = useLang();
  const overview = useFetch(() => api.overview(), [], 4000);
  const approvals = useFetch(() => api.approvals(), [], 3000);
  const runs = useFetch(() => api.runs(50), [], 3000);

  const [selectedId, setSelectedId] = useState(null);
  const [toast, setToast] = useState('');
  const timer = useRef(0);

  const notify = useCallback(
    (message) => {
      setToast(message === 'NETWORK' ? t('common.errorApi') : message);
      clearTimeout(timer.current);
      timer.current = setTimeout(() => setToast(''), 4500);
    },
    [t],
  );

  const runList = runs.data?.data ?? [];
  const pendingTotal = approvals.data?.pagination?.total ?? 0;
  const apiDown = Boolean(overview.error && !overview.data);

  const reloadAll = useCallback(
    () => Promise.all([overview.reload(), approvals.reload(), runs.reload()]),
    [overview.reload, approvals.reload, runs.reload],
  );

  return (
    <>
      <Shell
        overview={overview.data?.data}
        approvals={approvals.data?.data ?? []}
        pendingTotal={pendingTotal}
        runs={runList}
        apiDown={apiDown}
        reloadAll={reloadAll}
        notify={notify}
        selectedId={selectedId ?? runList[0]?.id ?? null}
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
