export interface OrbitDesktopBridge {
  isElectron: boolean;
  platform: string;
  openFolder: () => Promise<{
    canceled?: boolean;
    folderName?: string;
    folderPath?: string;
    files?: Record<string, string>;
  }>;
  getSourceRoot: () => Promise<{ sourceRoot: string | null }>;
  selectSourceRoot: () => Promise<{
    canceled?: boolean;
    ok?: boolean;
    sourceRoot?: string;
    error?: string;
  }>;
  writeFile: (
    folderPath: string,
    relativePath: string,
    content: string
  ) => Promise<{ ok: boolean; error?: string }>;
  deleteFile: (
    folderPath: string,
    relativePath: string
  ) => Promise<{ ok: boolean; error?: string }>;
  openGeminiWeb: () => Promise<{ ok: boolean }>;
  sendToGeminiWeb: (prompt: string) => Promise<{
    ok: boolean;
    sent?: boolean;
    error?: string;
  }>;
  readGeminiWebLatest: () => Promise<{
    ok: boolean;
    text?: string;
    error?: string;
  }>;
  buildDesktopExe: () => Promise<{
    ok: boolean;
    needsSourceFolder?: boolean;
    output?: string;
    error?: string;
  }>;
  updateAndBuildExe: (options?: {
    owner?: string;
    repo?: string;
    branch?: string;
    buildExe?: boolean;
  }) => Promise<{
    ok: boolean;
    needsSourceFolder?: boolean;
    output?: string;
    error?: string;
  }>;
  openReleaseFolder: () => Promise<{ ok: boolean }>;
  openExternal: (url: string) => Promise<{ ok: boolean }>;
}

declare global {
  interface Window {
    orbitDesktop?: OrbitDesktopBridge;
  }
}
