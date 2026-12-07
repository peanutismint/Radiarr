import { contextBridge, ipcRenderer } from 'electron';

contextBridge.exposeInMainWorld('radiarrDesktop', {
  isDesktop: true,
  platform: process.platform,
  pickFolder: (): Promise<string | null> => {
    return ipcRenderer.invoke('radiarr:pick-folder');
  },
  openExternal: (url: string): Promise<void> => {
    return ipcRenderer.invoke('radiarr:open-external', url);
  },
  getDockMode: (): Promise<'menubar' | 'dock' | 'both' | null> => {
    return ipcRenderer.invoke('radiarr:get-dock-mode');
  },
  setDockMode: (
    mode: 'menubar' | 'dock' | 'both'
  ): Promise<'menubar' | 'dock' | 'both' | null> => {
    return ipcRenderer.invoke('radiarr:set-dock-mode', mode);
  },
  getUpdateCapability: (): Promise<{
    canSelfUpdate: boolean;
    reason: string | null;
    downloaded: boolean;
  }> => {
    return ipcRenderer.invoke('radiarr:update-capability');
  },
  downloadUpdate: (): Promise<{ ok: boolean; error?: string }> => {
    return ipcRenderer.invoke('radiarr:update-download');
  },
  installUpdate: (): Promise<boolean> => {
    return ipcRenderer.invoke('radiarr:update-install');
  },
  onUpdateProgress: (callback: (percent: number) => void): (() => void) => {
    const listener = (_event: unknown, percent: number) => callback(percent);
    ipcRenderer.on('radiarr:update-progress', listener);
    return () => ipcRenderer.removeListener('radiarr:update-progress', listener);
  },
  getInfo: (): Promise<{
    platform: string;
    version: string;
    isPackaged: boolean;
    serverUrl?: string;
  }> => {
    return ipcRenderer.invoke('radiarr:get-info');
  },
});

