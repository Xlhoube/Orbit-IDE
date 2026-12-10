import { useCallback, useEffect, useRef, useState } from "react";
import {
  Check,
  Copy,
  ExternalLink,
  FolderOpen,
  GitBranch,
  Github,
  KeyRound,
  Loader2,
  LogOut,
  Plus,
  RefreshCw,
  Upload,
  X,
} from "lucide-react";
import { isTrustedOAuthOrigin } from "@/src/lib/oauthOrigin";

import type { UpdateRepoConfig } from "@/src/lib/updateConfig";

export interface GitHubUser {
  login: string;
  name: string;
  avatarUrl: string;
  hasWorkflowScope?: boolean;
}

interface GitHubRepo {
  id: number;
  name: string;
  fullName: string;
  owner: string;
  isPrivate: boolean;
  defaultBranch: string;
  htmlUrl: string;
}

interface GitHubModalProps {
  open: boolean;
  onClose: () => void;
  files: Record<string, string>;
  user: GitHubUser | null;
  onUserChange: (user: GitHubUser | null) => void;
  updateRepo: UpdateRepoConfig | null;
  onUpdateRepoSaved: (config: UpdateRepoConfig | null) => void;
  onCheckUpdatesNow: () => void;
}

async function readJsonSafely<T>(res: Response): Promise<T> {
  const raw = await res.text();
  if (!raw.trim()) return {} as T;
  try {
    return JSON.parse(raw) as T;
  } catch {
    if (raw.trim().startsWith("<")) {
      throw new Error(
        "O servidor local retornou HTML em vez de JSON. Recompile ou atualize o aplicativo desktop para ativar a integração GitHub no .exe."
      );
    }
    throw new Error("Resposta inválida recebida do servidor.");
  }
}

