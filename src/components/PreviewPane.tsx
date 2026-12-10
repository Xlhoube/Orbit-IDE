import { useMemo, useState } from "react";
import { Monitor, RefreshCw, Smartphone } from "lucide-react";
import { buildPreviewHtml } from "@/src/lib/previewBundler";

interface PreviewPaneProps {
  files: Record<string, string>;
  reloadNonce: number;
  onReload: () => void;
}

export function PreviewPane({ files, reloadNonce, onReload }: PreviewPaneProps) {
  const [viewport, setViewport] = useState<"desktop" | "mobile">("desktop");

  const { html, compileError } = useMemo(() => buildPreviewHtml(files), [files]);

  return (
    <div className="flex flex-col h-full bg-slate-100 dark:bg-[#090D14]">
      <div className="flex items-center justify-between gap-2 px-3 py-2 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111622]">
        <div className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
          <span className="font-medium">Preview ao Vivo</span>
          {compileError && (
            <span className="text-red-600 dark:text-red-400 truncate max-w-xs">
              · Erro de compilação
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <div className="flex items-center p-0.5 rounded-md bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
            <button
              type="button"
              onClick={() => setViewport("desktop")}
              title="Visualização Desktop"
              className={`p-1 rounded transition-colors ${
                viewport === "desktop"
                  ? "bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs"
                  : "text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"
              }`}
            >
              <Monitor className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setViewport("mobile")}
              title="Visualização Mobile (390px)"
              className={`p-1 rounded transition-colors ${
                viewport === "mobile"
                  ? "bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs"
                  : "text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"
              }`}
            >
              <Smartphone className="w-3.5 h-3.5" />
            </button>
          </div>

          <button
            type="button"
            onClick={onReload}
            title="Recarregar Preview"
            className="p-1.5 rounded-md border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
          >
            <RefreshCw className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      <div className="flex-1 min-h-0 flex items-center justify-center overflow-auto p-2">
        <div
          className={`h-full bg-white rounded-md overflow-hidden border border-slate-200 dark:border-slate-800 transition-all ${
            viewport === "mobile" ? "w-[390px] max-w-full shadow-lg" : "w-full"
          }`}
        >
          <iframe
            key={reloadNonce}
            title="Orbit Preview"
            sandbox="allow-scripts allow-forms allow-modals"
            srcDoc={html}
            className="w-full h-full border-0 bg-white"
          />
        </div>
      </div>
    </div>
  );
}
