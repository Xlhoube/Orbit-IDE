import { useState } from "react";
import { Check, Copy, Download, FolderOpen, Hammer, Loader2, X } from "lucide-react";

interface BuildExeModalProps {
  open: boolean;
  onClose: () => void;
}

export function BuildExeModal({ open, onClose }: BuildExeModalProps) {
  const isElectron = Boolean(window.orbitDesktop?.isElectron);
  const [building, setBuilding] = useState(false);
  const [buildOutput, setBuildOutput] = useState<string | null>(null);
  const [buildOk, setBuildOk] = useState<boolean | null>(null);
  const [needsSourceFolder, setNeedsSourceFolder] = useState(false);
  const [copiedCmd, setCopiedCmd] = useState(false);

  if (!open) return null;

  const oneLineCmd =
    "npm install --legacy-peer-deps; npm install -D electron electron-builder --legacy-peer-deps; npm run desktop:dist";

  async function handleDesktopBuild() {
    if (!window.orbitDesktop?.buildDesktopExe || building) return;
    setBuilding(true);
    setNeedsSourceFolder(false);
    setBuildOutput("Atualizando build web e compilando executável em release/...");
    setBuildOk(null);
    try {
      const res = await window.orbitDesktop.buildDesktopExe();
      setBuildOk(res.ok);
      if (res.needsSourceFolder) setNeedsSourceFolder(true);
      setBuildOutput(
        res.ok
          ? res.output || "Executável gerado com sucesso na pasta release/."
          : res.error || "Falha ao compilar o executável."
      );
    } catch (err) {
      setBuildOk(false);
      setBuildOutput(err instanceof Error ? err.message : "Erro ao compilar.");
    } finally {
      setBuilding(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="build-exe-title"
    >
      <div className="w-full max-w-xl bg-white dark:bg-[#111622] border border-slate-200 dark:border-slate-800 rounded-xl shadow-2xl overflow-hidden flex flex-col max-h-[88vh]">
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200 dark:border-slate-800">
          <div className="flex items-center gap-2">
            <Hammer className="w-4 h-4 text-blue-600 dark:text-blue-400" />
            <h2
              id="build-exe-title"
              className="text-base font-semibold text-slate-900 dark:text-slate-100"
            >
              Atualizar e Gerar Executável (.exe)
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
          {isElectron ? (
            <div className="space-y-3">
              <p className="leading-relaxed">
                Você está rodando o Orbit IDE no modo Desktop. Clique abaixo para
                recompilar o aplicativo e gerar o novo instalador{" "}
                <code className="font-mono text-slate-800 dark:text-slate-200">.exe</code>{" "}
                na pasta <code className="font-mono">release/</code>.
              </p>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={building}
                  onClick={handleDesktopBuild}
                  className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white transition-colors"
                >
                  {building ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      Compilando .exe...
                    </>
                  ) : (
                    <>
                      <Hammer className="w-3.5 h-3.5" />
                      Atualizar e Gerar .exe Agora
                    </>
                  )}
                </button>

                {needsSourceFolder && window.orbitDesktop?.selectSourceRoot && (
                  <button
                    type="button"
                    onClick={async () => {
                      const picked = await window.orbitDesktop?.selectSourceRoot?.();
                      if (picked?.ok) {
                        setNeedsSourceFolder(false);
                        setBuildOk(null);
                        setBuildOutput(`Pasta configurada: ${picked.sourceRoot}`);
                      } else if (picked?.error) {
                        setBuildOutput(picked.error);
                      }
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                  >
                    <FolderOpen className="w-3.5 h-3.5" />
                    Selecionar pasta Orbit
                  </button>
                )}

                {buildOk && (
                  <button
                    type="button"
                    onClick={() => void window.orbitDesktop?.openReleaseFolder?.()}
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                  >
                    <FolderOpen className="w-3.5 h-3.5" />
                    Abrir pasta release
                  </button>
                )}
              </div>

              {buildOutput && (
                <pre
                  className={`p-3 rounded-lg border font-mono text-[11px] max-h-48 overflow-auto whitespace-pre-wrap ${
                    buildOk === false
                      ? "border-red-300 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 text-red-700 dark:text-red-300"
                      : "border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] text-slate-700 dark:text-slate-300"
                  }`}
                >
                  {buildOutput}
                </pre>
              )}
            </div>
          ) : (
            <div className="space-y-4">
              <p className="leading-relaxed">
                O servidor web na nuvem não gera binários Windows{" "}
                <code className="font-mono">.exe</code> diretamente no navegador, mas o
                pacote baixado já inclui o script automático{" "}
                <code className="font-mono text-slate-800 dark:text-slate-200">
                  atualizar-e-gerar-exe.bat
                </code>{" "}
                e um workflow do GitHub Actions.
              </p>

              <div className="p-3.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/50 space-y-2.5">
                <div className="font-semibold text-slate-900 dark:text-slate-100">
                  Opção A · No seu Windows (1 clique após baixar)
                </div>
                <ol className="list-decimal list-inside space-y-1 leading-relaxed">
                  <li>Baixe o pacote atualizado abaixo e extraia o arquivo `.zip`.</li>
                  <li>
                    Dê um <strong>duplo clique</strong> em{" "}
                    <code className="font-mono text-slate-800 dark:text-slate-200">
                      atualizar-e-gerar-exe.bat
                    </code>
                    .
                  </li>
                  <li>
                    Ele atualiza as dependências, compila o app e abre a pasta{" "}
                    <code className="font-mono">release\</code> com o seu{" "}
                    <code className="font-mono">.exe</code>.
                  </li>
                </ol>
                <a
                  href="/api/download-source"
                  download="orbit-ide-desktop.zip"
                  className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium rounded-lg bg-blue-600 hover:bg-blue-500 text-white transition-colors"
                >
                  <Download className="w-3.5 h-3.5" />
                  Baixar Pacote Atualizado (.zip + .bat)
                </a>
              </div>

              <div className="p-3.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B0F17] space-y-2">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-slate-900 dark:text-slate-100">
                    Opção B · Comando único no PowerShell
                  </span>
                  <button
                    type="button"
                    onClick={async () => {
                      await navigator.clipboard.writeText(oneLineCmd);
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
                <pre className="p-2.5 rounded bg-slate-50 dark:bg-slate-900 font-mono text-[11px] text-slate-700 dark:text-slate-300 overflow-x-auto">
                  {oneLineCmd}
                </pre>
              </div>
            </div>
          )}
        </div>

        <div className="flex justify-end px-5 py-3 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0F141F]">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
          >
            Fechar
          </button>
        </div>
      </div>
    </div>
  );
}
