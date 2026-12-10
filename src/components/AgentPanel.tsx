import { useEffect, useRef, useState } from "react";
import {
  ArrowUp,
  BookOpen,
  Check,
  ClipboardPaste,
  Copy,
  FileDiff,
  HelpCircle,
  Loader2,
  X,
} from "lucide-react";
import type {
  AgentEngineMode,
  AgentToolTrace,
  ChatMessage,
  ProposedChange,
} from "@/src/types/ide";
import {
  buildStructuredCodePrompt,
  checkChromeGeminiAvailability,
  parseAgentFileBlocks,
  runChromeGeminiAgent,
  type ChromeNanoStatus,
} from "@/src/lib/browserGemini";

interface AgentPanelProps {
  files: Record<string, string>;
  activeFile: string | null;
  consoleErrors: string[];
  engine: AgentEngineMode;
  onEngineChange: (engine: AgentEngineMode) => void;
  messages: ChatMessage[];
  onAddMessage: (msg: ChatMessage) => void;
  onUpdateMessage: (id: string, updater: (prev: ChatMessage) => ChatMessage) => void;
  onApplyChanges: (messageId: string, changes: ProposedChange[]) => void;
  onRejectChanges: (messageId: string) => void;
  onInspectDiff: (change: ProposedChange, messageId: string) => void;
  onOpenBridgeHelp: () => void;
  onOpenMemoryFile: () => void;
  draftPrompt: string;
  onDraftPromptChange: (val: string) => void;
}

const STARTER_PROMPTS = [
  "Adicione um filtro por status e contador de progresso no app.",
  "Crie um botão de alternar tema claro/escuro mantendo o layout limpo.",
  "Melhore a tipografia, espaçamentos e estados vazios da interface.",
];

