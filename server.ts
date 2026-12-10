import "dotenv/config";
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import cookieParser from "cookie-parser";
import express from "express";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import zlib from "zlib";
import { createServer as createViteServer } from "vite";
import {
  GoogleGenAI,
  Type,
  type Content,
  type FunctionDeclaration,
} from "@google/genai";
import {
  SESSION_COOKIE_NAME,
  STATE_COOKIE_NAME,
  consumeOAuthState,
  createOAuthState,
  deleteSessionToken,
  getRedirectUri,
  getSessionToken,
  isAllowedRequestOrigin,
  renderOAuthCallbackHtml,
  saveSessionToken,
} from "./server/oauthHelpers";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;

function getGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === "MY_GEMINI_API_KEY") {
    return null;
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        "User-Agent": "aistudio-build",
      },
    },
  });
}

const listFilesDecl: FunctionDeclaration = {
  name: "list_files",
  description: "Lista todos os caminhos de arquivos existentes no projeto atual.",
  parameters: {
    type: Type.OBJECT,
    properties: {
      prefix: {
        type: Type.STRING,
        description: "Prefixo opcional de pasta para filtrar (ex: 'src/').",
      },
    },
  },
};

const readFileDecl: FunctionDeclaration = {
  name: "read_file",
  description: "Lê o conteúdo completo de um arquivo do projeto.",
  parameters: {
    type: Type.OBJECT,
    properties: {
      path: {
        type: Type.STRING,
        description: "Caminho do arquivo (ex: 'src/App.tsx' ou 'index.html').",
      },
    },
    required: ["path"],
  },
};

const writeFileDecl: FunctionDeclaration = {
  name: "write_file",
  description:
    "Cria um novo arquivo ou substitui o conteúdo completo de um arquivo existente no projeto.",
  parameters: {
    type: Type.OBJECT,
    properties: {
      path: {
        type: Type.STRING,
        description: "Caminho do arquivo (ex: 'src/components/Card.tsx').",
      },
      content: {
        type: Type.STRING,
        description: "Conteúdo completo e válido do arquivo.",
      },
      summary: {
        type: Type.STRING,
        description: "Breve descrição em português do que foi alterado ou criado.",
      },
    },
    required: ["path", "content"],
  },
};

const deleteFileDecl: FunctionDeclaration = {
  name: "delete_file",
  description: "Remove um arquivo existente do projeto.",
  parameters: {
    type: Type.OBJECT,
    properties: {
      path: {
        type: Type.STRING,
        description: "Caminho do arquivo a ser removido.",
      },
    },
    required: ["path"],
  },
};

const searchCodeDecl: FunctionDeclaration = {
  name: "search_code",
  description: "Busca uma palavra ou trecho de texto em todos os arquivos do projeto.",
  parameters: {
    type: Type.OBJECT,
    properties: {
      query: {
        type: Type.STRING,
        description: "Texto ou termo de busca.",
      },
    },
    required: ["query"],
  },
};

const AGENT_TOOLS = [
  {
    functionDeclarations: [
      listFilesDecl,
      readFileDecl,
      writeFileDecl,
      deleteFileDecl,
      searchCodeDecl,
    ],
  },
];

interface AgentRequestBody {
  prompt?: string;
  files?: Record<string, string>;
  activeFile?: string | null;
  consoleErrors?: string[];
  history?: Array<{ role: "user" | "assistant"; text: string }>;
}

interface ProposedChange {
  path: string;
  action: "create" | "update" | "delete";
  before: string | null;
  after: string | null;
  summary?: string;
}

