import { useCallback, useEffect, useMemo, useState } from "react";
import {
  ArrowUpCircle,
  ChevronDown,
  Code2,
  Columns2,
  Download,
  Eye,
  FolderPlus,
  Github,
  Moon,
  PanelBottom,
  PanelLeft,
  Sun,
  X,
} from "lucide-react";
import {
  DEFAULT_MEMORY_MD,
  PROJECT_TEMPLATES,
  findMemoryFileKey,
} from "@/src/lib/templates";
import { buildPreviewHtml } from "@/src/lib/previewBundler";
import {
  checkGitHubForUpdates,
  loadUpdateRepoConfig,
  saveUpdateRepoConfig,
  type UpdateCheckResult,
  type UpdateRepoConfig,
} from "@/src/lib/updateConfig";
import type {
  AgentEngineMode,
  ChatMessage,
  ConsoleEntry,
  IdeProject,
  ProposedChange,
} from "@/src/types/ide";
import { FileExplorer } from "@/src/components/FileExplorer";
import { CodeEditor } from "@/src/components/CodeEditor";
import { DiffViewer } from "@/src/components/DiffViewer";
import { PreviewPane } from "@/src/components/PreviewPane";
import { ConsolePanel } from "@/src/components/ConsolePanel";
import { AgentPanel } from "@/src/components/AgentPanel";
import { BrowserBridgeModal } from "@/src/components/BrowserBridgeModal";
import { GitHubModal, type GitHubUser } from "@/src/components/GitHubModal";
import { NewProjectModal } from "@/src/components/NewProjectModal";
import { BuildExeModal } from "@/src/components/BuildExeModal";
import { UpdateModal } from "@/src/components/UpdateModal";

const STORAGE_FILES_KEY = "orbit_ide_files_v1";
const STORAGE_TEMPLATE_KEY = "orbit_ide_template_v1";
const STORAGE_PROJECTS_KEY = "orbit_ide_projects_v1";
const STORAGE_ACTIVE_PROJECT_KEY = "orbit_ide_active_project_v1";
const STORAGE_THEME_KEY = "orbit_ide_theme_v1";

type CenterViewMode = "code" | "split" | "preview" | "diff";

function loadInitialProjects(): {
  projects: IdeProject[];
  activeId: string;
} {
  try {
    const raw = localStorage.getItem(STORAGE_PROJECTS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as IdeProject[];
      if (Array.isArray(parsed) && parsed.length > 0) {
        const savedActive = localStorage.getItem(STORAGE_ACTIVE_PROJECT_KEY);
        const found = parsed.find((p) => p.id === savedActive);
        return {
          projects: parsed,
          activeId: found ? found.id : parsed[0].id,
        };
      }
    }
  } catch {
    // Fallback to migrating legacy workspace
  }

  let initialFiles = { ...PROJECT_TEMPLATES[2].files };
  try {
    const legacy = localStorage.getItem(STORAGE_FILES_KEY);
    if (legacy) {
      const parsed = JSON.parse(legacy);
      if (parsed && typeof parsed === "object" && Object.keys(parsed).length > 0) {
        initialFiles = parsed;
      }
    }
  } catch {
    // Use default template
  }

  const defaultTplId =
    localStorage.getItem(STORAGE_TEMPLATE_KEY) || PROJECT_TEMPLATES[2].id;
  const starter: IdeProject = {
    id: "proj_initial",
    name: "Projeto Inicial",
    templateId: defaultTplId,
    files: initialFiles,
    updatedAt: Date.now(),
  };
  return { projects: [starter], activeId: starter.id };
}