export function AgentPanel({
  files,
  activeFile,
  consoleErrors,
  engine,
  onEngineChange,
  messages,
  onAddMessage,
  onUpdateMessage,
  onApplyChanges,
  onRejectChanges,
  onInspectDiff,
  onOpenBridgeHelp,
  onOpenMemoryFile,
  draftPrompt,
  onDraftPromptChange,
}: AgentPanelProps) {
  const [isRunning, setIsRunning] = useState(false);
  const [liveStatus, setLiveStatus] = useState<string | null>(null);
  const [chromeStatus, setChromeStatus] = useState<{
    status: ChromeNanoStatus;
    detail: string;
  }>({ status: "unavailable", detail: "Verificando Gemini Nano..." });

  // Web Bridge state
  const [generatedWebPrompt, setGeneratedWebPrompt] = useState<string | null>(null);
  const [copiedPrompt, setCopiedPrompt] = useState(false);
  const [pastedResponse, setPastedResponse] = useState("");
  const [bridgeError, setBridgeError] = useState<string | null>(null);

  const listEndRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    checkChromeGeminiAvailability().then(setChromeStatus);
  }, []);

  useEffect(() => {
    listEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, liveStatus]);

  async function runIntegratedAgent(userText: string, assistantId: string) {
    const history = messages.slice(-4).map((m) => ({
      role: m.role,
      text: m.text,
    }));

    const resp = await fetch("/api/agent", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        prompt: userText,
        files,
        activeFile,
        consoleErrors,
        history,
      }),
    });

    if (!resp.ok) {
      const errData = await resp.json().catch(() => ({}));
      throw new Error(errData.error || `Erro HTTP ${resp.status}`);
    }

    const reader = resp.body?.getReader();
    if (!reader) throw new Error("Stream indisponível.");

    const decoder = new TextDecoder();
    let buffer = "";
    const collectedTools: AgentToolTrace[] = [];
    const collectedChanges = new Map<string, ProposedChange>();

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      const blocks = buffer.split("\n\n");
      buffer = blocks.pop() || "";

      for (const block of blocks) {
        const eventMatch = block.match(/^event:\s*(.+)$/m);
        const dataMatch = block.match(/^data:\s*(.+)$/m);
        if (!eventMatch || !dataMatch) continue;

        const eventName = eventMatch[1].trim();
        const payload = JSON.parse(dataMatch[1]);

        if (eventName === "status") {
          setLiveStatus(payload.phase || "Processando...");
        } else if (eventName === "tool_call") {
          collectedTools.push({
            id: payload.id || String(collectedTools.length),
            name: payload.name,
            args: payload.args,
            status: "running",
          });
          onUpdateMessage(assistantId, (prev) => ({
            ...prev,
            tools: [...collectedTools],
          }));
        } else if (eventName === "tool_result") {
          const target = collectedTools.find((t) => t.id === payload.id);
          if (target) {
            target.status = payload.ok ? "done" : "error";
            onUpdateMessage(assistantId, (prev) => ({
              ...prev,
              tools: [...collectedTools],
            }));
          }
        } else if (eventName === "file_change") {
          const ch = payload as ProposedChange;
          collectedChanges.set(ch.path, ch);
          onUpdateMessage(assistantId, (prev) => ({
            ...prev,
            changes: Array.from(collectedChanges.values()),
            changesStatus: "pending",
          }));
        } else if (eventName === "done") {
          const finalChanges: ProposedChange[] =
            payload.changes || Array.from(collectedChanges.values());
          onUpdateMessage(assistantId, (prev) => ({
            ...prev,
            text: payload.message || "Concluído.",
            changes: finalChanges,
            changesStatus: finalChanges.length > 0 ? "pending" : undefined,
          }));
        } else if (eventName === "error") {
          throw new Error(payload.error || "Erro na execução do agente.");
        }
      }
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const userText = draftPrompt.trim();
    if (!userText || isRunning) return;

    setBridgeError(null);

    if (engine === "web-bridge") {
      const prompt = buildStructuredCodePrompt(
        userText,
        files,
        activeFile,
        consoleErrors
      );
      setGeneratedWebPrompt(prompt);
      if (window.orbitDesktop?.isElectron) {
        const sendRes = await window.orbitDesktop.sendToGeminiWeb(prompt);
        if (!sendRes.ok && sendRes.error) {
          setBridgeError(sendRes.error);
        }
      } else {
        try {
          await navigator.clipboard.writeText(prompt);
          setCopiedPrompt(true);
          setTimeout(() => setCopiedPrompt(false), 2000);
        } catch {
          // User can copy via button
        }
      }
      onAddMessage({
        id: `u_${Date.now()}`,
        role: "user",
        text: userText,
        engine: "web-bridge",
        timestamp: Date.now(),
      });
      onDraftPromptChange("");
      return;
    }

    const userMsg: ChatMessage = {
      id: `u_${Date.now()}`,
      role: "user",
      text: userText,
      engine,
      timestamp: Date.now(),
    };
    const assistantId = `a_${Date.now() + 1}`;
    const placeholderMsg: ChatMessage = {
      id: assistantId,
      role: "assistant",
      text: "",
      engine,
      timestamp: Date.now(),
      tools: [],
    };

    onAddMessage(userMsg);
    onAddMessage(placeholderMsg);
    onDraftPromptChange("");
    setIsRunning(true);
    setLiveStatus(
      engine === "chrome-nano"
        ? "Executando Gemini Nano no navegador..."
        : "Conectando ao agente Gemini..."
    );

    try {
      if (engine === "chrome-nano") {
        const result = await runChromeGeminiAgent(
          userText,
          files,
          activeFile,
          consoleErrors,
          (partial) => {
            onUpdateMessage(assistantId, (prev) => ({
              ...prev,
              text: partial,
            }));
          }
        );
        onUpdateMessage(assistantId, (prev) => ({
          ...prev,
          text: result.explanation,
          changes: result.changes,
          changesStatus: result.changes.length > 0 ? "pending" : undefined,
        }));
      } else {
        await runIntegratedAgent(userText, assistantId);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Erro ao executar agente.";
      onUpdateMessage(assistantId, (prev) => ({
        ...prev,
        text: `Não foi possível concluir: ${msg}`,
      }));
    } finally {
      setIsRunning(false);
      setLiveStatus(null);
    }
  }

  function handleApplyPastedWebResponse() {
    const raw = pastedResponse.trim();
    if (!raw) return;

    const { explanation, changes } = parseAgentFileBlocks(raw, files);
    if (changes.length === 0) {
      setBridgeError(
        "Nenhum bloco <<FILE path=\"...\">> ou bloco de código com nome de arquivo foi encontrado na resposta."
      );
      return;
    }

    setBridgeError(null);
    onAddMessage({
      id: `a_web_${Date.now()}`,
      role: "assistant",
      text: explanation,
      engine: "web-bridge",
      timestamp: Date.now(),
      changes,
      changesStatus: "pending",
    });
    setPastedResponse("");
    setGeneratedWebPrompt(null);
  }

  function formatToolLabel(trace: AgentToolTrace): string {
    const pathArg =
      typeof trace.args?.path === "string" ? ` ${trace.args.path}` : "";
    switch (trace.name) {
      case "list_files":
        return "Listar arquivos do projeto";
      case "read_file":
        return `Ler${pathArg}`;
      case "write_file":
        return `Editar${pathArg}`;
      case "delete_file":
        return `Excluir${pathArg}`;
      case "search_code":
        return `Buscar "${String(trace.args?.query || "")}"`;
      default:
        return trace.name;
    }
  }

  const memoryFileKey = Object.keys(files).find((k) => k.toLowerCase() === "memory.md");

  return (
    <aside className="flex flex-col h-full bg-slate-50/70 dark:bg-[#0F141F] border-l border-slate-200 dark:border-slate-800/90">
      <div className="px-3.5 py-2.5 border-b border-slate-200 dark:border-slate-800/90 space-y-2.5 bg-white dark:bg-[#111622]">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-semibold text-slate-900 dark:text-slate-100">
            Agente de Programação
          </span>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onOpenMemoryFile}
              title={
                memoryFileKey
                  ? `Abrir ${memoryFileKey} (memória persistente do agente)`
                  : "Criar memory.md (memória persistente estilo Antigravity)"
              }
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-slate-200 dark:border-slate-800 text-[11px] font-mono text-slate-700 dark:text-slate-300 hover:border-blue-500/60 hover:text-blue-600 dark:hover:text-blue-400 transition-colors whitespace-nowrap"
            >
              <BookOpen className="w-3 h-3 text-blue-500" />
              {memoryFileKey || "memory.md"}
            </button>
            <button
              type="button"
              onClick={onOpenBridgeHelp}
              title="Como usar no browser"
              className="inline-flex items-center gap-1 text-[11px] text-slate-500 hover:text-blue-600 dark:hover:text-blue-400 transition-colors whitespace-nowrap"
            >
              <HelpCircle className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        <div
          className="grid grid-cols-3 gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800"
          role="tablist"
          aria-label="Motor do Agente"
        >
          <button
            type="button"
            role="tab"
            aria-selected={engine === "integrated"}
            onClick={() => onEngineChange("integrated")}
            className={`px-2 py-1.5 text-[11px] font-medium rounded-md transition-colors whitespace-nowrap truncate ${
              engine === "integrated"
                ? "bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs"
                : "text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200"
            }`}
          >
            Integrado
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={engine === "chrome-nano"}
            onClick={() => onEngineChange("chrome-nano")}
            className={`px-2 py-1.5 text-[11px] font-medium rounded-md transition-colors whitespace-nowrap truncate ${
              engine === "chrome-nano"
                ? "bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs"
                : "text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200"
            }`}
          >
            Chrome Nano
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={engine === "web-bridge"}
            onClick={() => onEngineChange("web-bridge")}
            className={`px-2 py-1.5 text-[11px] font-medium rounded-md transition-colors whitespace-nowrap truncate ${
              engine === "web-bridge"
                ? "bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs"
                : "text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200"
            }`}
          >
            Gemini Web
          </button>
        </div>

        {engine === "chrome-nano" && (
          <div className="text-[11px] leading-snug text-slate-600 dark:text-slate-400">
            Status no navegador:{" "}
            <span
              className={
                chromeStatus.status === "available"
                  ? "text-emerald-600 dark:text-emerald-400 font-medium"
                  : chromeStatus.status === "downloadable" ||
                    chromeStatus.status === "downloading"
                  ? "text-amber-600 dark:text-amber-400 font-medium"
                  : "text-red-600 dark:text-red-400 font-medium"
              }
            >
              {chromeStatus.status === "available"
                ? "Disponível"
                : chromeStatus.status === "downloadable"
                ? "Pronto para baixar"
                : chromeStatus.status === "downloading"
                ? "Baixando modelo"
                : "Indisponível"}
            </span>
            <span className="block mt-0.5 text-slate-500">{chromeStatus.detail}</span>
          </div>
        )}

        {engine === "web-bridge" && (
          <p className="text-[11px] leading-snug text-slate-500 dark:text-slate-400">
            Gere o prompt estruturado abaixo, cole na sua aba do{" "}
            <span className="font-mono text-slate-700 dark:text-slate-300">
              gemini.google.com
            </span>{" "}
            e traga a resposta de volta para aplicar os diffs automaticamente.
          </p>
        )}
      </div>

      {/* Chat & Trace Stream */}
      <div className="flex-1 overflow-y-auto p-3.5 space-y-4">
        {messages.length === 0 ? (
          <div className="py-6 space-y-4">
            <div className="space-y-1">
              <p className="text-xs font-medium text-slate-800 dark:text-slate-200">
                Descreva o que deseja programar
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                O agente lê os arquivos do projeto, propõe edições com revisão de diff e
                atualiza o preview ao vivo.
              </p>
            </div>
            <div className="space-y-1.5">
              {STARTER_PROMPTS.map((suggestion) => (
                <button
                  key={suggestion}
                  type="button"
                  onClick={() => onDraftPromptChange(suggestion)}
                  className="w-full text-left px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/60 text-slate-700 dark:text-slate-300 hover:border-blue-500/60 hover:text-blue-600 dark:hover:text-blue-300 transition-colors"
                >
                  {suggestion}
                </button>
              ))}
            </div>
          </div>
        ) : (
          messages.map((msg) => (
            <div key={msg.id} className="space-y-2">
              {msg.role === "user" ? (
                <div className="ml-6 rounded-lg bg-blue-600 text-white px-3 py-2 text-xs leading-relaxed">
                  {msg.text}
                </div>
              ) : (
                <div className="space-y-2.5">
                  {msg.tools && msg.tools.length > 0 && (
                    <div className="border border-slate-200 dark:border-slate-800 rounded-lg bg-white dark:bg-[#111622] divide-y divide-slate-200/70 dark:divide-slate-800/70">
                      {msg.tools.map((t) => (
                        <div
                          key={t.id}
                          className="flex items-center justify-between gap-2 px-2.5 py-1.5 text-[11px] font-mono text-slate-600 dark:text-slate-400"
                        >
                          <span className="truncate">{formatToolLabel(t)}</span>
                          <span className="shrink-0">
                            {t.status === "running" ? (
                              <Loader2 className="w-3 h-3 animate-spin text-blue-500" />
                            ) : t.status === "done" ? (
                              <Check className="w-3 h-3 text-emerald-500" />
                            ) : (
                              <X className="w-3 h-3 text-red-500" />
                            )}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}

                  {msg.text && (
                    <div className="text-xs leading-relaxed text-slate-700 dark:text-slate-200 whitespace-pre-wrap">
                      {msg.text}
                    </div>
                  )}

                  {msg.changes && msg.changes.length > 0 && (
                    <div className="border border-slate-200 dark:border-slate-800 rounded-lg bg-white dark:bg-[#111622] overflow-hidden">
                      <div className="flex items-center justify-between px-3 py-2 border-b border-slate-200 dark:border-slate-800 text-[11px]">
                        <span className="font-medium text-slate-800 dark:text-slate-200 tabular-nums">
                          {msg.changes.length}{" "}
                          {msg.changes.length === 1
                            ? "arquivo alterado"
                            : "arquivos alterados"}
                        </span>
                        <span className="text-slate-500">
                          {msg.changesStatus === "applied"
                            ? "Aplicado"
                            : msg.changesStatus === "rejected"
                            ? "Rejeitado"
                            : "Aguardando revisão"}
                        </span>
                      </div>

                      <div className="divide-y divide-slate-200/60 dark:divide-slate-800/60">
                        {msg.changes.map((ch) => (
                          <button
                            key={ch.path}
                            type="button"
                            onClick={() => onInspectDiff(ch, msg.id)}
                            className="w-full flex items-center justify-between gap-2 px-3 py-1.5 text-left hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors"
                          >
                            <span className="font-mono text-[11.5px] text-slate-800 dark:text-slate-200 truncate">
                              {ch.path}
                            </span>
                            <span className="inline-flex items-center gap-1 text-[11px] text-blue-600 dark:text-blue-400 shrink-0">
                              <FileDiff className="w-3 h-3" />
                              Ver diff
                            </span>
                          </button>
                        ))}
                      </div>

                      {msg.changesStatus === "pending" && (
                        <div className="flex items-center gap-2 px-3 py-2 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/50">
                          <button
                            type="button"
                            onClick={() => onApplyChanges(msg.id, msg.changes!)}
                            className="flex-1 inline-flex items-center justify-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded bg-blue-600 hover:bg-blue-500 text-white transition-colors"
                          >
                            <Check className="w-3.5 h-3.5" />
                            Aceitar todas
                          </button>
                          <button
                            type="button"
                            onClick={() => onRejectChanges(msg.id)}
                            className="px-2.5 py-1.5 text-xs font-medium rounded border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                          >
                            Rejeitar
                          </button>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>
          ))
        )}

        {liveStatus && (
          <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
            <Loader2 className="w-3.5 h-3.5 animate-spin text-blue-500" />
            <span>{liveStatus}</span>
          </div>
        )}

        {/* Web Bridge Interactive Relay Box */}
        {engine === "web-bridge" && (
          <div className="border border-slate-200 dark:border-slate-800 rounded-lg bg-white dark:bg-[#111622] p-3 space-y-2.5">
            {window.orbitDesktop?.isElectron && (
              <div className="flex items-center gap-2 pb-2 border-b border-slate-200 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => void window.orbitDesktop?.openGeminiWeb()}
                  className="flex-1 px-2.5 py-1.5 text-[11px] font-medium rounded-md border border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                >
                  Abrir Gemini Web
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    const res = await window.orbitDesktop?.readGeminiWebLatest();
                    if (!res?.ok || !res.text) {
                      setBridgeError(res?.error || "Não foi possível ler a resposta.");
                      return;
                    }
                    setBridgeError(null);
                    setPastedResponse(res.text);
                  }}
                  className="flex-1 px-2.5 py-1.5 text-[11px] font-medium rounded-md bg-slate-800 dark:bg-slate-700 hover:bg-slate-700 dark:hover:bg-slate-600 text-white transition-colors"
                >
                  Capturar resposta
                </button>
              </div>
            )}

            {generatedWebPrompt && (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="font-medium text-slate-700 dark:text-slate-300">
                    1. Prompt pronto para o Gemini Web
                  </span>
                  <button
                    type="button"
                    onClick={async () => {
                      await navigator.clipboard.writeText(generatedWebPrompt);
                      setCopiedPrompt(true);
                      setTimeout(() => setCopiedPrompt(false), 1800);
                    }}
                    className="inline-flex items-center gap-1 text-blue-600 dark:text-blue-400 hover:underline"
                  >
                    {copiedPrompt ? (
                      <>
                        <Check className="w-3 h-3" /> Copiado
                      </>
                    ) : (
                      <>
                        <Copy className="w-3 h-3" /> Copiar novamente
                      </>
                    )}
                  </button>
                </div>
                <pre className="max-h-24 overflow-y-auto p-2 rounded bg-slate-50 dark:bg-slate-900 font-mono text-[10.5px] text-slate-600 dark:text-slate-400 whitespace-pre-wrap">
                  {generatedWebPrompt.slice(0, 420)}...
                </pre>
              </div>
            )}

            <div className="space-y-1.5">
              <label
                htmlFor="web-bridge-paste"
                className="block text-[11px] font-medium text-slate-700 dark:text-slate-300"
              >
                {generatedWebPrompt
                  ? "2. Cole ou capture a resposta gerada pelo gemini.google.com:"
                  : "Ou cole uma resposta do gemini.google.com para aplicar diffs:"}
              </label>
              <textarea
                id="web-bridge-paste"
                rows={4}
                value={pastedResponse}
                onChange={(e) => setPastedResponse(e.target.value)}
                placeholder='Cole aqui a resposta contendo blocos <<FILE path="...">>...'
                className="w-full rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 p-2 font-mono text-[11px] text-slate-800 dark:text-slate-200 placeholder:text-slate-400 focus:outline-none focus:border-blue-500"
              />
              {bridgeError && (
                <p className="text-[11px] text-red-600 dark:text-red-400">
                  {bridgeError}
                </p>
              )}
              <button
                type="button"
                disabled={!pastedResponse.trim()}
                onClick={handleApplyPastedWebResponse}
                className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md bg-blue-600 hover:bg-blue-500 disabled:opacity-40 text-white transition-colors"
              >
                <ClipboardPaste className="w-3.5 h-3.5" />
                Extrair e Revisar Alterações
              </button>
            </div>
          </div>
        )}

        <div ref={listEndRef} />
      </div>

      {/* Prompt Input Footer */}
      <form
        onSubmit={handleSubmit}
        className="p-3 border-t border-slate-200 dark:border-slate-800/90 bg-white dark:bg-[#111622] space-y-2"
      >
        <div className="flex items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
          <span className="truncate">
            Contexto: {activeFile ? activeFile : "Projeto completo"}
            {memoryFileKey ? ` · ${memoryFileKey} ativo` : ""}
          </span>
          {consoleErrors.length > 0 && (
            <span className="text-red-600 dark:text-red-400 shrink-0 tabular-nums">
              {consoleErrors.length} erro(s) no console
            </span>
          )}
        </div>

        <div className="flex items-end gap-2">
          <textarea
            rows={2}
            value={draftPrompt}
            onChange={(e) => onDraftPromptChange(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                handleSubmit(e);
              }
            }}
            placeholder={
              engine === "web-bridge"
                ? "Descreva a tarefa para gerar o prompt..."
                : "Peça para criar, editar ou corrigir código..."
            }
            className="flex-1 resize-none rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 px-3 py-2 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-blue-500"
          />
          <button
            type="submit"
            disabled={!draftPrompt.trim() || isRunning}
            aria-label="Enviar instrução ao agente"
            className="h-9 px-3 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-40 text-white inline-flex items-center justify-center transition-colors shrink-0"
          >
            {isRunning ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <ArrowUp className="w-4 h-4" />
            )}
          </button>
        </div>
      </form>
    </aside>
  );
}
