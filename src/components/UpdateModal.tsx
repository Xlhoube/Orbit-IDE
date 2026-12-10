import { useState } from "react";
import {
  ArrowUpCircle,
  Check,
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  FolderOpen,
  Hammer,
  Loader2,
  RefreshCw,
  X,
  Zap,
} from "lucide-react";
import type { UpdateCheckResult, UpdateRepoConfig } from "@/src/lib/updateConfig";

interface UpdateModalProps {
  open: boolean;
  onClose: () => void;
  updateRepo: UpdateRepoConfig | null;
  updateInfo: UpdateCheckResult | null;
  checking: boolean;
  checkError: string | null;
  onCheckNow: () => void;
  onIgnoreVersion: (sha: string) => void;
  onMarkUpdated: (sha: string) => void;
  onOpenGitHubConfig: () => void;
}

export function UpdateModal({
  open,
  onClose,
  updateRepo,
  updateInfo,
  checking,
  checkError,
  onCheckNow,
  onIgnoreVersion,
  onMarkUpdated,
  onOpenGitHubConfig,
}: UpdateModalProps) {
  const isElectron = Boolean(window.orbitDesktop?.isElectron);
  const [updatingAuto, setUpdatingAuto] = useState(false);
  const [rebuildExe, setRebuildExe] = useState(true);
  const [autoLog, setAutoLog] = useState<string | null>(null);
  const [autoOk, setAutoOk] = useState<boolean | null>(null);
  const [needsSourceFolder, setNeedsSourceFolder] = useState(false);
  const [showCloudCmd, setShowCloudCmd] = useState(false);
  const [copiedCmd, setCopiedCmd] = useState(false);

  if (!open) return null;

  const autoPowerShellCmd = updateRepo
    ? `cd "C:\\Users\\PC_Suplente\\Desktop\\Projetos Antigravity\\Orbit"; git pull origin ${updateRepo.branch}; npm install --legacy-peer-deps; npm run desktop:dist`
    : `cd "C:\\Users\\PC_Suplente\\Desktop\\Projetos Antigravity\\Orbit"; git pull; npm install --legacy-peer-deps; npm run desktop:dist`;

  function handleOpenExternal(url: string) {
    if (window.orbitDesktop?.openExternal) {
      void window.orbitDesktop.openExternal(url);
    } else {
      window.open(url, "_blank", "noopener,noreferrer");
    }
  }

  function triggerBrowserDownload(url: string, filename?: string) {
    const a = document.createElement("a");
    a.href = url;
    if (filename) a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
  }

  async function handleAutomatedUpdate() {
    if (!updateRepo || updatingAuto) return;

    setUpdatingAuto(true);
    setAutoOk(null);
    setNeedsSourceFolder(false);
    setShowCloudCmd(false);

    if (isElectron && window.orbitDesktop?.updateAndBuildExe) {
      setAutoLog(
        rebuildExe
          ? `Sincronizando ${updateRepo.owner}/${updateRepo.repo} (${updateRepo.branch}), instalando dependências e gerando .exe...`
          : `Sincronizando ${updateRepo.owner}/${updateRepo.repo} (${updateRepo.branch}) e atualizando dependências...`
      );
      try {
        const res = await window.orbitDesktop.updateAndBuildExe({
          owner: updateRepo.owner,
          repo: updateRepo.repo,
          branch: updateRepo.branch,
          buildExe: rebuildExe,
        });
        setAutoOk(res.ok);
        if (res.needsSourceFolder) setNeedsSourceFolder(true);
        setAutoLog(
          res.ok
            ? res.output || "Orbit IDE atualizado automaticamente com sucesso."
            : res.error || "Falha na atualização automática."
        );
        if (res.ok && updateInfo?.remoteSha) {
          onMarkUpdated(updateInfo.remoteSha);
        }
      } catch (err) {
        setAutoOk(false);
        setAutoLog(err instanceof Error ? err.message : "Erro durante atualização.");
      } finally {
        setUpdatingAuto(false);
      }
      return;
    }

    setAutoLog(
      rebuildExe
        ? "Executando atualização automática (git pull + npm install + build .exe)..."
        : "Executando atualização automática (git pull + npm install)..."
    );

    try {
      const res = await fetch("/api/updates/auto-apply", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          owner: updateRepo.owner,
          repo: updateRepo.repo,
          branch: updateRepo.branch,
          buildExe: rebuildExe,
        }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        cloudMode?: boolean;
        output?: string;
        error?: string;
      };

      if (data.cloudMode) {
        // Cloud preview cannot mutate user's Windows disk directly:
        // trigger the direct installer/.zip download automatically and show 1-line PowerShell fallback
        if (updateInfo?.exeDownloadUrl && rebuildExe) {
          triggerBrowserDownload(updateInfo.exeDownloadUrl);
          setAutoOk(true);
          setAutoLog(
            "Download do novo instalador .exe iniciado automaticamente. Se preferir atualizar a pasta local e recompilar via Git, use o comando abaixo:"
          );
        } else {
          triggerBrowserDownload("/api/download-source", "orbit-ide-desktop.zip");
          setAutoOk(true);
          setAutoLog(
            "Download automático de orbit-ide-desktop.zip iniciado (extraia e execute atualizar-e-gerar-exe.bat, ou rode o comando único abaixo na pasta do projeto):"
          );
        }
        setShowCloudCmd(true);
        if (updateInfo?.remoteSha) {
          onMarkUpdated(updateInfo.remoteSha);
        }
        return;
      }

      if (!res.ok || !data.ok) {
        setAutoOk(false);
        setAutoLog(data.error || "Não foi possível concluir a atualização automática.");
        return;
      }

      setAutoOk(true);
      setAutoLog(
        data.output || "Orbit IDE atualizado localmente com sucesso."
      );
      if (updateInfo?.remoteSha) {
        onMarkUpdated(updateInfo.remoteSha);
      }
    } catch (err) {
      setAutoOk(false);
      setAutoLog(err instanceof Error ? err.message : "Erro ao executar atualização.");
    } finally {
      setUpdatingAuto(false);
    }
  }

  const shortRemoteSha = updateInfo?.remoteSha ? updateInfo.remoteSha.slice(0, 7) : "—";
  const formattedDate = updateInfo?.commitDate
    ? new Date(updateInfo.commitDate).toLocaleString("pt-BR")
    : null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="update-modal-title"
    >
      <div className="w-full max-w-lg bg-white dark:bg-[#111622] border border-slate-200 dark:border-slate-800 rounded-xl shadow-2xl overflow-hidden flex flex-col max-h-[90vh]">
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200 dark:border-slate-800">
          <div className="flex items-center gap-2.5">
            {updateInfo?.updateAvailable ? (
              <ArrowUpCircle className="w-4 h-4 text-blue-600 dark:text-blue-400" />
            ) : (
              <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
            )}
            <h2
              id="update-modal-title"
              className="text-base font-semibold text-slate-900 dark:text-slate-100"
            >
              {updateInfo?.updateAvailable
                ? "Nova Atualização Disponível"
                : "Atualizações do Orbit IDE"}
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

        <div className="p-5 overflow-y-auto space-y-4 text-xs text-slate-600 dark:text-slate-400">
          {!updateRepo ? (
            <div className="space-y-3">
              <p className="leading-relaxed">
                Nenhum repositório GitHub está configurado para monitorar atualizações do Orbit IDE ainda.
              </p>
              <p className="leading-relaxed">
                Abra <strong>GitHub</strong> no topo, selecione{" "}
                <strong>Código do Orbit IDE</strong> e envie o aplicativo para o seu repositório — a partir daí, novos commits ou versões exibirão este popup automaticamente.
              </p>
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenGitHubConfig();
                }}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-lg bg-blue-600 hover:bg-blue-500 text-white transition-colors"
              >
                Configurar via GitHub
              </button>
            </div>
          ) : (
            <>
              <div className="p-3.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/50 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-slate-800 dark:text-slate-200 font-medium">
                    {updateRepo.owner}/{updateRepo.repo} ({updateRepo.branch})
                  </span>
                  <button
                    type="button"
                    disabled={checking}
                    onClick={onCheckNow}
                    className="inline-flex items-center gap-1 text-blue-600 dark:text-blue-400 hover:underline disabled:opacity-50"
                  >
                    <RefreshCw className={`w-3 h-3 ${checking ? "animate-spin" : ""}`} />
                    {checking ? "Verificando..." : "Verificar agora"}
                  </button>
                </div>

                {updateInfo && (
                  <div className="grid grid-cols-2 gap-2 pt-2 border-t border-slate-200 dark:border-slate-800 tabular-nums">
                    <div>
                      <div className="text-[11px] text-slate-500">Versão local</div>
                      <div className="font-mono text-slate-900 dark:text-slate-100">
                        v{updateInfo.currentVersion}
                      </div>
                    </div>
                    <div>
                      <div className="text-[11px] text-slate-500">Remoto (GitHub)</div>
                      <div className="font-mono text-slate-900 dark:text-slate-100">
                        {updateInfo.remoteVersion ? `v${updateInfo.remoteVersion}` : "—"}{" "}
                        <span className="text-slate-500">({shortRemoteSha})</span>
                      </div>
                    </div>
                  </div>
                )}

                {updateInfo?.commitMessage && (
                  <div className="pt-2 border-t border-slate-200 dark:border-slate-800 space-y-0.5">
                    <div className="text-[11px] text-slate-500">Último commit no GitHub:</div>
                    <div className="text-slate-800 dark:text-slate-200 font-medium">
                      {updateInfo.commitMessage}
                    </div>
                    {formattedDate && (
                      <div className="text-[11px] text-slate-500 tabular-nums">
                        {formattedDate}
                      </div>
                    )}
                  </div>
                )}
              </div>

              {checkError && (
                <div
                  role="alert"
                  className="px-3 py-2.5 rounded-lg border border-red-300 dark:border-red-900/60 bg-red-50 dark:bg-red-950/40 text-xs text-red-700 dark:text-red-300"
                >
                  {checkError}
                </div>
              )}

              {updateInfo && !updateInfo.updateAvailable && !checkError && (
                <div className="p-3 rounded-lg border border-emerald-300 dark:border-emerald-900/60 bg-emerald-50 dark:bg-emerald-950/30 text-emerald-800 dark:text-emerald-300">
                  Seu Orbit IDE já está na versão mais recente deste repositório.
                </div>
              )}

              {/* Automated 1-Click Update Box */}
              <div className="p-3.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B0F17] space-y-3">
                <label className="inline-flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 select-none">
                  <input
                    type="checkbox"
                    checked={rebuildExe}
                    onChange={(e) => setRebuildExe(e.target.checked)}
                    className="rounded border-slate-300 dark:border-slate-700"
                  />
                  Recompilar executável (.exe) após atualizar
                </label>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={updatingAuto || checking}
                    onClick={handleAutomatedUpdate}
                    className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white transition-colors"
                  >
                    {updatingAuto ? (
                      <>
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        Atualizando automaticamente...
                      </>
                    ) : (
                      <>
                        <Zap className="w-3.5 h-3.5" />
                        Atualizar Automaticamente
                      </>
                    )}
                  </button>

                  {needsSourceFolder && isElectron && window.orbitDesktop?.selectSourceRoot && (
                    <button
                      type="button"
                      onClick={async () => {
                        const picked = await window.orbitDesktop?.selectSourceRoot?.();
                        if (picked?.ok) {
                          setNeedsSourceFolder(false);
                          setAutoOk(null);
                          setAutoLog(`Pasta configurada: ${picked.sourceRoot}`);
                        } else if (picked?.error) {
                          setAutoLog(picked.error);
                        }
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                    >
                      <FolderOpen className="w-3.5 h-3.5" />
                      Selecionar pasta Orbit
                    </button>
                  )}

                  {autoOk && isElectron && rebuildExe && (
                    <button
                      type="button"
                      onClick={() => void window.orbitDesktop?.openReleaseFolder?.()}
                      className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                    >
                      <FolderOpen className="w-3.5 h-3.5" />
                      Abrir pasta release/
                    </button>
                  )}

                  {updateInfo?.exeDownloadUrl && (
                    <button
                      type="button"
                      onClick={() => handleOpenExternal(updateInfo.exeDownloadUrl!)}
                      className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                    >
                      <Hammer className="w-3.5 h-3.5" />
                      Baixar .exe (Release)
                    </button>
                  )}

                  {!isElectron && (
                    <a
                      href="/api/download-source"
                      download="orbit-ide-desktop.zip"
                      className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                    >
                      <Download className="w-3.5 h-3.5" />
                      Baixar .zip
                    </a>
                  )}
                </div>

                {autoLog && (
                  <pre
                    className={`p-3 rounded-lg border font-mono text-[11px] max-h-36 overflow-auto whitespace-pre-wrap ${
                      autoOk === false
                        ? "border-red-300 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 text-red-700 dark:text-red-300"
                        : "border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 text-slate-700 dark:text-slate-300"
                    }`}
                  >
                    {autoLog}
                  </pre>
                )}

                {showCloudCmd && (
                  <div className="space-y-1.5 pt-1">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="font-medium text-slate-700 dark:text-slate-300">
                        Atualização automática no PowerShell (pasta Orbit):
                      </span>
                      <button
                        type="button"
                        onClick={async () => {
                          await navigator.clipboard.writeText(autoPowerShellCmd);
                          setCopiedCmd(true);
                          setTimeout(() => setCopiedCmd(false), 1800);
                        }}
                        className="inline-flex items-center gap-1 text-blue-600 dark:text-blue-400 hover:underline"
                      >
                        {copiedCmd ? (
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
                    <pre className="p-2.5 rounded bg-slate-100 dark:bg-slate-900 font-mono text-[10.5px] text-slate-700 dark:text-slate-300 overflow-x-auto">
                      {autoPowerShellCmd}
                    </pre>
                  </div>
                )}
              </div>
            </>
          )}
        </div>

        <div className="flex items-center justify-between gap-2 px-5 py-3 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0F141F]">
          <div className="flex items-center gap-3">
            {updateInfo?.repoUrl && (
              <button
                type="button"
                onClick={() => handleOpenExternal(updateInfo.repoUrl)}
                className="inline-flex items-center gap-1 text-xs text-blue-600 dark:text-blue-400 hover:underline"
              >
                Abrir no GitHub <ExternalLink className="w-3 h-3" />
              </button>
            )}
            {updateInfo?.updateAvailable && updateInfo.remoteSha && (
              <button
                type="button"
                onClick={() => {
                  onIgnoreVersion(updateInfo.remoteSha);
                  onClose();
                }}
                className="text-xs text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"
              >
                Ignorar esta atualização
              </button>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
          >
            {updateInfo?.updateAvailable ? "Lembrar depois" : "Fechar"}
          </button>
        </div>
      </div>
    </div>
  );
}