export default function App() {
  const initialStore = useMemo(() => loadInitialProjects(), []);
  const [projects, setProjects] = useState<IdeProject[]>(initialStore.projects);
  const [activeProjectId, setActiveProjectId] = useState<string>(initialStore.activeId);

  const activeProject = useMemo(
    () => projects.find((p) => p.id === activeProjectId) || projects[0],
    [projects, activeProjectId]
  );

  const [templateId, setTemplateId] = useState<string>(
    activeProject?.templateId || PROJECT_TEMPLATES[2].id
  );
  const [files, setFiles] = useState<Record<string, string>>(
    activeProject?.files || { ...PROJECT_TEMPLATES[2].files }
  );

  const [openTabs, setOpenTabs] = useState<string[]>(() => {
    const initialFiles = activeProject?.files || {};
    const first =
      Object.keys(initialFiles).includes("src/App.tsx")
        ? "src/App.tsx"
        : Object.keys(initialFiles)[0];
    return first ? [first] : [];
  });
  const [activeFile, setActiveFile] = useState<string | null>(() => {
    return openTabs[0] || null;
  });

  const [centerMode, setCenterMode] = useState<CenterViewMode>("split");
  const [showExplorer, setShowExplorer] = useState(true);
  const [showConsole, setShowConsole] = useState(true);
  const [reloadNonce, setReloadNonce] = useState(0);

  const [isDark, setIsDark] = useState<boolean>(() => {
    const saved = localStorage.getItem(STORAGE_THEME_KEY);
    return saved !== "light";
  });

  const [engine, setEngine] = useState<AgentEngineMode>("auto");
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [draftPrompt, setDraftPrompt] = useState("");
  const [consoleEntries, setConsoleEntries] = useState<ConsoleEntry[]>([]);

  const [inspectedDiff, setInspectedDiff] = useState<{
    change: ProposedChange;
    messageId: string;
  } | null>(null);

  const [showBridgeModal, setShowBridgeModal] = useState(false);
  const [showGitHubModal, setShowGitHubModal] = useState(false);
  const [showNewProjectModal, setShowNewProjectModal] = useState(false);
  const [showBuildExeModal, setShowBuildExeModal] = useState(false);
  const [showUpdateModal, setShowUpdateModal] = useState(false);
  const [githubUser, setGithubUser] = useState<GitHubUser | null>(null);
  const [appVersion, setAppVersion] = useState("0.1.0");
  const [updateRepo, setUpdateRepo] = useState<UpdateRepoConfig | null>(() =>
    loadUpdateRepoConfig()
  );
  const [updateInfo, setUpdateInfo] = useState<UpdateCheckResult | null>(null);
  const [checkingUpdates, setCheckingUpdates] = useState(false);
  const [updateCheckError, setUpdateCheckError] = useState<string | null>(null);
  const [showExportMenu, setShowExportMenu] = useState(false);
  const [localFolderName, setLocalFolderName] = useState<string | null>(null);
  const [localFolderPath, setLocalFolderPath] = useState<string | null>(null);
  const [localDirHandle, setLocalDirHandle] = useState<FileSystemDirectoryHandle | null>(
    null
  );
  const [noticeText, setNoticeText] = useState<string | null>(null);

  useEffect(() => {
    const root = document.documentElement;
    if (isDark) root.classList.add("dark");
    else root.classList.remove("dark");
    localStorage.setItem(STORAGE_THEME_KEY, isDark ? "dark" : "light");
  }, [isDark]);

  useEffect(() => {
    setProjects((prev) =>
      prev.map((p) =>
        p.id === activeProjectId ? { ...p, files, templateId, updatedAt: Date.now() } : p
      )
    );
  }, [files, templateId, activeProjectId]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_PROJECTS_KEY, JSON.stringify(projects));
      localStorage.setItem(STORAGE_ACTIVE_PROJECT_KEY, activeProjectId);
    } catch {
      // Ignore storage quota errors
    }
  }, [projects, activeProjectId]);

  useEffect(() => {
    fetch("/api/auth/status", { credentials: "include" })
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { connected?: boolean; user?: GitHubUser } | null) => {
        if (data?.connected && data.user) {
          setGithubUser(data.user);
        }
      })
      .catch(() => {
        // Ignore offline/initial check failure
      });
  }, []);

  const runUpdateCheck = useCallback(
    async (
      repoConfig: UpdateRepoConfig | null,
      versionOverride?: string,
      autoPopupOnNew = false
    ) => {
      if (!repoConfig) return;
      setCheckingUpdates(true);
      setUpdateCheckError(null);
      try {
        const result = await checkGitHubForUpdates(
          repoConfig,
          versionOverride || appVersion
        );
        setUpdateInfo(result);
        if (
          autoPopupOnNew &&
          result.updateAvailable &&
          result.remoteSha &&
          result.remoteSha !== repoConfig.ignoredSha
        ) {
          setShowUpdateModal(true);
        }
      } catch (err) {
        setUpdateCheckError(
          err instanceof Error ? err.message : "Erro ao verificar atualizações."
        );
      } finally {
        setCheckingUpdates(false);
      }
    },
    [appVersion]
  );

  useEffect(() => {
    let active = true;
    fetch("/api/health")
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { version?: string } | null) => {
        if (!active) return;
        const ver =
          typeof data?.version === "string" && data.version.trim()
            ? data.version.trim()
            : "0.1.0";
        setAppVersion(ver);
        const savedRepo = loadUpdateRepoConfig();
        if (savedRepo) {
          void runUpdateCheck(savedRepo, ver, true);
        }
      })
      .catch(() => {
        // Ignore startup health failure
      });
    return () => {
      active = false;
    };
  }, [runUpdateCheck]);

  function handleUpdateRepoSaved(config: UpdateRepoConfig | null) {
    setUpdateRepo(config);
    saveUpdateRepoConfig(config);
    setUpdateInfo(null);
    setUpdateCheckError(null);
  }

  function handleIgnoreUpdateSha(sha: string) {
    if (!updateRepo) return;
    const next: UpdateRepoConfig = { ...updateRepo, ignoredSha: sha };
    setUpdateRepo(next);
    saveUpdateRepoConfig(next);
  }

  function handleMarkUpdatedSha(sha: string) {
    if (!updateRepo) return;
    const next: UpdateRepoConfig = {
      ...updateRepo,
      lastKnownSha: sha,
      ignoredSha: undefined,
    };
    setUpdateRepo(next);
    saveUpdateRepoConfig(next);
    setUpdateInfo((prev) => (prev ? { ...prev, updateAvailable: false } : prev));
  }

  useEffect(() => {
    function handlePreviewMessage(event: MessageEvent) {
      if (!event.data || event.data.source !== "orbit-preview") return;
      const level = (event.data.level || "log") as ConsoleEntry["level"];
      const message = String(event.data.message || "");
      setConsoleEntries((prev) => [
        ...prev.slice(-150),
        {
          id: `c_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
          level,
          message,
          timestamp: Date.now(),
        },
      ]);
    }

    window.addEventListener("message", handlePreviewMessage);
    return () => window.removeEventListener("message", handlePreviewMessage);
  }, []);

  const modifiedFiles = useMemo(() => {
    const set = new Set<string>();
    for (const msg of messages) {
      if (msg.changesStatus === "pending" && msg.changes) {
        for (const ch of msg.changes) set.add(ch.path);
      }
    }
    return set;
  }, [messages]);

  const consoleErrors = useMemo(
    () => consoleEntries.filter((e) => e.level === "error").map((e) => e.message),
    [consoleEntries]
  );

  const selectFile = useCallback((path: string) => {
    setActiveFile(path);
    setOpenTabs((prev) => (prev.includes(path) ? prev : [...prev, path]));
    setCenterMode((prev) => (prev === "diff" ? "split" : prev));
  }, []);

  function closeTab(path: string) {
    setOpenTabs((prev) => {
      const next = prev.filter((t) => t !== path);
      if (activeFile === path) {
        setActiveFile(next[next.length - 1] || null);
      }
      return next;
    });
  }

  async function writeToLocalHandleIfConnected(filePath: string, content: string) {
    if (window.orbitDesktop?.isElectron && localFolderPath) {
      await window.orbitDesktop.writeFile(localFolderPath, filePath, content);
      return;
    }
    if (!localDirHandle) return;
    try {
      const parts = filePath.split("/");
      let dir = localDirHandle;
      for (let i = 0; i < parts.length - 1; i++) {
        dir = await dir.getDirectoryHandle(parts[i], { create: true });
      }
      const fileHandle = await dir.getFileHandle(parts[parts.length - 1], {
        create: true,
      });
      const writable = await fileHandle.createWritable();
      await writable.write(content);
      await writable.close();
    } catch {
      // Keep virtual FS intact even if local write fails
    }
  }

  function updateFileContent(path: string, nextValue: string) {
    setFiles((prev) => ({ ...prev, [path]: nextValue }));
    void writeToLocalHandleIfConnected(path, nextValue);
  }

  function createFile(path: string) {
    setFiles((prev) => {
      if (prev[path] !== undefined) return prev;
      return { ...prev, [path]: "" };
    });
    void writeToLocalHandleIfConnected(path, "");
    selectFile(path);
  }

  function handleOpenMemoryFile() {
    const existing = findMemoryFileKey(files);
    if (existing) {
      selectFile(existing);
      setCenterMode((prev) => (prev === "preview" || prev === "diff" ? "split" : prev));
      return;
    }
    const targetPath = "memory.md";
    setFiles((prev) => ({ ...prev, [targetPath]: DEFAULT_MEMORY_MD }));
    void writeToLocalHandleIfConnected(targetPath, DEFAULT_MEMORY_MD);
    selectFile(targetPath);
    setCenterMode((prev) => (prev === "preview" || prev === "diff" ? "split" : prev));
  }

  function deleteFile(path: string) {
    setFiles((prev) => {
      const next = { ...prev };
      delete next[path];
      return next;
    });
    if (window.orbitDesktop?.isElectron && localFolderPath) {
      void window.orbitDesktop.deleteFile(localFolderPath, path);
    }
    closeTab(path);
  }

  function selectProject(projectId: string) {
    const target = projects.find((p) => p.id === projectId);
    if (!target) return;
    setActiveProjectId(target.id);
    setTemplateId(target.templateId);
    setFiles({ ...target.files });
    const keys = Object.keys(target.files);
    const first =
      keys.find((k) => k === "src/App.tsx" || k === "index.html") || keys[0] || null;
    setOpenTabs(first ? [first] : []);
    setActiveFile(first);
    setLocalDirHandle(null);
    setLocalFolderName(null);
    setLocalFolderPath(null);
    setConsoleEntries([]);
    setInspectedDiff(null);
    setMessages([]);
    setCenterMode("split");
    setReloadNonce((n) => n + 1);
  }

  function createProject(name: string, nextTemplateId: string) {
    const tpl = PROJECT_TEMPLATES.find((t) => t.id === nextTemplateId) || PROJECT_TEMPLATES[0];
    const newProj: IdeProject = {
      id: `proj_${Date.now()}`,
      name,
      templateId: tpl.id,
      files: { ...tpl.files },
      updatedAt: Date.now(),
    };
    setProjects((prev) => [newProj, ...prev]);
    setActiveProjectId(newProj.id);
    setTemplateId(tpl.id);
    setFiles({ ...tpl.files });
    setOpenTabs([tpl.defaultOpenFile]);
    setActiveFile(tpl.defaultOpenFile);
    setLocalDirHandle(null);
    setLocalFolderName(null);
    setLocalFolderPath(null);
    setConsoleEntries([]);
    setInspectedDiff(null);
    setMessages([]);
    setCenterMode("split");
    setReloadNonce((n) => n + 1);
  }

  function deleteProject(projectId: string) {
    if (projects.length <= 1) return;
    const remaining = projects.filter((p) => p.id !== projectId);
    setProjects(remaining);
    if (activeProjectId === projectId && remaining[0]) {
      const next = remaining[0];
      setActiveProjectId(next.id);
      setTemplateId(next.templateId);
      setFiles({ ...next.files });
      const keys = Object.keys(next.files);
      const first =
        keys.find((k) => k === "src/App.tsx" || k === "index.html") || keys[0] || null;
      setOpenTabs(first ? [first] : []);
      setActiveFile(first);
      setConsoleEntries([]);
      setInspectedDiff(null);
      setMessages([]);
      setReloadNonce((n) => n + 1);
    }
  }

  async function handleOpenLocalFolder() {
    if (window.orbitDesktop?.isElectron) {
      const res = await window.orbitDesktop.openFolder();
      if (res.canceled || !res.files || !res.folderPath) return;
      const keys = Object.keys(res.files).sort();
      if (keys.length === 0) {
        setNoticeText("A pasta selecionada não possui arquivos de código legíveis.");
        return;
      }
      setFiles(res.files);
      setLocalDirHandle(null);
      setLocalFolderPath(res.folderPath);
      setLocalFolderName(res.folderName || res.folderPath);
      const first =
        keys.find((k) => k === "src/App.tsx" || k === "index.html") || keys[0];
      setOpenTabs([first]);
      setActiveFile(first);
      setNoticeText(`Pasta "${res.folderName}" aberta (${keys.length} arquivos).`);
      setReloadNonce((n) => n + 1);
      return;
    }

    const picker = (
      window as unknown as {
        showDirectoryPicker?: () => Promise<FileSystemDirectoryHandle>;
      }
    ).showDirectoryPicker;

    if (!picker) {
      setNoticeText(
        "Seu navegador ou janela incorporada não suporta File System Access API (showDirectoryPicker). Use o workspace embutido ou execute a versão desktop."
      );
      return;
    }

    try {
      const handle = await picker();
      const loaded: Record<string, string> = {};

      async function walk(dir: FileSystemDirectoryHandle, prefix: string) {
        const entries = (
          dir as unknown as {
            entries: () => AsyncIterable<[string, FileSystemHandle]>;
          }
        ).entries();
        for await (const [name, entry] of entries) {
          if (
            name === "node_modules" ||
            name === ".git" ||
            name === "dist" ||
            name.startsWith(".")
          ) {
            continue;
          }
          const rel = prefix ? `${prefix}/${name}` : name;
          if (entry.kind === "directory") {
            await walk(entry as FileSystemDirectoryHandle, rel);
          } else if (entry.kind === "file") {
            if (Object.keys(loaded).length >= 80) break;
            const file = await (entry as FileSystemFileHandle).getFile();
            if (file.size < 250_000) {
              loaded[rel] = await file.text();
            }
          }
        }
      }

      await walk(handle, "");
      const keys = Object.keys(loaded).sort();
      if (keys.length === 0) {
        setNoticeText("A pasta selecionada não possui arquivos de código legíveis.");
        return;
      }

      setFiles(loaded);
      setLocalDirHandle(handle);
      setLocalFolderName(handle.name);
      const first =
        keys.find((k) => k === "src/App.tsx" || k === "index.html") || keys[0];
      setOpenTabs([first]);
      setActiveFile(first);
      setNoticeText(`Pasta "${handle.name}" conectada (${keys.length} arquivos).`);
      setReloadNonce((n) => n + 1);
    } catch (err) {
      if (err instanceof Error && err.name === "AbortError") return;
      setNoticeText(
        "Não foi possível abrir a pasta local neste contexto (restrição de iframe/permissão). Abra o app em uma aba dedicada ou use o editor embutido."
      );
    }
  }

  function handleExportBundle() {
    const { html } = buildPreviewHtml(files);
    const blob = new Blob([html], { type: "text/html;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${templateId || "orbit-project"}.html`;
    a.click();
    URL.revokeObjectURL(url);
  }

  function applyChanges(messageId: string, changes: ProposedChange[]) {
    setFiles((prev) => {
      const next = { ...prev };
      for (const ch of changes) {
        if (ch.action === "delete") {
          delete next[ch.path];
          if (window.orbitDesktop?.isElectron && localFolderPath) {
            void window.orbitDesktop.deleteFile(localFolderPath, ch.path);
          }
        } else if (ch.after !== null) {
          next[ch.path] = ch.after;
          void writeToLocalHandleIfConnected(ch.path, ch.after);
        }
      }
      return next;
    });

    const firstModified = changes.find((c) => c.action !== "delete");
    if (firstModified) {
      selectFile(firstModified.path);
    }

    setMessages((prev) =>
      prev.map((m) => (m.id === messageId ? { ...m, changesStatus: "applied" } : m))
    );
    setInspectedDiff(null);
    setCenterMode((prev) => (prev === "diff" ? "split" : prev));
    setReloadNonce((n) => n + 1);
  }

  function rejectChanges(messageId: string) {
    setMessages((prev) =>
      prev.map((m) => (m.id === messageId ? { ...m, changesStatus: "rejected" } : m))
    );
    if (inspectedDiff?.messageId === messageId) {
      setInspectedDiff(null);
      setCenterMode("split");
    }
  }

  function revertChanges(messageId: string, changes: ProposedChange[]) {
    setFiles((prev) => {
      const next = { ...prev };
      for (const ch of changes) {
        if (ch.before === null) {
          delete next[ch.path];
          if (window.orbitDesktop?.isElectron && localFolderPath) {
            void window.orbitDesktop.deleteFile(localFolderPath, ch.path);
          }
        } else {
          next[ch.path] = ch.before;
          void writeToLocalHandleIfConnected(ch.path, ch.before);
        }
      }
      return next;
    });
    setMessages((prev) =>
      prev.map((m) => (m.id === messageId ? { ...m, changesStatus: "rejected" } : m))
    );
    if (inspectedDiff?.messageId === messageId) {
      setInspectedDiff(null);
      setCenterMode("split");
    }
    setReloadNonce((n) => n + 1);
  }

  return (
    <div className="h-screen w-screen flex flex-col overflow-hidden bg-slate-50 dark:bg-[#0B0F17] text-slate-900 dark:text-slate-100">
      {/* Top Bar */}
      <header className="h-12 shrink-0 flex items-center justify-between gap-4 px-4 border-b border-slate-200 dark:border-slate-800/90 bg-white dark:bg-[#111622]">
        <div className="flex items-center gap-3 min-w-0">
          <div className="flex items-center gap-2 shrink-0">
            <img
              src="/src/assets/images/orbit_ide_logo_1796942053699.jpg"
              alt="Orbit IDE"
              referrerPolicy="no-referrer"
              className="w-6 h-6 rounded-md object-cover border border-slate-200 dark:border-slate-700/80 bg-[#0B0F17] shrink-0"
            />
            <span className="text-sm font-bold tracking-tight whitespace-nowrap shrink-0">
              Orbit IDE
            </span>
          </div>
          <span className="text-slate-300 dark:text-slate-700 select-none">/</span>
          <select
            aria-label="Selecionar projeto ativo"
            value={activeProjectId}
            onChange={(e) => selectProject(e.target.value)}
            className="text-xs font-medium bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-md px-2.5 py-1.5 text-slate-800 dark:text-slate-200 focus:outline-none focus:border-blue-500 max-w-[180px] truncate"
          >
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={() => setShowNewProjectModal(true)}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
          >
            <FolderPlus className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
            Novo Projeto
          </button>
        </div>

        {/* Workspace View Controls */}
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setShowExplorer((v) => !v)}
            title="Alternar Explorador"
            className={`p-1.5 rounded-md border transition-colors ${
              showExplorer
                ? "border-slate-300 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                : "border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"
            }`}
          >
            <PanelLeft className="w-4 h-4" />
          </button>

          <div className="flex items-center p-0.5 rounded-lg bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
            <button
              type="button"
              onClick={() => setCenterMode("code")}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                centerMode === "code"
                  ? "bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs"
                  : "text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200"
              }`}
            >
              <Code2 className="w-3.5 h-3.5" />
              Código
            </button>
            <button
              type="button"
              onClick={() => setCenterMode("split")}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                centerMode === "split"
                  ? "bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs"
                  : "text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200"
              }`}
            >
              <Columns2 className="w-3.5 h-3.5" />
              Dividido
            </button>
            <button
              type="button"
              onClick={() => setCenterMode("preview")}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                centerMode === "preview"
                  ? "bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs"
                  : "text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200"
              }`}
            >
              <Eye className="w-3.5 h-3.5" />
              Preview
            </button>
          </div>

          <button
            type="button"
            onClick={() => setShowConsole((v) => !v)}
            title="Alternar Console"
            className={`p-1.5 rounded-md border transition-colors ${
              showConsole
                ? "border-slate-300 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                : "border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"
            }`}
          >
            <PanelBottom className="w-4 h-4" />
          </button>
        </div>

        {/* Right Primary Actions */}
        <div className="relative flex items-center gap-2 shrink-0">
          {updateInfo?.updateAvailable && (
            <button
              type="button"
              onClick={() => setShowUpdateModal(true)}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md border border-blue-500/40 bg-blue-500/10 text-blue-600 dark:text-blue-400 hover:bg-blue-500/20 transition-colors whitespace-nowrap shrink-0"
            >
              <ArrowUpCircle className="w-3.5 h-3.5" />
              <span>Atualização</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => setIsDark((d) => !d)}
            aria-label={isDark ? "Mudar para tema claro" : "Mudar para tema escuro"}
            className="p-1.5 rounded-md border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
          >
            {isDark ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          </button>

          <button
            type="button"
            onClick={() => setShowGitHubModal(true)}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
          >
            <Github className="w-3.5 h-3.5" />
            <span>{githubUser ? `@${githubUser.login}` : "GitHub"}</span>
          </button>

          <button
            type="button"
            onClick={() => setShowExportMenu((v) => !v)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md bg-blue-600 hover:bg-blue-500 text-white transition-colors whitespace-nowrap shrink-0"
          >
            <Download className="w-3.5 h-3.5" />
            Baixar
            <ChevronDown className="w-3.5 h-3.5" />
          </button>

          {showExportMenu && (
            <div className="absolute right-0 top-10 z-40 w-72 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111622] shadow-xl py-1">
              <button
                type="button"
                onClick={() => {
                  setShowExportMenu(false);
                  setShowBuildExeModal(true);
                }}
                className="w-full px-3.5 py-2 text-left hover:bg-slate-100 dark:hover:bg-slate-800/70 transition-colors"
              >
                <span className="block text-xs font-medium text-blue-600 dark:text-blue-400">
                  Atualizar e Criar .exe
                </span>
                <span className="block text-[11px] text-slate-500 dark:text-slate-400">
                  Compila o desktop Windows ou baixa pacote 1-clique
                </span>
              </button>
              <a
                href="/api/download-source"
                download="orbit-ide-desktop.zip"
                onClick={() => setShowExportMenu(false)}
                className="block px-3.5 py-2 text-left hover:bg-slate-100 dark:hover:bg-slate-800/70 transition-colors border-t border-slate-200/70 dark:border-slate-800/70"
              >
                <span className="block text-xs font-medium text-slate-900 dark:text-slate-100">
                  Baixar Código Fonte (.zip)
                </span>
                <span className="block text-[11px] text-slate-500 dark:text-slate-400">
                  Inclui Electron para gerar .exe / .dmg
                </span>
              </a>
              <button
                type="button"
                onClick={() => {
                  setShowExportMenu(false);
                  handleExportBundle();
                }}
                className="w-full px-3.5 py-2 text-left hover:bg-slate-100 dark:hover:bg-slate-800/70 transition-colors border-t border-slate-200/70 dark:border-slate-800/70"
              >
                <span className="block text-xs font-medium text-slate-900 dark:text-slate-100">
                  Exportar Preview (.html)
                </span>
                <span className="block text-[11px] text-slate-500 dark:text-slate-400">
                  Baixa apenas o projeto em edição
                </span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setShowExportMenu(false);
                  setShowUpdateModal(true);
                  if (updateRepo) {
                    void runUpdateCheck(updateRepo, appVersion, false);
                  }
                }}
                className="w-full px-3.5 py-2 text-left hover:bg-slate-100 dark:hover:bg-slate-800/70 transition-colors border-t border-slate-200/70 dark:border-slate-800/70"
              >
                <span className="block text-xs font-medium text-slate-900 dark:text-slate-100">
                  Verificar Atualizações (GitHub)
                </span>
                <span className="block text-[11px] text-slate-500 dark:text-slate-400">
                  {updateRepo
                    ? `Monitorando ${updateRepo.owner}/${updateRepo.repo}`
                    : "Configure via GitHub para alertas automáticos"}
                </span>
              </button>
            </div>
          )}
        </div>
      </header>

      {noticeText && (
        <div className="flex items-center justify-between gap-4 px-4 py-2 text-xs bg-blue-500/10 border-b border-blue-500/20 text-blue-700 dark:text-blue-300">
          <span>{noticeText}</span>
          <button
            type="button"
            onClick={() => setNoticeText(null)}
            className="p-0.5 hover:opacity-75"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Main 3-Column IDE Grid */}
      <div className="flex-1 min-h-0 flex">
        {showExplorer && (
          <div className="w-56 shrink-0 h-full">
            <FileExplorer
              files={files}
              activeFile={activeFile}
              modifiedFiles={modifiedFiles}
              onSelectFile={selectFile}
              onCreateFile={createFile}
              onDeleteFile={deleteFile}
              onOpenLocalFolder={handleOpenLocalFolder}
              localFolderName={localFolderName}
            />
          </div>
        )}

        {/* Center: Tabs + Editor/Diff/Preview + Console */}
        <main className="flex-1 min-w-0 flex flex-col h-full">
          {/* File Tabs Bar */}
          <div className="h-9 shrink-0 flex items-center overflow-x-auto border-b border-slate-200 dark:border-slate-800/90 bg-slate-100/60 dark:bg-[#0E131D]">
            {inspectedDiff && (
              <button
                type="button"
                onClick={() => setCenterMode("diff")}
                className={`flex items-center gap-2 px-3 h-full text-xs border-r border-slate-200 dark:border-slate-800 whitespace-nowrap shrink-0 ${
                  centerMode === "diff"
                    ? "bg-white dark:bg-[#0B0F17] text-blue-600 dark:text-blue-400 font-medium"
                    : "text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200"
                }`}
              >
                <span className="font-mono">Diff: {inspectedDiff.change.path}</span>
                <span
                  role="button"
                  tabIndex={0}
                  onClick={(e) => {
                    e.stopPropagation();
                    setInspectedDiff(null);
                    setCenterMode("split");
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.stopPropagation();
                      setInspectedDiff(null);
                      setCenterMode("split");
                    }
                  }}
                  className="text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                >
                  <X className="w-3 h-3" />
                </span>
              </button>
            )}

            {openTabs.map((tabPath) => {
              const isActive = activeFile === tabPath && centerMode !== "diff";
              return (
                <div
                  key={tabPath}
                  className={`group flex items-center gap-2 px-3 h-full text-xs border-r border-slate-200 dark:border-slate-800 whitespace-nowrap shrink-0 ${
                    isActive
                      ? "bg-white dark:bg-[#0B0F17] text-slate-900 dark:text-slate-100 font-medium"
                      : "text-slate-600 dark:text-slate-400 hover:bg-slate-200/40 dark:hover:bg-slate-800/30"
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => selectFile(tabPath)}
                    className="font-mono text-[12px]"
                  >
                    {tabPath}
                  </button>
                  <button
                    type="button"
                    onClick={() => closeTab(tabPath)}
                    aria-label={`Fechar ${tabPath}`}
                    className="text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </div>
              );
            })}
          </div>

          {/* Editor + Preview Area */}
          <div className="flex-1 min-h-0 flex">
            {centerMode === "diff" && inspectedDiff ? (
              <div className="flex-1 min-w-0 h-full">
                <DiffViewer
                  change={inspectedDiff.change}
                  onAccept={() =>
                    applyChanges(inspectedDiff.messageId, [inspectedDiff.change])
                  }
                  onReject={() => rejectChanges(inspectedDiff.messageId)}
                />
              </div>
            ) : (
              <>
                {(centerMode === "code" || centerMode === "split") && (
                  <div
                    className={`h-full min-w-0 ${
                      centerMode === "split"
                        ? "w-1/2 border-r border-slate-200 dark:border-slate-800"
                        : "flex-1"
                    }`}
                  >
                    {activeFile && files[activeFile] !== undefined ? (
                      <CodeEditor
                        filePath={activeFile}
                        content={files[activeFile]}
                        onChange={(val) => updateFileContent(activeFile, val)}
                      />
                    ) : (
                      <div className="h-full flex items-center justify-center text-xs text-slate-500">
                        Selecione um arquivo no Explorador para editar.
                      </div>
                    )}
                  </div>
                )}

                {(centerMode === "preview" || centerMode === "split") && (
                  <div className={centerMode === "split" ? "w-1/2 h-full" : "flex-1 h-full"}>
                    <PreviewPane
                      files={files}
                      reloadNonce={reloadNonce}
                      onReload={() => setReloadNonce((n) => n + 1)}
                    />
                  </div>
                )}
              </>
            )}
          </div>

          {showConsole && (
            <div className="h-44 shrink-0">
              <ConsolePanel
                entries={consoleEntries}
                files={files}
                onClear={() => setConsoleEntries([])}
                onRunCommandOutput={(entry) =>
                  setConsoleEntries((prev) => [
                    ...prev.slice(-150),
                    {
                      ...entry,
                      id: `cmd_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
                      timestamp: Date.now(),
                    },
                  ])
                }
                onSendErrorToAgent={(errMsg) =>
                  setDraftPrompt(`Corrija este erro no console:\n${errMsg}`)
                }
                onSelectFile={selectFile}
              />
            </div>
          )}
        </main>

        {/* Right: Three-Mode Gemini Agent */}
        <div className="w-[360px] shrink-0 h-full">
          <AgentPanel
            files={files}
            activeFile={activeFile}
            consoleErrors={consoleErrors}
            engine={engine}
            onEngineChange={setEngine}
            messages={messages}
            onAddMessage={(msg) => setMessages((prev) => [...prev, msg])}
            onUpdateMessage={(id, updater) =>
              setMessages((prev) => prev.map((m) => (m.id === id ? updater(m) : m)))
            }
            onApplyChanges={applyChanges}
            onRejectChanges={rejectChanges}
            onRevertChanges={revertChanges}
            onInspectDiff={(change, messageId) => {
              setInspectedDiff({ change, messageId });
              setCenterMode("diff");
            }}
            onOpenBridgeHelp={() => setShowBridgeModal(true)}
            onOpenMemoryFile={handleOpenMemoryFile}
            draftPrompt={draftPrompt}
            onDraftPromptChange={setDraftPrompt}
          />
        </div>
      </div>

      <BrowserBridgeModal
        open={showBridgeModal}
        onClose={() => setShowBridgeModal(false)}
      />
      <GitHubModal
        open={showGitHubModal}
        onClose={() => setShowGitHubModal(false)}
        files={files}
        user={githubUser}
        onUserChange={setGithubUser}
        updateRepo={updateRepo}
        onUpdateRepoSaved={handleUpdateRepoSaved}
        onCheckUpdatesNow={() => {
          setShowUpdateModal(true);
          if (updateRepo) {
            void runUpdateCheck(updateRepo, appVersion, false);
          }
        }}
      />
      <NewProjectModal
        open={showNewProjectModal}
        onClose={() => setShowNewProjectModal(false)}
        projects={projects}
        activeProjectId={activeProjectId}
        onCreateProject={createProject}
        onSelectProject={selectProject}
        onDeleteProject={deleteProject}
      />
      <BuildExeModal
        open={showBuildExeModal}
        onClose={() => setShowBuildExeModal(false)}
      />
      <UpdateModal
        open={showUpdateModal}
        onClose={() => setShowUpdateModal(false)}
        updateRepo={updateRepo}
        updateInfo={updateInfo}
        checking={checkingUpdates}
        checkError={updateCheckError}
        onCheckNow={() => {
          if (updateRepo) {
            void runUpdateCheck(updateRepo, appVersion, false);
          }
        }}
        onIgnoreVersion={handleIgnoreUpdateSha}
        onMarkUpdated={handleMarkUpdatedSha}
        onOpenGitHubConfig={() => setShowGitHubModal(true)}
      />
    </div>
  );
}