function sendSseEvent(res: express.Response, event: string, data: unknown) {
  res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(buf: Buffer): number {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc = CRC_TABLE[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function getAppVersion(): string {
  try {
    const pkgPath = path.join(__dirname, "package.json");
    const raw = fs.readFileSync(pkgPath, "utf8");
    const parsed = JSON.parse(raw) as { version?: string };
    return typeof parsed.version === "string" && parsed.version.trim()
      ? parsed.version.trim()
      : "0.1.0";
  } catch {
    return "0.1.0";
  }
}

const BINARY_EXTENSIONS = new Set([
  ".jpg",
  ".jpeg",
  ".png",
  ".gif",
  ".ico",
  ".webp",
  ".woff",
  ".woff2",
  ".ttf",
  ".eot",
  ".pdf",
  ".zip",
  ".exe",
]);

function isBinaryFilePath(filePath: string): boolean {
  const ext = path.extname(filePath).toLowerCase();
  return BINARY_EXTENSIONS.has(ext);
}

function collectSourceFiles(
  rootDir: string,
  currentDir: string,
  out: Array<{ relPath: string; data: Buffer }>
) {
  const entries = fs.readdirSync(currentDir, { withFileTypes: true });
  for (const entry of entries) {
    if (
      entry.name === "node_modules" ||
      entry.name === "dist" ||
      entry.name === "release" ||
      entry.name === ".git" ||
      entry.name === ".aistudio"
    ) {
      continue;
    }
    if (entry.name.startsWith(".env") && entry.name !== ".env.example") {
      continue;
    }

    const fullPath = path.join(currentDir, entry.name);
    const relPath = path.relative(rootDir, fullPath).split(path.sep).join("/");

    if (relPath === "public/assets/aistudio") {
      continue;
    }

    if (entry.isDirectory()) {
      collectSourceFiles(rootDir, fullPath, out);
    } else if (entry.isFile()) {
      out.push({ relPath, data: fs.readFileSync(fullPath) });
    }
  }
}

function buildSourceZipBuffer(rootDir: string): Buffer {
  const files: Array<{ relPath: string; data: Buffer }> = [];
  collectSourceFiles(rootDir, rootDir, files);

  const localChunks: Buffer[] = [];
  const centralChunks: Buffer[] = [];
  let offset = 0;

  for (const file of files) {
    const nameBuf = Buffer.from(file.relPath, "utf8");
    const crc = crc32(file.data);
    const compressed = zlib.deflateRawSync(file.data);

    const localHeader = Buffer.alloc(30 + nameBuf.length);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4);
    localHeader.writeUInt16LE(0x0800, 6);
    localHeader.writeUInt16LE(8, 8);
    localHeader.writeUInt16LE(0, 10);
    localHeader.writeUInt16LE(0, 12);
    localHeader.writeUInt32LE(crc, 14);
    localHeader.writeUInt32LE(compressed.length, 18);
    localHeader.writeUInt32LE(file.data.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28);
    nameBuf.copy(localHeader, 30);

    localChunks.push(localHeader, compressed);

    const centralHeader = Buffer.alloc(46 + nameBuf.length);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(20, 4);
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt16LE(0x0800, 8);
    centralHeader.writeUInt16LE(8, 10);
    centralHeader.writeUInt16LE(0, 12);
    centralHeader.writeUInt16LE(0, 14);
    centralHeader.writeUInt32LE(crc, 16);
    centralHeader.writeUInt32LE(compressed.length, 20);
    centralHeader.writeUInt32LE(file.data.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30);
    centralHeader.writeUInt16LE(0, 32);
    centralHeader.writeUInt16LE(0, 34);
    centralHeader.writeUInt16LE(0, 36);
    centralHeader.writeUInt32LE(0, 38);
    centralHeader.writeUInt32LE(offset, 42);
    nameBuf.copy(centralHeader, 46);

    centralChunks.push(centralHeader);
    offset += localHeader.length + compressed.length;
  }

  const cdBuffer = Buffer.concat(centralChunks);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(files.length, 8);
  eocd.writeUInt16LE(files.length, 10);
  eocd.writeUInt32LE(cdBuffer.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localChunks, cdBuffer, eocd]);
}

const GITHUB_AUTHORIZE_URL = "https://github.com/login/oauth/authorize";
const GITHUB_TOKEN_URL = "https://github.com/login/oauth/access_token";
const GITHUB_API_BASE = "https://api.github.com";
const GITHUB_SCOPE = "repo workflow read:user";

const BASE_COOKIE_OPTIONS = {
  httpOnly: true,
  secure: true,
  sameSite: "none" as const,
  path: "/",
};

const STATE_COOKIE_BASE = {
  httpOnly: true,
  secure: true,
  sameSite: "none" as const,
  path: "/auth/callback",
};

async function githubFetch(
  token: string,
  endpointPath: string,
  init: RequestInit = {}
): Promise<Response> {
  return fetch(`${GITHUB_API_BASE}${endpointPath}`, {
    ...init,
    headers: {
      Accept: "application/vnd.github+json",
      Authorization: `Bearer ${token}`,
      "User-Agent": "orbit-ide",
      "X-GitHub-Api-Version": "2022-11-28",
      ...(init.headers || {}),
    },
  });
}

function isValidRepoOwner(value: string): boolean {
  return /^[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,38})$/.test(value);
}

function isValidRepoName(value: string): boolean {
  return /^[a-zA-Z0-9._-]{1,100}$/.test(value);
}

function isValidBranchName(value: string): boolean {
  return (
    /^[a-zA-Z0-9._/-]{1,100}$/.test(value) &&
    !value.includes("..") &&
    !value.startsWith("/") &&
    !value.endsWith("/")
  );
}

function isSafeRepoFilePath(filePath: string): boolean {
  if (!filePath || filePath.length > 300) return false;
  if (filePath.startsWith("/") || filePath.includes("\\") || filePath.includes("\0")) {
    return false;
  }
  const segments = filePath.split("/");
  return segments.every((seg) => seg.length > 0 && seg !== "." && seg !== "..");
}

