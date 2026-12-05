import { useState } from 'react';
import { Label } from '@/components/ui/label';
import ReportingPanel from './ReportingPanel';
import AuditHistory from './AuditHistory';

export default function ReportsAndHistory(props) {
  const [view, setView] = useState('reports');
  return <>
    <div className="awards-field">
      <Label htmlFor="award-history-view">Reports and history view</Label>
      <select id="award-history-view" className="awards-select" value={view} onChange={event => setView(event.target.value)}>
        <option value="reports">Reports & exports</option>
        <option value="history">Audit history</option>
      </select>
    </div>
    <div data-award-report-view="reports" hidden={view !== 'reports'} inert={view !== 'reports' ? '' : undefined}><ReportingPanel {...props} /></div>
    <div data-award-report-view="history" hidden={view !== 'history'} inert={view !== 'history' ? '' : undefined}><AuditHistory {...props} /></div>
  </>;
}
