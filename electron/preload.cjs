const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("orbitDesktop", {
  isElectron: true,
  platform: process.platform,
  openFolder: () => ipcRenderer.invoke("orbit:open-folder"),
  getSourceRoot: () => ipcRenderer.invoke("orbit:get-source-root"),
  selectSourceRoot: () => ipcRenderer.invoke("orbit:select-source-root"),
  writeFile: (folderPath, relativePath, content) =>
    ipcRenderer.invoke("orbit:write-file", { folderPath, relativePath, content }),
  deleteFile: (folderPath, relativePath) =>
    ipcRenderer.invoke("orbit:delete-file", { folderPath, relativePath }),
  openGeminiWeb: () => ipcRenderer.invoke("orbit:open-gemini-web"),
  sendToGeminiWeb: (prompt) =>
    ipcRenderer.invoke("orbit:send-to-gemini-web", { prompt }),
  readGeminiWebLatest: () => ipcRenderer.invoke("orbit:read-gemini-web-latest"),
  buildDesktopExe: () => ipcRenderer.invoke("orbit:build-exe"),
  updateAndBuildExe: (options) =>
    ipcRenderer.invoke("orbit:update-and-build-exe", options || {}),
  openReleaseFolder: () => ipcRenderer.invoke("orbit:open-release-folder"),
  openExternal: (url) => ipcRenderer.invoke("orbit:open-external", { url }),
});
