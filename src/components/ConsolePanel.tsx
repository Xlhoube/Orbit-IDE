import { useState } from "react";
import { Terminal, Trash2, Wrench } from "lucide-react";
import type { ConsoleEntry } from "@/src/types/ide";

interface ConsolePanelProps {
  entries: ConsoleEntry[];
  files: Record<string, string>;
  onClear: () => void;
  onRunCommandOutput: (entry: Omit<ConsoleEntry, "id" | "timestamp">) => void;
  onSendErrorToAgent: (errorMessage: string) => void;
  onSelectFile: (path: string) => void;
}

export function ConsolePanel({
  entries,
  files,
  onClear,
  onRunCommandOutput,
  onSendErrorToAgent,
  onSelectFile,
}: ConsolePanelProps) {
  const [filter, setFilter] = useState<"all" | "error">("all");
  const [command, setCommand] = useState("");

  const visibleEntries =
    filter === "error" ? entries.filter((e) => e.level === "error") : entries;

  const errorCount = entries.filter((e) => e.level === "error").length;

  function handleCommandSubmit(e: React.FormEvent) {
    e.preventDefault();
    const raw = command.trim();
    if (!raw) return;
    setCommand("");

    onRunCommandOutput({ level: "info", message: `$ ${raw}` });

    const [cmd, ...rest] = raw.split(/\s+/);
    const arg = rest.join(" ");

    if (cmd === "clear") {
      onClear();
      return;
    }

    if (cmd === "help") {
      onRunCommandOutput({
        level: "log",
        message:
          "Comandos disponíveis: ls, cat <arquivo>, open <arquivo>, clear, help",
      });
      return;
    }

    if (cmd === "ls") {
      const list = Object.keys(files).sort().join("  ");
      onRunCommandOutput({ level: "log", message: list || "(vazio)" });
      return;
    }

    if (cmd === "cat" && arg) {
      if (files[arg] !== undefined) {
        onRunCommandOutput({ level: "log", message: files[arg] });
      } else {
        onRunCommandOutput({
          level: "error",
          message: `Arquivo não encontrado: ${arg}`,
        });
      }
      return;
    }

    if (cmd === "open" && arg) {
      if (files[arg] !== undefined) {
        onSelectFile(arg);
        onRunCommandOutput({ level: "info", message: `Aberto ${arg}` });
      } else {
        onRunCommandOutput({
          level: "error",
          message: `Arquivo não encontrado: ${arg}`,
        });
      }
      return;
    }

    onRunCommandOutput({
      level: "warn",
      message: `Comando desconhecido: '${cmd}'. Digite 'help' para ver os comandos.`,
    });
  }

  return (
    <div className="flex flex-col h-full bg-slate-50 dark:bg-[#0D121C] border-t border-slate-200 dark:border-slate-800/90">
      <div className="flex items-center justify-between px-3 py-1.5 border-b border-slate-200 dark:border-slate-800/80 bg-white dark:bg-[#111622]">
        <div className="flex items-center gap-3 text-xs">
          <div className="flex items-center gap-1.5 font-medium text-slate-800 dark:text-slate-200">
            <Terminal className="w-3.5 h-3.5 text-slate-500" />
            <span>Console & Terminal</span>
          </div>

          <div className="flex items-center gap-1 p-0.5 rounded bg-slate-100 dark:bg-slate-900">
            <button
              type="button"
              onClick={() => setFilter("all")}
              className={`px-2 py-0.5 rounded text-[11px] font-medium transition-colors ${
                filter === "all"
                  ? "bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                  : "text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"
              }`}
            >
              Todos ({entries.length})
            </button>
            <button
              type="button"
              onClick={() => setFilter("error")}
              className={`px-2 py-0.5 rounded text-[11px] font-medium transition-colors ${
                filter === "error"
                  ? "bg-white dark:bg-slate-800 text-red-600 dark:text-red-400"
                  : "text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"
              }`}
            >
              Erros ({errorCount})
            </button>
          </div>
        </div>

        <button
          type="button"
          onClick={onClear}
          className="inline-flex items-center gap-1 text-[11px] text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 transition-colors"
        >
          <Trash2 className="w-3 h-3" />
          Limpar
        </button>
      </div>

      <div className="flex-1 overflow-y-auto px-3 py-2 font-mono text-[12px] space-y-1">
        {visibleEntries.length === 0 ? (
          <div className="text-slate-400 dark:text-slate-600 py-2">
            Nenhuma saída no console. Logs do Preview ao Vivo e comandos do terminal aparecem aqui.
          </div>
        ) : (
          visibleEntries.map((entry) => {
            const colorClass =
              entry.level === "error"
                ? "text-red-600 dark:text-red-400"
                : entry.level === "warn"
                ? "text-amber-600 dark:text-amber-400"
                : entry.level === "info"
                ? "text-blue-600 dark:text-blue-400"
                : "text-slate-700 dark:text-slate-300";

            return (
              <div
                key={entry.id}
                className="flex items-start justify-between gap-2 py-0.5 border-b border-slate-200/40 dark:border-slate-800/40 last:border-0"
              >
                <div className={`whitespace-pre-wrap break-all ${colorClass}`}>
                  <span className="text-slate-400 dark:text-slate-600 mr-2 tabular-nums">
                    {new Date(entry.timestamp).toLocaleTimeString("pt-BR", {
                      hour: "2-digit",
                      minute: "2-digit",
                      second: "2-digit",
                    })}
                  </span>
                  {entry.message}
                </div>
                {entry.level === "error" && (
                  <button
                    type="button"
                    onClick={() => onSendErrorToAgent(entry.message)}
                    className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-sans font-medium rounded border border-red-300 dark:border-red-900/60 text-red-700 dark:text-red-300 hover:bg-red-50 dark:hover:bg-red-950/50 shrink-0 whitespace-nowrap"
                  >
                    <Wrench className="w-3 h-3" />
                    Corrigir com Agente
                  </button>
                )}
              </div>
            );
          })
        )}
      </div>

      <form
        onSubmit={handleCommandSubmit}
        className="flex items-center gap-2 px-3 py-1.5 border-t border-slate-200 dark:border-slate-800/80 bg-white dark:bg-[#0B0F17]"
      >
        <span className="font-mono text-xs text-blue-500 select-none">$</span>
        <input
          type="text"
          value={command}
          onChange={(e) => setCommand(e.target.value)}
          placeholder="Digite um comando (ex: ls, cat src/App.tsx, help)..."
          className="flex-1 bg-transparent font-mono text-xs text-slate-800 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-600 focus:outline-none"
        />
      </form>
    </div>
  );
}
