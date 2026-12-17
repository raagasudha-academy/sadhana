import { createRoot } from 'react-dom/client';
import SwaraMitraGroupSources from '../src/SwaraMitraGroupSources';
import type { CloudSession } from '../src/CloudAuth';
import '../src/portalStyles';

// Synthetic registry for visual checks. No live requests or credentials.
const registry = {
  version: 'fixture',
  groups: [
    {
      groupId: 'choti',
      name: 'Choti Diwali',
      institution: 'shared',
      adminContact: '',
      includePublic: true,
      sources: [
        {
          row: 2,
          title: 'Event programme',
          kind: 'live-doc',
          sourceId: 'fixture-document',
          range: '',
        },
        {
          row: 3,
          title: 'Rehearsal schedule',
          kind: 'live-sheet',
          sourceId: 'fixture-sheet',
          range: 'Schedule!A1:D20',
        },
        {
          row: 4,
          title: 'Participant form',
          kind: 'live-form',
          sourceId: 'fixture-form',
          range: '',
        },
      ],
    },
  ],
};
window.fetch = async () => Response.json(registry);
const cloud = { getAccessToken: () => 'fixture' } as CloudSession;
createRoot(document.getElementById('root')!).render(
  <div className="app-shell">
    <main className="content">
      <SwaraMitraGroupSources cloud={cloud} apiBaseUrl="https://fixture.invalid" />
    </main>
  </div>,
);
