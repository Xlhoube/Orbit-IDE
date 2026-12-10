import type { ProposedChange } from "@/src/types/ide";

export type ChromeNanoStatus = "available" | "downloadable" | "downloading" | "unavailable";

interface ChromeLanguageModelFactory {
  availability?: () => Promise<string>;
  capabilities?: () => Promise<{ available: string }>;
  create: (options?: {
    systemPrompt?: string;
    initialPrompts?: Array<{ role: "system" | "user" | "assistant"; content: string }>;
  }) => Promise<{
    prompt: (text: string) => Promise<string>;
    promptStreaming?: (text: string) => AsyncIterable<string>;
    destroy?: () => void;
  }>;
}

function getChromeLanguageModelFactory(): ChromeLanguageModelFactory | null {
  const g = globalThis as unknown as {
    LanguageModel?: ChromeLanguageModelFactory;
    ai?: { languageModel?: ChromeLanguageModelFactory };
  };
  return g.LanguageModel || g.ai?.languageModel || null;
}

export async function checkChromeGeminiAvailability(): Promise<{
  status: ChromeNanoStatus;
  detail: string;
}> {
  const factory = getChromeLanguageModelFactory();
  if (!factory) {
    return {
      status: "unavailable",
      detail:
        "API Prompt (Gemini Nano) não detectada neste navegador. Disponível no Google Chrome Desktop com flags de IA integrada ativadas.",
    };
  }

  try {
    if (factory.availability) {
      const avail = await factory.availability();
      if (avail === "available" || avail === "readily") {
        return {
          status: "available",
          detail: "Gemini Nano pronto localmente no seu navegador Chrome.",
        };
      }
      if (avail === "downloadable" || avail === "after-download") {
        return {
          status: "downloadable",
          detail:
            "Modelo Gemini Nano disponível para download no Chrome. Ao enviar a primeira tarefa, o navegador iniciará o download.",
        };
      }
      if (avail === "downloading") {
        return {
          status: "downloading",
          detail: "O Chrome está baixando o modelo Gemini Nano em segundo plano.",
        };
      }
    }

    if (factory.capabilities) {
      const cap = await factory.capabilities();
      if (cap.available === "readily") {
        return {
          status: "available",
          detail: "Gemini Nano pronto localmente no seu navegador Chrome.",
        };
      }
      if (cap.available === "after-download") {
        return {
          status: "downloadable",
          detail: "Gemini Nano será baixado pelo Chrome na primeira execução.",
        };
      }
    }
  } catch (err) {
    return {
      status: "unavailable",
      detail: err instanceof Error ? err.message : "Erro ao verificar Chrome Prompt API.",
    };
  }

  return {
    status: "unavailable",
    detail: "Gemini Nano indisponível neste dispositivo ou perfil do Chrome.",
  };
}

export function buildStructuredCodePrompt(
  userPrompt: string,
  files: Record<string, string>,
  activeFile: string | null,
  consoleErrors: string[]
): string {
  const memoryKey = Object.keys(files).find((k) => k.toLowerCase() === "memory.md");
  const memoryContent = memoryKey ? files[memoryKey] : null;

  const fileEntries = Object.entries(files)
    .filter(([k]) => k !== memoryKey)
    .sort(([a], [b]) => {
      if (a === activeFile) return -1;
      if (b === activeFile) return 1;
      return a.localeCompare(b);
    })
    .slice(0, 10);

  const filesBlock = fileEntries
    .map(([path, content]) => `<<EXISTING path="${path}">>\n${content}\n<</EXISTING>>`)
    .join("\n\n");

  const memoryBlock = memoryContent
    ? `\nMEMÓRIA PERSISTENTE DO PROJETO (${memoryKey}):\n<<MEMORY path="${memoryKey}">>\n${memoryContent}\n<</MEMORY>>\n`
    : "";

  const errorBlock =
    consoleErrors.length > 0
      ? `\nERROS RECENTES NO CONSOLE DO PREVIEW:\n${consoleErrors.slice(-5).join("\n")}\n`
      : "";

  return `Você é um engenheiro de software sênior programando no Orbit IDE.
Analise os arquivos atuais e atenda à solicitação escrevendo código completo e válido.

REGRAS DE MEMÓRIA (ESTILO ANTIGRAVITY):
- Leia e siga rigorosamente todas as preferências, convenções e decisões registradas em ${memoryKey || "memory.md"}.
- Se o usuário definir uma nova regra permanente, preferência ou pedir para lembrar/salvar algo, atualize também ${memoryKey || "memory.md"} usando <<FILE path="${memoryKey || "memory.md"}">> preservando as notas existentes.

REGRAS DE FORMATO OBRIGATÓRIAS:
Para cada arquivo que você criar ou alterar, use EXATAMENTE estes delimitadores:
<<FILE path="caminho/do/arquivo.ext">>
conteudo completo do arquivo aqui
<</FILE>>

Para excluir um arquivo, use:
<<DELETE path="caminho/do/arquivo.ext">>

Antes ou depois dos blocos, explique brevemente em português o que foi feito.
Nunca use "..." ou "// resto do código" dentro de <<FILE>>.
${memoryBlock}
PROJETO ATUAL (arquivo ativo: ${activeFile || "nenhum"}):
${filesBlock}
${errorBlock}
SOLICITAÇÃO DO USUÁRIO:
${userPrompt}`;
}