export function GitHubModal({
  open,
  onClose,
  files,
  user,
  onUserChange,
  updateRepo,
  onUpdateRepoSaved,
  onCheckUpdatesNow,
}: GitHubModalProps) {
  const isElectron = Boolean(window.orbitDesktop?.isElectron);
  const [desktopTokenMode, setDesktopTokenMode] = useState(isElectron);
  const [desktopToken, setDesktopToken] = useState("");
  const [connecting, setConnecting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copiedCallback, setCopiedCallback] = useState(false);

  const [repos, setRepos] = useState<GitHubRepo[]>([]);
  const [loadingRepos, setLoadingRepos] = useState(false);
  const [selectedRepoFull, setSelectedRepoFull] = useState("");
  const [branch, setBranch] = useState("main");
  const [pushMode, setPushMode] = useState<"workspace" | "self">("workspace");
  const [includeWorkflow, setIncludeWorkflow] = useState(true);
  const [needsWorkflowReauth, setNeedsWorkflowReauth] = useState(false);
  const [needsSourceFolder, setNeedsSourceFolder] = useState(false);
  const [commitMessage, setCommitMessage] = useState("Atualizar projeto pelo Orbit IDE");

  const [showNewRepo, setShowNewRepo] = useState(false);
  const [manualRepoMode, setManualRepoMode] = useState(false);
  const [newRepoName, setNewRepoName] = useState("");
  const [newRepoPrivate, setNewRepoPrivate] = useState(true);
  const [creatingRepo, setCreatingRepo] = useState(false);

  const [pushing, setPushing] = useState(false);
  const [pushResult, setPushResult] = useState<{
    commitUrl: string;
    repoUrl: string;
    branch: string;
    filesPushed: number;
    mode: "workspace" | "self";
  } | null>(null);

  const popupRef = useRef<Window | null>(null);
  const pollTimerRef = useRef<number | null>(null);

  const callbackUrl =
    typeof window !== "undefined" ? `${window.location.origin}/auth/callback` : "/auth/callback";

  const stopPolling = useCallback(() => {
    if (pollTimerRef.current !== null) {
      window.clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  }, []);

  const refreshAuthAndRepos = useCallback(async () => {
    try {
      const statusRes = await fetch("/api/auth/status", { credentials: "include" });
      if (!statusRes.ok) return;
      const data = await readJsonSafely<{
        connected: boolean;
        desktopTokenMode?: boolean;
        user?: GitHubUser;
      }>(statusRes);
      if (data.desktopTokenMode) {
        setDesktopTokenMode(true);
      }
      if (data.connected && data.user) {
        onUserChange(data.user);
      } else {
        onUserChange(null);
      }
    } catch {
      // Ignore transient check errors
    }
  }, [onUserChange]);

  const loadRepos = useCallback(async () => {
    setLoadingRepos(true);
    setError(null);
    try {
      const res = await fetch("/api/github/repos", { credentials: "include" });
      const data = await readJsonSafely<{ repos?: GitHubRepo[]; error?: string }>(res);
      if (!res.ok) {
        throw new Error(data.error || "Erro ao carregar repositórios.");
      }
      const list = data.repos || [];
      setRepos(list);
      if (list.length > 0 && !selectedRepoFull) {
        setSelectedRepoFull(list[0].fullName);
        setBranch(list[0].defaultBranch || "main");
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Erro ao buscar repositórios.");
    } finally {
      setLoadingRepos(false);
    }
  }, [selectedRepoFull]);

  useEffect(() => {
    if (open && user) {
      void loadRepos();
    }
  }, [open, user, loadRepos]);

  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      if (!isTrustedOAuthOrigin(event.origin)) return;
      if (!popupRef.current || event.source !== popupRef.current) return;

      if (event.data?.type === "OAUTH_AUTH_SUCCESS") {
        stopPolling();
        popupRef.current = null;
        setConnecting(false);
        setError(null);
        void refreshAuthAndRepos();
      } else if (event.data?.type === "OAUTH_AUTH_ERROR") {
        stopPolling();
        popupRef.current = null;
        setConnecting(false);
        setError(event.data.error || "Falha ao autenticar no GitHub.");
      }
    };

    window.addEventListener("message", handleMessage);
    return () => {
      window.removeEventListener("message", handleMessage);
      stopPolling();
    };
  }, [refreshAuthAndRepos, stopPolling]);

  if (!open) return null;

  async function handleConnect() {
    setError(null);
    setConnecting(true);
    try {
      const response = await fetch("/api/auth/url", { credentials: "include" });
      const data = await readJsonSafely<{
        url?: string;
        desktopTokenMode?: boolean;
        error?: string;
      }>(response);

      if (data.desktopTokenMode) {
        setDesktopTokenMode(true);
        setConnecting(false);
        return;
      }

      if (!response.ok || !data.url) {
        throw new Error(data.error || "Não foi possível iniciar o OAuth do GitHub.");
      }

      const popup = window.open(data.url, "oauth_popup", "width=600,height=700");
      if (!popup) {
        setConnecting(false);
        setError("Permita popups para este site para conectar sua conta do GitHub.");
        return;
      }

      popupRef.current = popup;
      stopPolling();
      pollTimerRef.current = window.setInterval(async () => {
        if (!popup.closed) return;
        stopPolling();
        popupRef.current = null;
        setConnecting(false);
        await refreshAuthAndRepos();
      }, 500);
    } catch (err) {
      setConnecting(false);
      setError(err instanceof Error ? err.message : "Erro ao conectar GitHub.");
    }
  }

  async function handleConnectDesktopToken(e: React.FormEvent) {
    e.preventDefault();
    const token = desktopToken.trim();
    if (!token || connecting) return;

    setError(null);
    setConnecting(true);
    try {
      const res = await fetch("/api/auth/token", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token }),
      });
      const data = await readJsonSafely<{
        ok?: boolean;
        user?: GitHubUser;
        error?: string;
      }>(res);
      if (!res.ok || !data.user) {
        throw new Error(data.error || "Falha ao autenticar token do GitHub.");
      }
      setDesktopToken("");
      onUserChange(data.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Erro ao validar token do GitHub.");
    } finally {
      setConnecting(false);
    }
  }

  function handleOpenTokenPage() {
    const url =
      "https://github.com/settings/tokens/new?description=Orbit+IDE&scopes=repo,workflow,read:user";
    if (window.orbitDesktop?.openExternal) {
      void window.orbitDesktop.openExternal(url);
    } else {
      window.open(url, "_blank", "noopener,noreferrer");
    }
  }

  async function handleLogout() {
    setError(null);
    setPushResult(null);
    try {
      await fetch("/api/auth/logout", {
        method: "POST",
        credentials: "include",
      });
      onUserChange(null);
      setRepos([]);
      setSelectedRepoFull("");
    } catch {
      setError("Erro ao desconectar conta.");
    }
  }

  async function handleCreateRepo(e: React.FormEvent) {
    e.preventDefault();
    const clean = newRepoName.trim();
    if (!clean || creatingRepo) return;
    setCreatingRepo(true);
    setError(null);
    try {
      const res = await fetch("/api/github/repos", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: clean,
          isPrivate: newRepoPrivate,
        }),
      });
      const data = await readJsonSafely<{ repo?: GitHubRepo; error?: string }>(res);
      if (!res.ok || !data.repo) {
        throw new Error(data.error || "Erro ao criar repositório.");
      }
      setRepos((prev) => [data.repo!, ...prev]);
      setSelectedRepoFull(data.repo.fullName);
      setBranch(data.repo.defaultBranch || "main");
      setNewRepoName("");
      setShowNewRepo(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Erro ao criar repositório.");
    } finally {
      setCreatingRepo(false);
    }
  }

  async function executePush(withWorkflow = includeWorkflow) {
    if (!selectedRepoFull || pushing) return;

    const repoObj = repos.find((r) => r.fullName === selectedRepoFull);
    const [owner, repo] = selectedRepoFull.split("/");
    if (!owner || !repo) return;

    const targetOwner = repoObj?.owner || owner;
    const targetRepo = repoObj?.name || repo;
    const targetBranch = branch.trim() || "main";

    setPushing(true);
    setError(null);
    setNeedsWorkflowReauth(false);
    setNeedsSourceFolder(false);
    setPushResult(null);

    try {
      const endpoint = pushMode === "self" ? "/api/github/push-self" : "/api/github/push";
      const payload =
        pushMode === "self"
          ? {
              owner: targetOwner,
              repo: targetRepo,
              branch: targetBranch,
              message: commitMessage.trim() || "Atualizar código do Orbit IDE",
              includeWorkflow: withWorkflow,
            }
          : {
              owner: targetOwner,
              repo: targetRepo,
              branch: targetBranch,
              message: commitMessage.trim() || "Atualizar projeto pelo Orbit IDE",
              files,
            };

      const res = await fetch(endpoint, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await readJsonSafely<{
        ok?: boolean;
        commitSha?: string;
        commitUrl?: string;
        repoUrl?: string;
        branch?: string;
        filesPushed?: number;
        error?: string;
        requiresReauth?: boolean;
        needsSourceFolder?: boolean;
      }>(res);
      if (!res.ok || !data.ok) {
        if (data.requiresReauth) {
          setNeedsWorkflowReauth(true);
        }
        if (data.needsSourceFolder) {
          setNeedsSourceFolder(true);
        }
        throw new Error(data.error || "Falha ao enviar para o repositório.");
      }

      if (pushMode === "self") {
        onUpdateRepoSaved({
          owner: targetOwner,
          repo: targetRepo,
          branch: data.branch || targetBranch,
          lastKnownSha: data.commitSha,
        });
      }

      setPushResult({
        commitUrl: data.commitUrl || "",
        repoUrl: data.repoUrl || "",
        branch: data.branch || targetBranch,
        filesPushed: data.filesPushed || Object.keys(files).length,
        mode: pushMode,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Erro ao enviar arquivos.");
    } finally {
      setPushing(false);
    }
  }

  async function handlePush(e: React.FormEvent) {
    e.preventDefault();
    await executePush(includeWorkflow);
  }

  const fileCount = Object.keys(files).length;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="github-modal-title"
    >
      <div className="w-full max-w-lg bg-white dark:bg-[#111622] border border-slate-200 dark:border-slate-800 rounded-xl shadow-2xl overflow-hidden flex flex-col max-h-[90vh]">
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200 dark:border-slate-800">
          <div className="flex items-center gap-2.5">
            <Github className="w-4 h-4 text-slate-800 dark:text-slate-100" />
            <h2
              id="github-modal-title"
              className="text-base font-semibold text-slate-900 dark:text-slate-100"
            >
              GitHub · Enviar para Repositório
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar"
            className="p-1.5 rounded-md text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto space-y-4 text-sm">
          {error && (
            <div
              role="alert"
              className="px-3 py-2.5 rounded-lg border border-red-300 dark:border-red-900/60 bg-red-50 dark:bg-red-950/40 text-xs text-red-700 dark:text-red-300 space-y-2"
            >
              <div>{error}</div>
              {needsWorkflowReauth && (
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={desktopTokenMode ? handleLogout : handleConnect}
                    disabled={connecting}
                    className="px-2.5 py-1 text-[11px] font-medium rounded bg-slate-900 dark:bg-blue-600 text-white hover:opacity-90"
                  >
                    {desktopTokenMode
                      ? "Trocar token (com workflow)"
                      : "Autorizar permissão workflow"}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setIncludeWorkflow(false);
                      void executePush(false);
                    }}
                    disabled={pushing}
                    className="px-2.5 py-1 text-[11px] font-medium rounded border border-red-300 dark:border-red-800 text-red-800 dark:text-red-200 hover:bg-red-100 dark:hover:bg-red-900/40"
                  >
                    Enviar sem .github/workflows
                  </button>
                </div>
              )}
              {needsSourceFolder && window.orbitDesktop?.selectSourceRoot && (
                <div className="pt-1">
                  <button
                    type="button"
                    onClick={async () => {
                      const picked = await window.orbitDesktop?.selectSourceRoot?.();
                      if (picked?.ok) {
                        setNeedsSourceFolder(false);
                        setError(null);
                      } else if (picked?.error) {
                        setError(picked.error);
                      }
                    }}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-medium rounded bg-blue-600 hover:bg-blue-500 text-white"
                  >
                    <FolderOpen className="w-3 h-3" />
                    Selecionar pasta do Orbit IDE
                  </button>
                </div>
              )}
            </div>
          )}

          {!user ? (
            desktopTokenMode ? (
              <form onSubmit={handleConnectDesktopToken} className="space-y-3.5">
                <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-400">
                  No aplicativo Desktop (.exe), conecte sua conta usando um{" "}
                  <strong>Token de Acesso Pessoal do GitHub</strong> (armazenado
                  criptografado localmente pelo sistema).
                </p>

                <button
                  type="button"
                  onClick={handleOpenTokenPage}
                  className="w-full inline-flex items-center justify-center gap-2 px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-200 transition-colors"
                >
                  <ExternalLink className="w-3.5 h-3.5 text-blue-500" />
                  1. Gerar Token no GitHub (repo + workflow)
                </button>

                <div className="space-y-1.5">
                  <label
                    htmlFor="gh-desktop-token"
                    className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                  >
                    2. Cole seu token gerado:
                  </label>
                  <div className="relative">
                    <KeyRound className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      id="gh-desktop-token"
                      type="password"
                      value={desktopToken}
                      onChange={(e) => setDesktopToken(e.target.value)}
                      placeholder="ghp_... ou github_pat_..."
                      className="w-full pl-8 pr-3 py-2 text-xs font-mono rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 text-slate-900 dark:text-slate-100 focus:outline-none focus:border-blue-500"
                    />
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={!desktopToken.trim() || connecting}
                  className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-medium rounded-lg bg-slate-900 dark:bg-blue-600 hover:bg-slate-800 dark:hover:bg-blue-500 text-white transition-colors disabled:opacity-50"
                >
                  {connecting ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      Validando token...
                    </>
                  ) : (
                    <>
                      <Github className="w-4 h-4" />
                      Conectar conta GitHub
                    </>
                  )}
                </button>
              </form>
            ) : (
              <div className="space-y-4">
                <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-400">
                  Conecte sua conta do GitHub via OAuth 2.0 para listar seus repositórios,
                  criar novos repositórios e enviar os arquivos do projeto diretamente como
                  commits.
                </p>

                <button
                  type="button"
                  onClick={handleConnect}
                  disabled={connecting}
                  className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-medium rounded-lg bg-slate-900 dark:bg-blue-600 hover:bg-slate-800 dark:hover:bg-blue-500 text-white transition-colors disabled:opacity-50"
                >
                  {connecting ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      Conectando no GitHub...
                    </>
                  ) : (
                    <>
                      <Github className="w-4 h-4" />
                      Conectar conta GitHub
                    </>
                  )}
                </button>

                <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-1.5">
                  <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
                    <span>URL de Callback para o GitHub OAuth App:</span>
                    <button
                      type="button"
                      onClick={async () => {
                        await navigator.clipboard.writeText(callbackUrl);
                        setCopiedCallback(true);
                        setTimeout(() => setCopiedCallback(false), 1800);
                      }}
                      className="inline-flex items-center gap-1 text-blue-600 dark:text-blue-400 hover:underline"
                    >
                      {copiedCallback ? (
                        <>
                          <Check className="w-3 h-3" /> Copiado
                        </>
                      ) : (
                        <>
                          <Copy className="w-3 h-3" /> Copiar
                        </>
                      )}
                    </button>
                  </div>
                  <code className="block p-2 rounded bg-slate-100 dark:bg-slate-900 font-mono text-[11px] text-slate-700 dark:text-slate-300 break-all">
                    {callbackUrl}
                  </code>
                </div>
              </div>
            )
          ) : (
            <div className="space-y-4">
              {/* Connected User Bar */}
              <div className="flex items-center justify-between gap-3 pb-3 border-b border-slate-200 dark:border-slate-800">
                <div className="flex items-center gap-2.5 min-w-0">
                  {user.avatarUrl && (
                    <img
                      src={user.avatarUrl}
                      alt={user.login}
                      referrerPolicy="no-referrer"
                      className="w-7 h-7 rounded-full border border-slate-200 dark:border-slate-700 shrink-0"
                    />
                  )}
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                      {user.name}
                    </div>
                    <div className="text-[11px] font-mono text-slate-500 truncate">
                      @{user.login}
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={handleLogout}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs rounded-md border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors shrink-0"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  Desconectar
                </button>
              </div>

              {/* Push Mode Switcher */}
              <div className="space-y-1.5">
                <span className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  O que enviar para o GitHub
                </span>
                <div className="grid grid-cols-2 p-0.5 rounded-lg bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                  <button
                    type="button"
                    onClick={() => {
                      setPushMode("workspace");
                      setCommitMessage("Atualizar projeto pelo Orbit IDE");
                    }}
                    className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors ${
                      pushMode === "workspace"
                        ? "bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs"
                        : "text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200"
                    }`}
                  >
                    Projeto do Editor
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setPushMode("self");
                      setCommitMessage("Atualizar código do Orbit IDE");
                    }}
                    className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors ${
                      pushMode === "self"
                        ? "bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs"
                        : "text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200"
                    }`}
                  >
                    Código do Orbit IDE
                  </button>
                </div>
                {pushMode === "self" && (
                  <div className="space-y-2 pt-1">
                    <p className="text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
                      Envia todo o código-fonte do Orbit IDE (incluindo Electron, fluxo{" "}
                      <code className="font-mono">.exe</code> no GitHub Actions e logotipo) e ativa o popup automático de atualização neste repositório.
                    </p>
                    <label className="inline-flex items-center gap-2 text-[11px] text-slate-600 dark:text-slate-300">
                      <input
                        type="checkbox"
                        checked={includeWorkflow}
                        onChange={(e) => setIncludeWorkflow(e.target.checked)}
                        className="rounded border-slate-300 dark:border-slate-700"
                      />
                      Incluir workflow de build .exe (<code className="font-mono">.github/workflows/</code>)
                    </label>
                    {includeWorkflow && user.hasWorkflowScope === false && (
                      <div className="p-2.5 rounded-lg border border-amber-300 dark:border-amber-800/70 bg-amber-50 dark:bg-amber-950/30 text-[11px] text-amber-800 dark:text-amber-300 flex items-center justify-between gap-2">
                        <span>
                          Sua conexão atual não tem permissão <code className="font-mono">workflow</code>.
                        </span>
                        <button
                          type="button"
                          onClick={handleConnect}
                          disabled={connecting}
                          className="px-2 py-1 rounded bg-amber-600 hover:bg-amber-500 text-white font-medium shrink-0"
                        >
                          Autorizar agora
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* Repo Selection or Creation */}
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <label
                    htmlFor="gh-repo-select"
                    className="text-xs font-medium text-slate-700 dark:text-slate-300"
                  >
                    Repositório de destino
                  </label>
                  <div className="flex items-center gap-3">
                    {!showNewRepo && (
                      <button
                        type="button"
                        onClick={() => {
                          setManualRepoMode((v) => {
                            const next = !v;
                            if (next && !selectedRepoFull.includes("/")) {
                              setSelectedRepoFull(`${user.login}/Orbit`);
                            }
                            return next;
                          });
                        }}
                        className="text-[11px] text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200 hover:underline"
                      >
                        {manualRepoMode ? "Usar lista" : "Digitar dono/repo"}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        setShowNewRepo((v) => {
                          const next = !v;
                          if (next && !newRepoName && pushMode === "self") {
                            setNewRepoName("Orbit");
                          }
                          return next;
                        });
                      }}
                      className="inline-flex items-center gap-1 text-[11px] font-medium text-blue-600 dark:text-blue-400 hover:underline"
                    >
                      <Plus className="w-3 h-3" />
                      {showNewRepo ? "Cancelar novo" : "Criar novo repositório"}
                    </button>
                  </div>
                </div>

                {showNewRepo ? (
                  <form
                    onSubmit={handleCreateRepo}
                    className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 space-y-2.5"
                  >
                    <input
                      type="text"
                      value={newRepoName}
                      onChange={(e) => setNewRepoName(e.target.value)}
                      placeholder="Orbit"
                      className="w-full px-3 py-1.5 text-xs font-mono rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:border-blue-500"
                    />
                    <div className="flex items-center justify-between">
                      <label className="inline-flex items-center gap-2 text-xs text-slate-600 dark:text-slate-400">
                        <input
                          type="checkbox"
                          checked={newRepoPrivate}
                          onChange={(e) => setNewRepoPrivate(e.target.checked)}
                          className="rounded border-slate-300 dark:border-slate-700"
                        />
                        Repositório privado
                      </label>
                      <button
                        type="submit"
                        disabled={!newRepoName.trim() || creatingRepo}
                        className="px-3 py-1.5 text-xs font-medium rounded-md bg-blue-600 hover:bg-blue-500 disabled:opacity-40 text-white transition-colors"
                      >
                        {creatingRepo ? "Criando..." : "Criar"}
                      </button>
                    </div>
                  </form>
                ) : manualRepoMode ? (
                  <div className="flex items-center gap-2">
                    <input
                      id="gh-repo-select"
                      type="text"
                      value={selectedRepoFull}
                      onChange={(e) => setSelectedRepoFull(e.target.value)}
                      placeholder={`${user.login}/Orbit`}
                      className="flex-1 min-w-0 px-3 py-2 text-xs font-mono rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 text-slate-900 dark:text-slate-100 focus:outline-none focus:border-blue-500"
                    />
                  </div>
                ) : (
                  <div className="flex items-center gap-2">
                    <select
                      id="gh-repo-select"
                      value={selectedRepoFull}
                      disabled={loadingRepos}
                      onChange={(e) => {
                        const val = e.target.value;
                        setSelectedRepoFull(val);
                        const found = repos.find((r) => r.fullName === val);
                        if (found) setBranch(found.defaultBranch || "main");
                      }}
                      className="flex-1 min-w-0 px-3 py-2 text-xs font-mono rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 text-slate-900 dark:text-slate-100 focus:outline-none focus:border-blue-500"
                    >
                      {loadingRepos ? (
                        <option value="">Carregando repositórios...</option>
                      ) : repos.length === 0 ? (
                        <option value="">Nenhum repositório encontrado</option>
                      ) : (
                        repos.map((r) => (
                          <option key={r.id} value={r.fullName}>
                            {r.fullName} {r.isPrivate ? "(privado)" : "(público)"}
                          </option>
                        ))
                      )}
                    </select>
                    <button
                      type="button"
                      onClick={() => void loadRepos()}
                      disabled={loadingRepos}
                      title="Atualizar lista de repositórios"
                      className="p-2 rounded-md border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 transition-colors shrink-0"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${loadingRepos ? "animate-spin" : ""}`} />
                    </button>
                  </div>
                )}
              </div>

              {/* Push Form */}
              <form onSubmit={handlePush} className="space-y-3">
                <div className="grid grid-cols-3 gap-2.5">
                  <div className="col-span-1 space-y-1">
                    <label
                      htmlFor="gh-branch"
                      className="flex items-center gap-1 text-xs font-medium text-slate-700 dark:text-slate-300"
                    >
                      <GitBranch className="w-3 h-3" />
                      Branch
                    </label>
                    <input
                      id="gh-branch"
                      type="text"
                      value={branch}
                      onChange={(e) => setBranch(e.target.value)}
                      className="w-full px-2.5 py-1.5 text-xs font-mono rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 text-slate-900 dark:text-slate-100 focus:outline-none focus:border-blue-500"
                    />
                  </div>
                  <div className="col-span-2 space-y-1">
                    <label
                      htmlFor="gh-commit-msg"
                      className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                    >
                      Mensagem do commit
                    </label>
                    <input
                      id="gh-commit-msg"
                      type="text"
                      value={commitMessage}
                      onChange={(e) => setCommitMessage(e.target.value)}
                      className="w-full px-2.5 py-1.5 text-xs rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 text-slate-900 dark:text-slate-100 focus:outline-none focus:border-blue-500"
                    />
                  </div>
                </div>

                <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                  <span>
                    {pushMode === "self"
                      ? "Código-fonte completo do Orbit IDE será enviado"
                      : `${fileCount} arquivos no workspace prontos para envio`}
                  </span>
                </div>

                <button
                  type="submit"
                  disabled={
                    !selectedRepoFull ||
                    pushing ||
                    (pushMode === "workspace" && fileCount === 0)
                  }
                  className="w-full inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-medium rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-40 text-white transition-colors"
                >
                  {pushing ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      {pushMode === "self"
                        ? "Enviando código do Orbit IDE..."
                        : `Enviando ${fileCount} arquivos...`}
                    </>
                  ) : (
                    <>
                      <Upload className="w-4 h-4" />
                      {pushMode === "self"
                        ? "Enviar Orbit IDE para o GitHub"
                        : "Enviar Projeto para GitHub (Push)"}
                    </>
                  )}
                </button>
              </form>

              {pushResult && (
                <div className="p-3 rounded-lg border border-emerald-300 dark:border-emerald-900/60 bg-emerald-50 dark:bg-emerald-950/30 space-y-1.5">
                  <div className="text-xs font-medium text-emerald-800 dark:text-emerald-300">
                    Push concluído · {pushResult.filesPushed} arquivos enviados na branch{" "}
                    <code className="font-mono">{pushResult.branch}</code>
                    {pushResult.mode === "self"
                      ? " · Monitoramento de atualizações ativado"
                      : ""}
                  </div>
                  <div className="flex items-center gap-3 text-xs">
                    {pushResult.commitUrl && (
                      <a
                        href={pushResult.commitUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-blue-600 dark:text-blue-400 hover:underline"
                      >
                        Ver commit <ExternalLink className="w-3 h-3" />
                      </a>
                    )}
                    {pushResult.repoUrl && (
                      <a
                        href={pushResult.repoUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-blue-600 dark:text-blue-400 hover:underline"
                      >
                        Abrir repositório <ExternalLink className="w-3 h-3" />
                      </a>
                    )}
                  </div>
                </div>
              )}

              {/* Monitored Auto-Update Repository Status */}
              <div className="pt-3 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                {updateRepo ? (
                  <>
                    <span className="truncate">
                      Auto-update:{" "}
                      <code className="font-mono text-slate-700 dark:text-slate-300">
                        {updateRepo.owner}/{updateRepo.repo} ({updateRepo.branch})
                      </code>
                    </span>
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          onClose();
                          onCheckUpdatesNow();
                        }}
                        className="text-blue-600 dark:text-blue-400 hover:underline"
                      >
                        Verificar agora
                      </button>
                      <button
                        type="button"
                        onClick={() => onUpdateRepoSaved(null)}
                        className="text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"
                      >
                        Desativar
                      </button>
                    </div>
                  </>
                ) : (
                  <div className="flex items-center justify-between w-full gap-2">
                    <span>Auto-update ainda não vinculado a um repositório.</span>
                    {selectedRepoFull && (
                      <button
                        type="button"
                        onClick={() => {
                          const [o, r] = selectedRepoFull.split("/");
                          if (o && r) {
                            onUpdateRepoSaved({
                              owner: o,
                              repo: r,
                              branch: branch.trim() || "main",
                            });
                          }
                        }}
                        className="text-blue-600 dark:text-blue-400 hover:underline shrink-0"
                      >
                        Monitorar selecionado
                      </button>
                    )}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
