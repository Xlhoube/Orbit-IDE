import { useState } from "react";
import { Check, Copy, Download, X } from "lucide-react";
import {
  CHROME_BRIDGE_EXTENSION_CONTENT,
  CHROME_BRIDGE_EXTENSION_MANIFEST,
} from "@/src/lib/browserGemini";

interface BrowserBridgeModalProps {
  open: boolean;
  onClose: () => void;
}

export function BrowserBridgeModal({ open, onClose }: BrowserBridgeModalProps) {
  const [copiedFile, setCopiedFile] = useState<string | null>(null);

  if (!open) return null;

  async function copyText(id: string, text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedFile(id);
      setTimeout(() => setCopiedFile(null), 1800);
    } catch {
      // Clipboard blocked in some contexts
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="bridge-modal-title"
    >
      <div className="w-full max-w-2xl bg-white dark:bg-[#111622] border border-slate-200 dark:border-slate-800 rounded-xl shadow-2xl overflow-hidden flex flex-col max-h-[85vh]">
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200 dark:border-slate-800">
          <div>
            <h2
              id="bridge-modal-title"
              className="text-base font-semibold text-slate-900 dark:text-slate-100"
            >
              Como usar o Gemini do Navegador no IDE
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Opções nativas e ponte para sua conta do gemini.google.com
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar janela"
            className="p-1.5 rounded-md text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto space-y-5 text-sm text-slate-700 dark:text-slate-300">
          <section className="space-y-1.5">
            <h3 className="font-semibold text-slate-900 dark:text-slate-100">
              1. Gemini Nano integrado ao Chrome (Prompt API)
            </h3>
            <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-400">
              O Chrome Desktop possui o modelo Gemini Nano embarcado via API{" "}
              <code className="font-mono text-blue-600 dark:text-blue-400">
                LanguageModel
              </code>
              . Para ativar manualmente no seu navegador, acesse{" "}
              <code className="font-mono">chrome://flags/#prompt-api-for-gemini-nano</code> e{" "}
              <code className="font-mono">
                chrome://flags/#optimization-guide-on-device-model
              </code>
              , marque como Enabled e reinicie o Chrome.
            </p>
          </section>

          <section className="space-y-2 border-t border-slate-200 dark:border-slate-800 pt-4">
            <h3 className="font-semibold text-slate-900 dark:text-slate-100">
              2. Ponte para Gemini Web (gemini.google.com)
            </h3>
            <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-400">
              Por segurança do navegador (Same-Origin Policy), páginas web não podem ler ou
              injetar texto diretamente na aba do{" "}
              <code className="font-mono">gemini.google.com</code> sem uma extensão. Você
              pode usar a Ponte copiar/colar no painel direito, ou carregar estes 2 arquivos
              como extensão local em{" "}
              <code className="font-mono">chrome://extensions</code> (Modo Desenvolvedor):
            </p>

            <div className="space-y-3 pt-1">
              <div className="border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
                <div className="flex items-center justify-between px-3 py-1.5 bg-slate-50 dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 text-xs">
                  <span className="font-mono font-medium">manifest.json</span>
                  <button
                    type="button"
                    onClick={() =>
                      copyText("manifest", CHROME_BRIDGE_EXTENSION_MANIFEST)
                    }
                    className="inline-flex items-center gap-1 text-blue-600 dark:text-blue-400 hover:underline"
                  >
                    {copiedFile === "manifest" ? (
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
                <pre className="p-3 text-[11.5px] font-mono overflow-x-auto bg-white dark:bg-[#0B0F17] text-slate-700 dark:text-slate-300">
                  {CHROME_BRIDGE_EXTENSION_MANIFEST}
                </pre>
              </div>

              <div className="border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
                <div className="flex items-center justify-between px-3 py-1.5 bg-slate-50 dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 text-xs">
                  <span className="font-mono font-medium">content.js</span>
                  <button
                    type="button"
                    onClick={() => copyText("content", CHROME_BRIDGE_EXTENSION_CONTENT)}
                    className="inline-flex items-center gap-1 text-blue-600 dark:text-blue-400 hover:underline"
                  >
                    {copiedFile === "content" ? (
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
                <pre className="p-3 text-[11.5px] font-mono overflow-x-auto bg-white dark:bg-[#0B0F17] text-slate-700 dark:text-slate-300">
                  {CHROME_BRIDGE_EXTENSION_CONTENT}
                </pre>
              </div>
            </div>
          </section>

          <section className="space-y-2.5 border-t border-slate-200 dark:border-slate-800 pt-4">
            <div className="flex items-center justify-between gap-2">
              <h3 className="font-semibold text-slate-900 dark:text-slate-100">
                3. Gerar Executável Desktop (.exe / .dmg / .AppImage)
              </h3>
              <a
                href="/api/download-source"
                download="orbit-ide-desktop.zip"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md bg-blue-600 hover:bg-blue-500 text-white transition-colors whitespace-nowrap shrink-0"
              >
                <Download className="w-3.5 h-3.5" />
                Baixar Projeto (.zip)
              </a>
            </div>
            <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-400">
              O projeto já inclui a estrutura Electron (<code className="font-mono">electron/main.cjs</code> e{" "}
              <code className="font-mono">electron-builder.json</code>). Depois de baixar e extrair o{" "}
              <code className="font-mono">.zip</code> no seu computador, execute:
            </p>
            <div className="border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
              <div className="flex items-center justify-between px-3 py-1.5 bg-slate-50 dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 text-xs">
                <span className="font-mono font-medium">Terminal local</span>
                <button
                  type="button"
                  onClick={() =>
                    copyText(
                      "electron-cmd",
                      "npm install && npm install -D electron electron-builder && npm run desktop:dist"
                    )
                  }
                  className="inline-flex items-center gap-1 text-blue-600 dark:text-blue-400 hover:underline"
                >
                  {copiedFile === "electron-cmd" ? (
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
              <pre className="p-3 text-[11.5px] font-mono overflow-x-auto bg-white dark:bg-[#0B0F17] text-slate-700 dark:text-slate-300">
                npm install && npm install -D electron electron-builder && npm run desktop:dist
              </pre>
            </div>
          </section>
        </div>

        <div className="flex justify-end px-5 py-3 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0F141F]">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 text-xs font-medium bg-blue-600 hover:bg-blue-500 text-white rounded-md transition-colors"
          >
            Entendi
          </button>
        </div>
      </div>
    </div>
  );
}