function compareSemver(remoteVer: string | null, localVer: string): number {
  if (!remoteVer) return 0;
  const parse = (v: string) =>
    v
      .replace(/^v/i, "")
      .split("-")[0]
      .split(".")
      .map((n) => parseInt(n, 10) || 0);
  const a = parse(remoteVer);
  const b = parse(localVer);
  const len = Math.max(a.length, b.length, 3);
  for (let i = 0; i < len; i++) {
    const diff = (a[i] || 0) - (b[i] || 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

interface RepoBlobEntry {
  filePath: string;
  content: string;
  encoding: "utf-8" | "base64";
}

class GitHubHttpError extends Error {
  status: number;
  requiresReauth?: boolean;
  constructor(status: number, message: string, requiresReauth = false) {
    super(message);
    this.status = status;
    this.requiresReauth = requiresReauth;
  }
}

async function pushEntriesToGitHub(
  token: string,
  params: {
    owner: string;
    repo: string;
    branch: string;
    commitMessage: string;
    entries: RepoBlobEntry[];
  }
): Promise<{
  ok: true;
  branch: string;
  filesPushed: number;
  commitSha: string;
  commitUrl: string;
  repoUrl: string;
}> {
  const { owner, repo, branch, commitMessage, entries } = params;
  const repoPath = `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;
  let headSha: string | null = null;
  let refExists = false;

  const refRes = await githubFetch(
    token,
    `${repoPath}/git/ref/heads/${encodeURIComponent(branch)}`
  );
  if (refRes.ok) {
    const refData = (await refRes.json()) as { object?: { sha?: string } };
    headSha = refData.object?.sha || null;
    refExists = Boolean(headSha);
  } else {
    const repoInfoRes = await githubFetch(token, repoPath);
    if (!repoInfoRes.ok) {
      throw new GitHubHttpError(
        repoInfoRes.status,
        "Repositório não encontrado ou sem acesso."
      );
    }
    const repoInfo = (await repoInfoRes.json()) as { default_branch?: string };
    const defaultBranch = repoInfo.default_branch || "main";
    const defaultRefRes = await githubFetch(
      token,
      `${repoPath}/git/ref/heads/${encodeURIComponent(defaultBranch)}`
    );
    if (defaultRefRes.ok) {
      const defData = (await defaultRefRes.json()) as { object?: { sha?: string } };
      headSha = defData.object?.sha || null;
    } else {
      const first = entries[0];
      const base64Content =
        first.encoding === "base64"
          ? first.content
          : Buffer.from(first.content, "utf8").toString("base64");
      const initRes = await githubFetch(
        token,
        `${repoPath}/contents/${first.filePath
          .split("/")
          .map(encodeURIComponent)
          .join("/")}`,
        {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            message: commitMessage,
            branch,
            content: base64Content,
          }),
        }
      );
      if (!initRes.ok) {
        const errJson = (await initRes.json().catch(() => ({}))) as {
          message?: string;
        };
        throw new GitHubHttpError(
          initRes.status,
          errJson.message || "Falha ao inicializar repositório vazio."
        );
      }
      const initData = (await initRes.json()) as {
        commit?: { sha?: string; html_url?: string };
      };
      headSha = initData.commit?.sha || null;
      refExists = true;
      if (entries.length === 1) {
        return {
          ok: true,
          branch,
          filesPushed: 1,
          commitSha: headSha || "",
          commitUrl:
            initData.commit?.html_url || `https://github.com/${owner}/${repo}`,
          repoUrl: `https://github.com/${owner}/${repo}`,
        };
      }
    }
  }

  if (!headSha) {
    throw new GitHubHttpError(
      500,
      "Não foi possível localizar o commit base da branch."
    );
  }

  const baseCommitRes = await githubFetch(
    token,
    `${repoPath}/git/commits/${headSha}`
  );
  if (!baseCommitRes.ok) {
    throw new GitHubHttpError(baseCommitRes.status, "Erro ao ler commit base.");
  }
  const baseCommit = (await baseCommitRes.json()) as {
    tree?: { sha?: string };
  };
  const baseTreeSha = baseCommit.tree?.sha;

  const treeItems: Array<{
    path: string;
    mode: "100644";
    type: "blob";
    sha: string;
  }> = [];

  const BATCH_SIZE = 8;
  for (let i = 0; i < entries.length; i += BATCH_SIZE) {
    const batch = entries.slice(i, i + BATCH_SIZE);
    const results = await Promise.all(
      batch.map(async (entry) => {
        const blobRes = await githubFetch(token, `${repoPath}/git/blobs`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            content: entry.content,
            encoding: entry.encoding,
          }),
        });
        if (!blobRes.ok) {
          const errJson = (await blobRes.json().catch(() => ({}))) as {
            message?: string;
          };
          throw new GitHubHttpError(
            blobRes.status,
            errJson.message
              ? `Falha ao enviar ${entry.filePath}: ${errJson.message}`
              : `Falha ao enviar blob de ${entry.filePath}`
          );
        }
        const blobData = (await blobRes.json()) as { sha: string };
        return {
          path: entry.filePath,
          mode: "100644" as const,
          type: "blob" as const,
          sha: blobData.sha,
        };
      })
    );
    treeItems.push(...results);
  }

  const treeRes = await githubFetch(token, `${repoPath}/git/trees`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      base_tree: baseTreeSha,
      tree: treeItems,
    }),
  });
  if (!treeRes.ok) {
    const errJson = (await treeRes.json().catch(() => ({}))) as {
      message?: string;
    };
    const ghMsg = errJson.message || "";
    if (ghMsg.toLowerCase().includes("workflow")) {
      throw new GitHubHttpError(
        403,
        "Sua sessão atual do GitHub não inclui a permissão 'workflow' para enviar .github/workflows/build-desktop.yml. Reconecte sua conta abaixo para autorizar.",
        true
      );
    }
    throw new GitHubHttpError(
      treeRes.status,
      ghMsg
        ? `Falha ao criar árvore Git no GitHub: ${ghMsg}`
        : "Falha ao criar árvore Git no GitHub."
    );
  }
  const newTree = (await treeRes.json()) as { sha: string };

  const commitRes = await githubFetch(token, `${repoPath}/git/commits`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      message: commitMessage,
      tree: newTree.sha,
      parents: [headSha],
    }),
  });
  if (!commitRes.ok) {
    const errJson = (await commitRes.json().catch(() => ({}))) as {
      message?: string;
    };
    throw new GitHubHttpError(
      commitRes.status,
      errJson.message
        ? `Falha ao criar commit no GitHub: ${errJson.message}`
        : "Falha ao criar commit no GitHub."
    );
  }
  const newCommit = (await commitRes.json()) as {
    sha: string;
    html_url?: string;
  };

  if (refExists) {
    const updateRefRes = await githubFetch(
      token,
      `${repoPath}/git/refs/heads/${encodeURIComponent(branch)}`,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sha: newCommit.sha, force: false }),
      }
    );
    if (!updateRefRes.ok) {
      const errJson = (await updateRefRes.json().catch(() => ({}))) as {
        message?: string;
      };
      throw new GitHubHttpError(
        updateRefRes.status,
        errJson.message || "Falha ao atualizar a branch no GitHub."
      );
    }
  } else {
    const createRefRes = await githubFetch(token, `${repoPath}/git/refs`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        ref: `refs/heads/${branch}`,
        sha: newCommit.sha,
      }),
    });
    if (!createRefRes.ok) {
      const errJson = (await createRefRes.json().catch(() => ({}))) as {
        message?: string;
      };
      throw new GitHubHttpError(
        createRefRes.status,
        errJson.message || "Falha ao criar nova branch no GitHub."
      );
    }
  }

  return {
    ok: true,
    branch,
    filesPushed: entries.length,
    commitSha: newCommit.sha,
    commitUrl:
      newCommit.html_url ||
      `https://github.com/${owner}/${repo}/commit/${newCommit.sha}`,
    repoUrl: `https://github.com/${owner}/${repo}`,
  };
}

