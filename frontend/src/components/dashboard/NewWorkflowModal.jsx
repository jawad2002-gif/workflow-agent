import { useState } from 'react';
import { api } from '../../api.js';
import { useDash } from './dashText.js';
import Modal from './Modal.jsx';

export default function NewWorkflowModal({ onClose, onCreated, notify }) {
  const { d } = useDash();
  const [prompt, setPrompt] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit() {
    const text = prompt.trim();
    if (text.length < 3) return;
    setBusy(true);
    try {
      const res = await api.createRun(text);
      notify(d('new.started'));
      onCreated(res?.data?.id);
    } catch (err) {
      notify(err.message);
      setBusy(false);
    }
  }

  return (
    <Modal
      title={d('new.title')}
      onClose={onClose}
      footer={
        <>
          <button type="button" className="dx-btn" onClick={onClose}>{d('cancel')}</button>
          <button type="button" className="dx-btn dx-btn--primary" disabled={busy || prompt.trim().length < 3} onClick={submit}>
            {busy ? d('working') : d('new.run')}
          </button>
        </>
      }
    >
      <label className="dx-field">
        <span>{d('new.label')}</span>
        <textarea rows={3} dir="auto" value={prompt} onChange={(e) => setPrompt(e.target.value)} autoFocus />
      </label>
      <button type="button" className="dx-link" onClick={() => setPrompt(d('new.example'))}>
        {d('new.example')}
      </button>
    </Modal>
  );
}
