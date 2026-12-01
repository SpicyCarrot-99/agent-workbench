import React, { useEffect } from 'react';
import { ChatView } from './components/chat/ChatView.js';
import { DiffDrawer } from './components/diff/DiffDrawer.js';
import { Inspector } from './components/inspector/Inspector.js';
import { RoleEditorDrawer, RolesView } from './components/roles/RolesView.js';
import { SearchModal } from './components/search/SearchModal.js';
import { SettingsView } from './components/settings/SettingsView.js';
import { Sidebar } from './components/sidebar/Sidebar.js';
import { useWorkbenchStore } from './stores/workbenchStore.js';

export const App: React.FC = () => {
  const { nav, bootstrap } = useWorkbenchStore();

  useEffect(() => {
    void bootstrap();
    if (typeof Notification !== 'undefined' && Notification.permission === 'default') {
      void Notification.requestPermission().catch(() => {});
    }
  }, [bootstrap]);

  return (
    <div className="flex h-screen w-screen overflow-hidden bg-white text-zinc-900">
      <Sidebar />
      {nav === 'roles' ? (
        <RolesView />
      ) : nav === 'settings' ? (
        <SettingsView />
      ) : (
        <>
          <ChatView />
          <Inspector />
        </>
      )}
      <SearchModal />
      <DiffDrawer />
      {nav !== 'roles' && <RoleEditorDrawer />}
    </div>
  );
};

export default App;