async function startServer() {
  const app = express();
  app.set("trust proxy", 1);
  app.use(express.json({ limit: "6mb" }));
  app.use(cookieParser());

  app.get("/api/health", (_req, res) => {
    const hasKey =
      Boolean(process.env["GEMINI_API_KEY"]) &&
      process.env["GEMINI_API_KEY"] !== "MY_GEMINI_API_KEY";
    res.json({
      ok: true,
      version: getAppVersion(),
      integratedGeminiAvailable: hasKey,
    });
  });

  // GitHub OAuth 2.0 flow
  app.get("/api/auth/url", (_req, res) => {
    const clientId = process.env["GITHUB_CLIENT_ID"];
    if (!clientId) {
      res.status(500).json({
        error:
          "GITHUB_CLIENT_ID não configurado em Settings > Secrets.",
      });
      return;
    }

    const { state, nonce } = createOAuthState();
    res.cookie(STATE_COOKIE_NAME, nonce, {
      ...STATE_COOKIE_BASE,
      maxAge: 10 * 60 * 1000,
    });

    const params = new URLSearchParams({
      client_id: clientId,
      redirect_uri: getRedirectUri("/auth/callback"),
      response_type: "code",
      scope: GITHUB_SCOPE,
      state,
    });

    res.json({ url: `${GITHUB_AUTHORIZE_URL}?${params.toString()}` });
  });

  app.get(["/auth/callback", "/auth/callback/"], async (req, res) => {
    const error =
      typeof req.query["error"] === "string" ? req.query["error"] : undefined;
    const code =
      typeof req.query["code"] === "string" ? req.query["code"] : undefined;
    const state =
      typeof req.query["state"] === "string" ? req.query["state"] : undefined;
    const stateNonce = req.cookies?.[STATE_COOKIE_NAME] as string | undefined;

    res.clearCookie(STATE_COOKIE_NAME, STATE_COOKIE_BASE);

    if (error || !code || !consumeOAuthState(state, stateNonce)) {
      res
        .status(400)
        .type("html")
        .send(renderOAuthCallbackHtml(false, error || "Estado OAuth inválido ou expirado."));
      return;
    }

    try {
      const tokenResp = await fetch(GITHUB_TOKEN_URL, {
        method: "POST",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body: new URLSearchParams({
          grant_type: "authorization_code",
          client_id: process.env["GITHUB_CLIENT_ID"] || "",
          client_secret: process.env["GITHUB_CLIENT_SECRET"] || "",
          code,
          redirect_uri: getRedirectUri("/auth/callback"),
        }),
      });

      const tokenData = (await tokenResp.json()) as {
        access_token?: string;
        error?: string;
        error_description?: string;
      };

      if (!tokenResp.ok || !tokenData.access_token) {
        throw new Error(
          tokenData.error_description || tokenData.error || "Falha ao obter token do GitHub."
        );
      }

      const sessionId = crypto.randomBytes(32).toString("hex");
      saveSessionToken(sessionId, tokenData.access_token);
      res.cookie(SESSION_COOKIE_NAME, sessionId, {
        ...BASE_COOKIE_OPTIONS,
        maxAge: 7 * 24 * 60 * 60 * 1000,
      });
      res.type("html").send(renderOAuthCallbackHtml(true));
    } catch (err) {
      console.error("GitHub OAuth callback error:", err);
      res
        .status(500)
        .type("html")
        .send(renderOAuthCallbackHtml(false, "Falha ao concluir autenticação com o GitHub."));
    }
  });

  app.get("/api/auth/status", async (req, res) => {
    const sid = req.cookies?.[SESSION_COOKIE_NAME] as string | undefined;
    const token = getSessionToken(sid);
    if (!token) {
      res.json({ connected: false });
      return;
    }

    try {
      const userResp = await githubFetch(token, "/user");
      if (!userResp.ok) {
        deleteSessionToken(sid);
        res.clearCookie(SESSION_COOKIE_NAME, BASE_COOKIE_OPTIONS);
        res.json({ connected: false });
        return;
      }
      const userData = (await userResp.json()) as {
        login: string;
        name?: string;
        avatar_url?: string;
      };
      const scopesHeader = userResp.headers.get("x-oauth-scopes") || "";
      const scopes = scopesHeader
        .split(",")
        .map((s) => s.trim().toLowerCase())
        .filter(Boolean);
      res.json({
        connected: true,
        user: {
          login: userData.login,
          name: userData.name || userData.login,
          avatarUrl: userData.avatar_url || "",
          hasWorkflowScope: scopes.includes("workflow"),
        },
      });
    } catch {
      res.json({ connected: false });
    }
  });

  app.post("/api/auth/logout", (req, res) => {
    if (!isAllowedRequestOrigin(req.headers.origin)) {
      res.status(403).json({ error: "Origem não autorizada." });
      return;
    }
    const sid = req.cookies?.[SESSION_COOKIE_NAME] as string | undefined;
    deleteSessionToken(sid);
    res.clearCookie(SESSION_COOKIE_NAME, BASE_COOKIE_OPTIONS);
    res.json({ ok: true });
  });

  // GitHub Repository Listing, Creation & Push Proxy
  app.get("/api/github/repos", async (req, res) => {
    const sid = req.cookies?.[SESSION_COOKIE_NAME] as string | undefined;
    const token = getSessionToken(sid);
    if (!token) {
      res.status(401).json({ error: "Conecte sua conta do GitHub primeiro." });
      return;
    }

    try {
      const ghRes = await githubFetch(
        token,
        "/user/repos?sort=updated&per_page=100&visibility=all&affiliation=owner,collaborator,organization_member"
      );
      if (!ghRes.ok) {
        res.status(ghRes.status).json({ error: "Não foi possível listar repositórios." });
        return;
      }
      const repos = (await ghRes.json()) as Array<{
        id: number;
        name: string;
        full_name: string;
        private: boolean;
        default_branch: string;
        html_url: string;
        owner: { login: string };
      }>;
      res.json({
        repos: repos.map((r) => ({
          id: r.id,
          name: r.name,
          fullName: r.full_name,
          owner: r.owner.login,
          isPrivate: r.private,
          defaultBranch: r.default_branch || "main",
          htmlUrl: r.html_url,
        })),
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : "Erro ao buscar repositórios.",
      });
    }
  });

  app.post("/api/github/repos", async (req, res) => {
    if (!isAllowedRequestOrigin(req.headers.origin)) {
      res.status(403).json({ error: "Origem não autorizada." });
      return;
    }
    const sid = req.cookies?.[SESSION_COOKIE_NAME] as string | undefined;
    const token = getSessionToken(sid);
    if (!token) {
      res.status(401).json({ error: "Conecte sua conta do GitHub primeiro." });
      return;
    }

    const body = req.body as {
      name?: string;
      description?: string;
      isPrivate?: boolean;
    };
    const name = String(body.name || "").trim();
    if (!isValidRepoName(name)) {
      res.status(400).json({
        error: "Nome de repositório inválido. Use letras, números, '.', '_' ou '-'.",
      });
      return;
    }

    try {
      const createRes = await githubFetch(token, "/user/repos", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name,
          description: String(body.description || "Projeto criado no Orbit IDE").slice(0, 200),
          private: Boolean(body.isPrivate),
          auto_init: true,
        }),
      });
      const data = (await createRes.json()) as {
        id?: number;
        name?: string;
        full_name?: string;
        private?: boolean;
        default_branch?: string;
        html_url?: string;
        owner?: { login: string };
        message?: string;
      };
      if (!createRes.ok || !data.full_name) {
        res.status(createRes.status).json({
          error: data.message || "Não foi possível criar o repositório.",
        });
        return;
      }

      res.json({
        repo: {
          id: data.id,
          name: data.name,
          fullName: data.full_name,
          owner: data.owner?.login || "",
          isPrivate: Boolean(data.private),
          defaultBranch: data.default_branch || "main",
          htmlUrl: data.html_url || "",
        },
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : "Erro ao criar repositório.",
      });
    }
  });

  app.post("/api/github/push", async (req, res) => {
    if (!isAllowedRequestOrigin(req.headers.origin)) {
      res.status(403).json({ error: "Origem não autorizada." });
      return;
    }
    const sid = req.cookies?.[SESSION_COOKIE_NAME] as string | undefined;
    const token = getSessionToken(sid);
    if (!token) {
      res.status(401).json({ error: "Conecte sua conta do GitHub primeiro." });
      return;
    }

    const body = req.body as {
      owner?: string;
      repo?: string;
      branch?: string;
      message?: string;
      files?: Record<string, string>;
    };

    const owner = String(body.owner || "").trim();
    const repo = String(body.repo || "").trim();
    const branch = String(body.branch || "main").trim();
    const commitMessage =
      String(body.message || "Atualizar arquivos pelo Orbit IDE").trim().slice(0, 300);
    const inputFiles = body.files || {};

    if (!isValidRepoOwner(owner) || !isValidRepoName(repo) || !isValidBranchName(branch)) {
      res.status(400).json({ error: "Repositório ou branch inválido." });
      return;
    }

    const entries = Object.entries(inputFiles);
    if (entries.length === 0 || entries.length > 150) {
      res.status(400).json({
        error: "Envie entre 1 e 150 arquivos por commit.",
      });
      return;
    }

    for (const [filePath, content] of entries) {
      if (!isSafeRepoFilePath(filePath) || typeof content !== "string") {
        res.status(400).json({ error: `Caminho de arquivo inválido: ${filePath}` });
        return;
      }
    }

    try {
      const result = await pushEntriesToGitHub(token, {
        owner,
        repo,
        branch,
        commitMessage,
        entries: entries.map(([filePath, content]) => ({
          filePath,
          content,
          encoding: "utf-8" as const,
        })),
      });
      res.json(result);
    } catch (err) {
      const status = err instanceof GitHubHttpError ? err.status : 500;
      res.status(status).json({
        error: err instanceof Error ? err.message : "Erro ao enviar arquivos para o GitHub.",
        requiresReauth: err instanceof GitHubHttpError ? Boolean(err.requiresReauth) : false,
      });
    }
  });

  app.post("/api/github/push-self", async (req, res) => {
    if (!isAllowedRequestOrigin(req.headers.origin)) {
      res.status(403).json({ error: "Origem não autorizada." });
      return;
    }
    const sid = req.cookies?.[SESSION_COOKIE_NAME] as string | undefined;
    const token = getSessionToken(sid);
    if (!token) {
      res.status(401).json({ error: "Conecte sua conta do GitHub primeiro." });
      return;
    }

    const body = req.body as {
      owner?: string;
      repo?: string;
      branch?: string;
      message?: string;
      includeWorkflow?: boolean;
    };

    const owner = String(body.owner || "").trim();
    const repo = String(body.repo || "").trim();
    const branch = String(body.branch || "main").trim();
    const includeWorkflow = body.includeWorkflow !== false;
    const commitMessage = String(
      body.message || `Orbit IDE v${getAppVersion()} · Atualizar código-fonte`
    )
      .trim()
      .slice(0, 300);

    if (!isValidRepoOwner(owner) || !isValidRepoName(repo) || !isValidBranchName(branch)) {
      res.status(400).json({ error: "Repositório ou branch inválido." });
      return;
    }

    const rawFiles: Array<{ relPath: string; data: Buffer }> = [];
    collectSourceFiles(__dirname, __dirname, rawFiles);

    if (rawFiles.length === 0 || rawFiles.length > 250) {
      res.status(400).json({ error: "Quantidade de arquivos do Orbit IDE fora do limite esperado." });
      return;
    }

    const entries: RepoBlobEntry[] = [];
    for (const file of rawFiles) {
      if (!isSafeRepoFilePath(file.relPath)) continue;
      if (!includeWorkflow && file.relPath.startsWith(".github/workflows/")) {
        continue;
      }
      if (isBinaryFilePath(file.relPath)) {
        entries.push({
          filePath: file.relPath,
          content: file.data.toString("base64"),
          encoding: "base64",
        });
      } else {
        entries.push({
          filePath: file.relPath,
          content: file.data.toString("utf8"),
          encoding: "utf-8",
        });
      }
    }

    entries.sort((a, b) => a.filePath.localeCompare(b.filePath));

    try {
      const result = await pushEntriesToGitHub(token, {
        owner,
        repo,
        branch,
        commitMessage,
        entries,
      });
      res.json({
        ...result,
        appVersion: getAppVersion(),
      });
    } catch (err) {
      const status = err instanceof GitHubHttpError ? err.status : 500;
      res.status(status).json({
        error: err instanceof Error ? err.message : "Erro ao enviar código do Orbit IDE ao GitHub.",
        requiresReauth: err instanceof GitHubHttpError ? Boolean(err.requiresReauth) : false,
      });
    }
  });

  app.get("/api/updates/check", async (req, res) => {
    const owner = typeof req.query["owner"] === "string" ? req.query["owner"].trim() : "";
    const repo = typeof req.query["repo"] === "string" ? req.query["repo"].trim() : "";
    const branch =
      typeof req.query["branch"] === "string" && req.query["branch"].trim()
        ? req.query["branch"].trim()
        : "main";
    const currentVersion =
      typeof req.query["currentVersion"] === "string" && req.query["currentVersion"].trim()
        ? req.query["currentVersion"].trim()
        : getAppVersion();
    const currentSha =
      typeof req.query["currentSha"] === "string" ? req.query["currentSha"].trim() : "";

    if (!isValidRepoOwner(owner) || !isValidRepoName(repo) || !isValidBranchName(branch)) {
      res.status(400).json({ error: "Parâmetros owner, repo ou branch inválidos." });
      return;
    }

    if (currentSha && !/^[a-fA-F0-9]{7,64}$/.test(currentSha)) {
      res.status(400).json({ error: "Parâmetro currentSha inválido." });
      return;
    }

    const sid = req.cookies?.[SESSION_COOKIE_NAME] as string | undefined;
    const token = getSessionToken(sid);

    const ghHeaders: Record<string, string> = {
      Accept: "application/vnd.github+json",
      "User-Agent": "orbit-ide",
      "X-GitHub-Api-Version": "2022-11-28",
    };
    if (token) {
      ghHeaders["Authorization"] = `Bearer ${token}`;
    }

    const repoBase = `${GITHUB_API_BASE}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;

    try {
      const commitRes = await fetch(
        `${repoBase}/commits/${encodeURIComponent(branch)}`,
        { headers: ghHeaders }
      );
      if (!commitRes.ok) {
        res.status(commitRes.status === 404 ? 404 : 502).json({
          error:
            commitRes.status === 404
              ? "Repositório ou branch não encontrado (se for privado, conecte sua conta GitHub)."
              : "Não foi possível consultar atualizações no GitHub.",
        });
        return;
      }

      const commitData = (await commitRes.json()) as {
        sha?: string;
        commit?: { message?: string; committer?: { date?: string } };
      };
      const remoteSha = commitData.sha || "";
      const commitMessage = (commitData.commit?.message || "").split("\n")[0].slice(0, 180);
      const commitDate = commitData.commit?.committer?.date || "";

      let remoteVersion: string | null = null;
      try {
        const pkgRes = await fetch(
          `${repoBase}/contents/package.json?ref=${encodeURIComponent(branch)}`,
          { headers: ghHeaders }
        );
        if (pkgRes.ok) {
          const pkgJson = (await pkgRes.json()) as { content?: string; encoding?: string };
          if (pkgJson.content && pkgJson.encoding === "base64") {
            const decoded = Buffer.from(pkgJson.content, "base64").toString("utf8");
            const parsedPkg = JSON.parse(decoded) as { version?: string };
            if (typeof parsedPkg.version === "string" && parsedPkg.version.trim()) {
              remoteVersion = parsedPkg.version.trim();
            }
          }
        }
      } catch {
        // Optional version check
      }

      let releaseUrl: string | null = null;
      let exeDownloadUrl: string | null = null;
      try {
        const relRes = await fetch(`${repoBase}/releases/latest`, { headers: ghHeaders });
        if (relRes.ok) {
          const relData = (await relRes.json()) as {
            html_url?: string;
            assets?: Array<{ name?: string; browser_download_url?: string }>;
          };
          if (relData.html_url && relData.html_url.startsWith("https://")) {
            releaseUrl = relData.html_url;
          }
          const exeAsset = relData.assets?.find(
            (a) =>
              typeof a.name === "string" &&
              a.name.toLowerCase().endsWith(".exe") &&
              typeof a.browser_download_url === "string" &&
              a.browser_download_url.startsWith("https://")
          );
          if (exeAsset?.browser_download_url) {
            exeDownloadUrl = exeAsset.browser_download_url;
          }
        }
      } catch {
        // No release published yet
      }

      const newerVersion = compareSemver(remoteVersion, currentVersion) > 0;
      const newerSha = Boolean(currentSha && remoteSha && remoteSha !== currentSha);
      const updateAvailable = newerVersion || newerSha;

      res.json({
        ok: true,
        updateAvailable,
        currentVersion,
        remoteVersion,
        remoteSha,
        commitMessage,
        commitDate,
        releaseUrl,
        exeDownloadUrl,
        repoUrl: `https://github.com/${owner}/${repo}`,
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : "Erro ao verificar atualizações.",
      });
    }
  });

  function runLocalSpawn(cmd: string, args: string[]): Promise<{ ok: boolean; output: string }> {
    return new Promise((resolve) => {
      const child = spawn(cmd, args, {
        cwd: __dirname,
        shell: process.platform === "win32",
      });
      let output = "";
      child.stdout.on("data", (d) => {
        output += d.toString();
      });
      child.stderr.on("data", (d) => {
        output += d.toString();
      });
      child.on("close", (code) => {
        resolve({ ok: code === 0, output: output.slice(-4000) });
      });
      child.on("error", (err) => {
        resolve({ ok: false, output: err.message });
      });
    });
  }

  app.post("/api/updates/auto-apply", async (req, res) => {
    if (!isAllowedRequestOrigin(req.headers.origin)) {
      res.status(403).json({ error: "Origem não autorizada." });
      return;
    }

    const host = (req.hostname || "").toLowerCase();
    const isLocalHost = host === "localhost" || host === "127.0.0.1" || host === "::1";
    const isCloudEnv = Boolean(process.env["K_SERVICE"] || process.env["CLOUD_RUN_JOB"]);

    if (isCloudEnv || !isLocalHost) {
      res.json({
        ok: false,
        cloudMode: true,
        error:
          "Você está na versão web na nuvem. Baixe o pacote atualizado (.zip + .bat) ou o .exe da Release para aplicar na sua máquina.",
      });
      return;
    }

    const body = req.body as {
      owner?: string;
      repo?: string;
      branch?: string;
      buildExe?: boolean;
    };

    const owner = String(body.owner || "").trim();
    const repo = String(body.repo || "").trim();
    const branch = String(body.branch || "main").trim();
    const buildExe = Boolean(body.buildExe);

    if (owner && (!isValidRepoOwner(owner) || !isValidRepoName(repo) || !isValidBranchName(branch))) {
      res.status(400).json({ error: "Repositório ou branch inválido." });
      return;
    }

    const npmCmd = process.platform === "win32" ? "npm.cmd" : "npm";
    const logs: string[] = [];

    if (fs.existsSync(path.join(__dirname, ".git"))) {
      const pullArgs = owner && repo ? ["pull", "--ff-only", "origin", branch] : ["pull", "--ff-only"];
      const pullRes = await runLocalSpawn("git", pullArgs);
      logs.push(pullRes.output);
      if (!pullRes.ok) {
        res.status(500).json({ ok: false, error: logs.join("\n") || "Falha ao executar git pull." });
        return;
      }
    } else if (owner && repo) {
      const initRes = await runLocalSpawn("git", ["init"]);
      logs.push(initRes.output);
      if (initRes.ok) {
        await runLocalSpawn("git", ["remote", "add", "origin", `https://github.com/${owner}/${repo}.git`]);
        const fetchRes = await runLocalSpawn("git", ["fetch", "origin", branch]);
        logs.push(fetchRes.output);
        if (fetchRes.ok) {
          const resetRes = await runLocalSpawn("git", ["reset", "--hard", "FETCH_HEAD"]);
          logs.push(resetRes.output);
        }
      }
    }

    const installRes = await runLocalSpawn(npmCmd, ["install", "--legacy-peer-deps"]);
    logs.push(installRes.output);
    if (!installRes.ok) {
      res.status(500).json({ ok: false, error: logs.join("\n") || "Falha no npm install." });
      return;
    }

    if (buildExe) {
      const distRes = await runLocalSpawn(npmCmd, ["run", "desktop:dist"]);
      logs.push(distRes.output);
      if (!distRes.ok) {
        res.status(500).json({ ok: false, error: logs.join("\n") || "Falha ao compilar o .exe." });
        return;
      }
    }

    res.json({
      ok: true,
      output: logs.filter(Boolean).join("\n").slice(-4000) || "Atualização aplicada localmente com sucesso.",
    });
  });

  app.get("/api/download-source", (_req, res) => {
    try {
      const zipBuffer = buildSourceZipBuffer(__dirname);
      res.setHeader("Content-Type", "application/zip");
      res.setHeader(
        "Content-Disposition",
        'attachment; filename="orbit-ide-desktop.zip"'
      );
      res.send(zipBuffer);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : "Erro ao compactar projeto.",
      });
    }
  });

  app.post("/api/agent", async (req, res) => {
    const body = req.body as AgentRequestBody;
    const userPrompt = (body.prompt || "").trim();
    if (!userPrompt) {
      res.status(400).json({ error: "Prompt vazio." });
      return;
    }

    const ai = getGeminiClient();
    if (!ai) {
      res.status(503).json({
        error:
          "Chave GEMINI_API_KEY não configurada no ambiente do servidor. Use o modo Chrome Built-in AI ou Ponte Gemini Web, ou configure a chave em Settings > Secrets.",
      });
      return;
    }

    res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
    res.setHeader("Cache-Control", "no-cache, no-transform");
    res.setHeader("Connection", "keep-alive");
    res.flushHeaders?.();

    const workspaceFiles: Record<string, string> = { ...(body.files || {}) };
    const originalFiles: Record<string, string> = { ...(body.files || {}) };
    const changeMap = new Map<string, ProposedChange>();

    const fileTreeSummary = Object.keys(workspaceFiles).sort().join("\n");
    const memoryKey = Object.keys(workspaceFiles).find(
      (k) => k.toLowerCase() === "memory.md"
    );
    const memorySnippet = memoryKey
      ? `\nMEMÓRIA PERSISTENTE DO PROJETO (${memoryKey}):\n${workspaceFiles[memoryKey].slice(0, 6000)}\n`
      : "";
    const activeFileSnippet =
      body.activeFile && workspaceFiles[body.activeFile] !== undefined
        ? `\nArquivo atualmente aberto no editor: ${body.activeFile}\n`
        : "";
    const errorsSnippet =
      body.consoleErrors && body.consoleErrors.length > 0
        ? `\nErros recentes do Console do Preview ao Vivo:\n${body.consoleErrors
            .slice(-6)
            .map((e) => `- ${e}`)
            .join("\n")}\n`
        : "";

    const historyText =
      body.history && body.history.length > 0
        ? `\nHistórico recente da conversa:\n${body.history
            .slice(-4)
            .map((m) => `${m.role === "user" ? "Usuário" : "Agente"}: ${m.text}`)
            .join("\n")}\n`
        : "";

    const systemInstruction = `Você é o agente autônomo de programação do Orbit IDE (estilo Antigravity).
Seu papel é inspecionar os arquivos do projeto usando as ferramentas disponíveis, planejar com precisão e editar ou criar código limpo, completo e funcional.

Memória persistente (estilo Antigravity):
- Se existir ${memoryKey || "memory.md"} no projeto, leia e obedeça rigorosamente às preferências, convenções e decisões registradas lá antes de editar código.
- Sempre que o usuário definir uma nova preferência permanente, regra de estilo/arquitetura ou pedir para "lembrar" / "guardar na memória", atualize ${memoryKey || "memory.md"} via write_file preservando as seções existentes.

Regras do ambiente de Preview ao Vivo do Orbit IDE:
1. Projetos HTML/CSS/JS usam index.html como entrada e carregam arquivos locais via <link> ou <script>.
2. Projetos React/TSX usam index.html + src/main.tsx + src/App.tsx; o bundler embutido compila TypeScript/JSX no navegador usando React 19 (importações de 'react', 'react-dom/client', 'lucide-react' funcionam automaticamente). Evite dependências externas não padrão sem CDN.
3. Sempre leia os arquivos relevantes antes de editar para não quebrar código existente.
4. Ao usar write_file, escreva sempre o arquivo completo (nunca use placeholders como "// resto do código aqui").
5. Responda sempre em português claro e objetivo ao usuário, explicando exatamente o que foi alterado e por quê.`;

    const contents: Content[] = [
      {
        role: "user",
        parts: [
          {
            text: `${historyText}${memorySnippet}Estrutura atual do projeto:\n${fileTreeSummary || "(vazio)"}${activeFileSnippet}${errorsSnippet}\nSolicitação do usuário:\n${userPrompt}`,
          },
        ],
      },
    ];

    try {
      const MAX_STEPS = 8;
      let finalText = "";

      for (let step = 0; step < MAX_STEPS; step++) {
        sendSseEvent(res, "status", {
          phase: step === 0 ? "Analisando projeto e planejando..." : "Executando próxima etapa...",
        });

        const response = await ai.models.generateContent({
          model: "gemini-4-hydrogen",
          contents,
          config: {
            systemInstruction,
            tools: AGENT_TOOLS,
          },
        });

        const candidateContent = response.candidates?.[0]?.content;
        const functionCalls = response.functionCalls;

        if (!functionCalls || functionCalls.length === 0) {
          finalText = response.text || "Alterações concluídas.";
          break;
        }

        if (candidateContent) {
          contents.push(candidateContent);
        }

        const functionResponseParts = [];

        for (const call of functionCalls) {
          const name = call.name || "unknown";
          const args = (call.args || {}) as Record<string, unknown>;

          sendSseEvent(res, "tool_call", {
            id: call.id,
            name,
            args:
              name === "write_file"
                ? { path: args.path, summary: args.summary }
                : args,
          });

          let resultPayload: Record<string, unknown> = {};

          if (name === "list_files") {
            const prefix = typeof args.prefix === "string" ? args.prefix : "";
            const files = Object.keys(workspaceFiles)
              .filter((f) => f.startsWith(prefix))
              .sort();
            resultPayload = { files };
          } else if (name === "read_file") {
            const filePath = String(args.path || "").replace(/^\/+/, "");
            if (workspaceFiles[filePath] !== undefined) {
              resultPayload = { path: filePath, content: workspaceFiles[filePath] };
            } else {
              resultPayload = { error: `Arquivo não encontrado: ${filePath}` };
            }
          } else if (name === "write_file") {
            const filePath = String(args.path || "").replace(/^\/+/, "");
            const content = String(args.content ?? "");
            const summary = typeof args.summary === "string" ? args.summary : undefined;
            const existedOriginally = originalFiles[filePath] !== undefined;
            workspaceFiles[filePath] = content;

            const change: ProposedChange = {
              path: filePath,
              action: existedOriginally ? "update" : "create",
              before: originalFiles[filePath] ?? null,
              after: content,
              summary,
            };
            changeMap.set(filePath, change);
            sendSseEvent(res, "file_change", change);

            resultPayload = {
              ok: true,
              path: filePath,
              bytes: content.length,
            };
          } else if (name === "delete_file") {
            const filePath = String(args.path || "").replace(/^\/+/, "");
            if (workspaceFiles[filePath] !== undefined) {
              delete workspaceFiles[filePath];
              const change: ProposedChange = {
                path: filePath,
                action: "delete",
                before: originalFiles[filePath] ?? null,
                after: null,
              };
              changeMap.set(filePath, change);
              sendSseEvent(res, "file_change", change);
              resultPayload = { ok: true, deleted: filePath };
            } else {
              resultPayload = { error: `Arquivo não encontrado: ${filePath}` };
            }
          } else if (name === "search_code") {
            const query = String(args.query || "").toLowerCase();
            const matches: Array<{ path: string; line: number; preview: string }> = [];
            for (const [fPath, fContent] of Object.entries(workspaceFiles)) {
              const lines = fContent.split("\n");
              lines.forEach((line, idx) => {
                if (line.toLowerCase().includes(query) && matches.length < 30) {
                  matches.push({
                    path: fPath,
                    line: idx + 1,
                    preview: line.trim().slice(0, 120),
                  });
                }
              });
            }
            resultPayload = { matches };
          } else {
            resultPayload = { error: `Ferramenta desconhecida: ${name}` };
          }

          sendSseEvent(res, "tool_result", {
            id: call.id,
            name,
            ok: !("error" in resultPayload),
          });

          functionResponseParts.push({
            functionResponse: {
              id: call.id,
              name,
              response: resultPayload,
            },
          });
        }

        contents.push({
          role: "user",
          parts: functionResponseParts,
        });
      }

      if (!finalText) {
        finalText =
          "Concluí a sequência de edições solicitada. Revise as alterações propostas abaixo.";
      }

      sendSseEvent(res, "done", {
        message: finalText,
        changes: Array.from(changeMap.values()),
      });
      res.end();
    } catch (err) {
      const message =
        err instanceof Error ? err.message : "Erro ao executar o agente Gemini.";
      sendSseEvent(res, "error", { error: message });
      res.end();
    }
  });

  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, "dist");
    app.use(express.static(distDir));
    app.get("*", (_req, res) => {
      res.sendFile(path.join(distDir, "index.html"));
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Orbit IDE server listening on http://localhost:${PORT}`);
  });
}

startServer();
