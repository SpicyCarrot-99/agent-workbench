import React, { useEffect } from 'react';
import { ChatView } from './components/chat/ChatView.js';
import { CommandApprovalDialog } from './components/chat/CommandApprovalDialog.js';
import { DiffDrawer } from './components/diff/DiffDrawer.js';
import { ProjectsView } from './components/projects/ProjectsView.js';
import { PreviewView } from './components/preview/PreviewView.js';
import { AutomationsView } from './components/automations/AutomationsView.js';
import { RoleEditorDrawer, RolesView } from './components/roles/RolesView.js';
import { SearchModal } from './components/search/SearchModal.js';
import { SettingsView } from './components/settings/SettingsView.js';
import { WorkbenchNavigation } from './components/sidebar/Sidebar.js';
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
    <div className="flex h-dvh w-full overflow-hidden bg-[#FCFBF9] text-[#1C1917]">
      <WorkbenchNavigation />
      <div className="flex min-h-0 min-w-0 flex-1">
      {nav === 'roles' ? (
        <RolesView />
      ) : nav === 'settings' ? (
        <SettingsView />
      ) : nav === 'projects' ? (
        <ProjectsView />
      ) : nav === 'preview' ? (
        <PreviewView />
      ) : nav === 'automations' ? (
        <AutomationsView />
      ) : (
        <ChatView />
      )}
      </div>
      <SearchModal />
      <DiffDrawer />
      <CommandApprovalDialog />
      {nav !== 'roles' && <RoleEditorDrawer />}
    </div>
  );
};

export default App;
