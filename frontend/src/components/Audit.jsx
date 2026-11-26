import { api } from '../api.js';
import { useFetch } from '../hooks.js';
import { useAuthText } from '../authText.js';

export default function Audit() {
  const { s, lang } = useAuthText();
  const audit = useFetch(() => api.audit(), [], 5000);
  const rows = audit.data?.data ?? [];
  const locale = lang === 'ar' ? 'ar-u-nu-latn' : 'en-GB';

  return (
    <section id="audit" className="audit">
      <div className="container">
        <div className="section__head">
          <h2>{s('audit.title')}</h2>
          <p>{s('audit.subtitle')}</p>
        </div>

        {rows.length === 0 ? (
          <div className="empty">{s('audit.empty')}</div>
        ) : (
          <div className="audit__table panel">
            <table>
              <thead>
                <tr>
                  <th>{s('audit.when')}</th>
                  <th>{s('audit.who')}</th>
                  <th>{s('audit.action')}</th>
                  <th>{s('audit.target')}</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id}>
                    <td>{new Date(r.createdAt).toLocaleString(locale)}</td>
                    <td dir="ltr">{r.userEmail ?? '-'}</td>
                    <td>{s(`action.${r.action}`)}</td>
                    <td dir="ltr">
                      {r.entityType} {r.entityId ? String(r.entityId).slice(0, 8) : ''}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </section>
  );
}