export function parseAgentFileBlocks(
  rawText: string,
  currentFiles: Record<string, string>
): {
  explanation: string;
  changes: ProposedChange[];
} {
  const changesMap = new Map<string, ProposedChange>();

  // 1. Primary strict <<FILE path="...">> ... <</FILE>> format
  const fileTagRegex = /<<FILE\s+path=["']([^"']+)["']\s*>>\n?([\s\S]*?)<<\/FILE>>/gi;
  let cleanedText = rawText;

  let match: RegExpExecArray | null;
  while ((match = fileTagRegex.exec(rawText)) !== null) {
    const filePath = match[1].trim().replace(/^\/+/, "");
    const content = match[2].replace(/\n$/, "");
    const existed = currentFiles[filePath] !== undefined;
    changesMap.set(filePath, {
      path: filePath,
      action: existed ? "update" : "create",
      before: currentFiles[filePath] ?? null,
      after: content,
    });
    cleanedText = cleanedText.replace(match[0], "");
  }

  // 2. <<DELETE path="...">> format
  const deleteTagRegex = /<<DELETE\s+path=["']([^"']+)["']\s*>>/gi;
  while ((match = deleteTagRegex.exec(rawText)) !== null) {
    const filePath = match[1].trim().replace(/^\/+/, "");
    if (currentFiles[filePath] !== undefined) {
      changesMap.set(filePath, {
        path: filePath,
        action: "delete",
        before: currentFiles[filePath],
        after: null,
      });
    }
    cleanedText = cleanedText.replace(match[0], "");
  }

  // 3. Fallback: Markdown fenced blocks labeled with a file path (e.g. ```tsx:src/App.tsx or **src/App.tsx**\n```tsx)
  if (changesMap.size === 0) {
    const mdFenceRegex =
      /(?:(?:^|\n)(?:\*\*|`)?([a-zA-Z0-9_./-]+\.[a-zA-Z0-9]+)(?:\*\*|`)?:?\s*\n)?```[a-zA-Z0-9_-]*(?::([a-zA-Z0-9_./-]+))?\n([\s\S]*?)```/g;
    while ((match = mdFenceRegex.exec(rawText)) !== null) {
      const candidatePath = (match[2] || match[1] || "").trim().replace(/^\/+/, "");
      if (candidatePath && candidatePath.includes(".")) {
        const content = match[3].replace(/\n$/, "");
        const existed = currentFiles[candidatePath] !== undefined;
        changesMap.set(candidatePath, {
          path: candidatePath,
          action: existed ? "update" : "create",
          before: currentFiles[candidatePath] ?? null,
          after: content,
        });
        cleanedText = cleanedText.replace(match[0], "");
      }
    }
  }

  const explanation =
    cleanedText.trim() ||
    (changesMap.size > 0
      ? `Extraídas ${changesMap.size} alterações de arquivo da resposta.`
      : rawText.trim());

  return {
    explanation,
    changes: Array.from(changesMap.values()),
  };
}

export async function runChromeGeminiAgent(
  userPrompt: string,
  files: Record<string, string>,
  activeFile: string | null,
  consoleErrors: string[],
  onToken?: (partial: string) => void
): Promise<{
  explanation: string;
  changes: ProposedChange[];
}> {
  const factory = getChromeLanguageModelFactory();
  if (!factory) {
    throw new Error("Chrome Prompt API (Gemini Nano) não está disponível neste navegador.");
  }

  const prompt = buildStructuredCodePrompt(userPrompt, files, activeFile, consoleErrors);
  let session;
  try {
    session = await factory.create({
      systemPrompt:
        'Você é um assistente de programação conciso. Sempre retorne arquivos modificados usando blocos <<FILE path="...">> ... <</FILE>>.',
    });
  } catch (err) {
    const raw = err instanceof Error ? err.message : String(err || "");
    if (
      raw.toLowerCase().includes("unable to create") ||
      raw.toLowerCase().includes("not available") ||
      raw.toLowerCase().includes("unavailable")
    ) {
      throw new Error(
        "O Gemini Nano local do Chrome não conseguiu iniciar uma sessão neste navegador/dispositivo. Use a aba 'Integrado' ou 'Gemini Web' acima, ou habilite o modelo local em chrome://flags."
      );
    }
    throw err;
  }

  try {
    let fullOutput = "";
    if (session.promptStreaming) {
      const stream = session.promptStreaming(prompt);
      for await (const chunk of stream) {
        fullOutput += chunk;
        onToken?.(fullOutput);
      }
    } else {
      fullOutput = await session.prompt(prompt);
      onToken?.(fullOutput);
    }

    return parseAgentFileBlocks(fullOutput, files);
  } finally {
    session.destroy?.();
  }
}

export const CHROME_BRIDGE_EXTENSION_MANIFEST = `{
  "manifest_version": 3,
  "name": "Orbit IDE — Ponte Gemini Web",
  "version": "1.0.0",
  "description": "Conecta o Orbit IDE à sua aba aberta do gemini.google.com sem chave de API.",
  "permissions": ["activeTab", "scripting"],
  "content_scripts": [
    {
      "matches": ["https://gemini.google.com/*"],
      "js": ["content.js"]
    }
  ]
}`;

export const CHROME_BRIDGE_EXTENSION_CONTENT = `// Extensão ponte mínima: escuta mensagens do Orbit IDE via BroadcastChannel/postMessage
// ou facilita envio com 1 clique quando você estiver em gemini.google.com
window.addEventListener("message", (event) => {
  if (!event.data || event.data.type !== "ORBIT_SEND_TO_GEMINI") return;
  const editor = document.querySelector('[contenteditable="true"], textarea');
  if (editor) {
    editor.focus();
    document.execCommand("insertText", false, event.data.prompt);
  }
});`;
