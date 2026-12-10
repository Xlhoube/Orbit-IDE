const { app, BrowserWindow, dialog, ipcMain, safeStorage, shell } = require("electron");
const { spawn } = require("child_process");
const fs = require("fs");
const http = require("http");
const path = require("path");

const APP_ROOT = path.resolve(__dirname, "..");
const DIST_DIR = path.resolve(APP_ROOT, "dist");
const GITHUB_API_BASE = "https://api.github.com";

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".woff2": "font/woff2",
};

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

let mainWindow = null;
let geminiWindow = null;
let staticServer = null;
let memoryGithubToken = null;

function getConfigFilePath() {
  return path.join(app.getPath("userData"), "orbit-config.json");
}

function getTokenFilePath() {
  return path.join(app.getPath("userData"), "orbit-gh-token.bin");
}

function readOrbitConfig() {
  try {
    const raw = fs.readFileSync(getConfigFilePath(), "utf8");
    return JSON.parse(raw);
  } catch {
    return {};
  }
}

function writeOrbitConfig(patch) {
  try {
    const current = readOrbitConfig();
    const next = { ...current, ...patch };
    fs.mkdirSync(path.dirname(getConfigFilePath()), { recursive: true });
    fs.writeFileSync(getConfigFilePath(), JSON.stringify(next, null, 2), "utf8");
  } catch {
    // Ignore config write failure
  }
}

function saveDesktopGitHubToken(token) {
  memoryGithubToken = token || null;
  const tokenPath = getTokenFilePath();
  if (!token) {
    try {
      if (fs.existsSync(tokenPath)) fs.unlinkSync(tokenPath);
    } catch {
      // Ignore cleanup failure
    }
    return;
  }
  try {
    if (safeStorage && safeStorage.isEncryptionAvailable()) {
      const encrypted = safeStorage.encryptString(token);
      fs.mkdirSync(path.dirname(tokenPath), { recursive: true });
      fs.writeFileSync(tokenPath, encrypted);
    }
  } catch {
    // Fall back to in-memory storage for current session
  }
}

function loadDesktopGitHubToken() {
  if (memoryGithubToken) return memoryGithubToken;
  try {
    const tokenPath = getTokenFilePath();
    if (
      fs.existsSync(tokenPath) &&
      safeStorage &&
      safeStorage.isEncryptionAvailable()
    ) {
      const buf = fs.readFileSync(tokenPath);
      const decrypted = safeStorage.decryptString(buf);
      if (decrypted) {
        memoryGithubToken = decrypted;
        return decrypted;
      }
    }
  } catch {
    // Ignore decrypt errors
  }
  return null;
}

function isValidSourceRoot(dirPath) {
  if (!dirPath || typeof dirPath !== "string") return false;
  if (dirPath.includes(".asar")) return false;
  try {
    return (
      fs.existsSync(path.join(dirPath, "package.json")) &&
      (fs.existsSync(path.join(dirPath, "src")) ||
        fs.existsSync(path.join(dirPath, "server.ts")))
    );
  } catch {
    return false;
  }
}

function resolveSourceRoot() {
  const cfg = readOrbitConfig();
  const candidates = [
    cfg.sourceRoot,
    APP_ROOT,
    process.env.PORTABLE_EXECUTABLE_DIR
      ? path.resolve(process.env.PORTABLE_EXECUTABLE_DIR, "..")
      : null,
    process.env.PORTABLE_EXECUTABLE_DIR || null,
    path.resolve(path.dirname(process.execPath), ".."),
    path.resolve(path.dirname(process.execPath), "..", ".."),
    path.dirname(process.execPath),
    path.join(app.getPath("desktop"), "Projetos Antigravity", "Orbit"),
  ];

  for (const candidate of candidates) {
    if (candidate && isValidSourceRoot(candidate)) {
      return path.resolve(candidate);
    }
  }
  return null;
}

function getDesktopVersion() {
  const sourceRoot = resolveSourceRoot();
  const candidates = [
    sourceRoot ? path.join(sourceRoot, "package.json") : null,
    path.join(APP_ROOT, "package.json"),
  ].filter(Boolean);

  for (const pkgPath of candidates) {
    try {
      const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8"));
      if (typeof pkg.version === "string" && pkg.version.trim()) {
        return pkg.version.trim();
      }
    } catch {
      // Try next
    }
  }
  return "0.1.0";
}

function compareSemver(remoteVer, localVer) {
  if (!remoteVer) return 0;
  const parse = (v) =>
    String(v)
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

function isValidRepoOwner(owner) {
  return /^[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,38})$/.test(owner);
}

function isValidRepoName(name) {
  return /^[a-zA-Z0-9._-]{1,100}$/.test(name) && name !== "." && name !== "..";
}

function isValidBranchName(branch) {
  return (
    /^[a-zA-Z0-9._/-]{1,100}$/.test(branch) &&
    !branch.includes("..") &&
    !branch.startsWith("/") &&
    !branch.endsWith("/")
  );
}

function isSafeRepoFilePath(filePath) {
  if (!filePath || filePath.length > 260) return false;
  if (filePath.startsWith("/") || filePath.includes("\\") || filePath.includes("\0")) {
    return false;
  }
  const segments = filePath.split("/");
  return segments.every((seg) => seg.length > 0 && seg !== "." && seg !== "..");
}

function isBinaryFilePath(filePath) {
  return BINARY_EXTENSIONS.has(path.extname(filePath).toLowerCase());
}

function collectSourceFiles(rootDir, currentDir, out) {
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

async function githubFetch(token, apiPath, init = {}) {
  const headers = {
    Accept: "application/vnd.github+json",
    "User-Agent": "orbit-ide",
    "X-GitHub-Api-Version": "2022-11-28",
    ...(init.headers || {}),
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  return fetch(`${GITHUB_API_BASE}${apiPath}`, { ...init, headers });
}

class GitHubHttpError extends Error {
  constructor(status, message, requiresReauth = false) {
    super(message);
    this.status = status;
    this.requiresReauth = requiresReauth;
  }
}

async function pushEntriesToGitHub(token, options) {
  const { owner, repo, branch, commitMessage, entries } = options;
  const repoPath = `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;

  const refRes = await githubFetch(
    token,
    `${repoPath}/git/ref/heads/${encodeURIComponent(branch)}`
  );

  let headSha = null;
  let refExists = false;

  if (refRes.ok) {
    const refData = await refRes.json();
    headSha = refData.object?.sha || null;
    refExists = Boolean(headSha);
  } else {
    const repoInfoRes = await githubFetch(token, repoPath);
    if (!repoInfoRes.ok) {
      throw new GitHubHttpError(
        repoInfoRes.status,
        "Repositório não encontrado ou sem permissão."
      );
    }
    const repoInfo = await repoInfoRes.json();
    const defaultBranch = repoInfo.default_branch || "main";

    if (defaultBranch !== branch) {
      const defRefRes = await githubFetch(
        token,
        `${repoPath}/git/ref/heads/${encodeURIComponent(defaultBranch)}`
      );
      if (defRefRes.ok) {
        const defRef = await defRefRes.json();
        headSha = defRef.object?.sha || null;
      }
    }

    if (!headSha) {
      const firstEntry = entries[0];
      const base64First =
        firstEntry.encoding === "base64"
          ? firstEntry.content
          : Buffer.from(firstEntry.content, "utf8").toString("base64");
      const initRes = await githubFetch(
        token,
        `${repoPath}/contents/${firstEntry.filePath
          .split("/")
          .map(encodeURIComponent)
          .join("/")}`,
        {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            message: commitMessage,
            content: base64First,
            branch,
          }),
        }
      );
      if (!initRes.ok) {
        const errJson = await initRes.json().catch(() => ({}));
        throw new GitHubHttpError(
          initRes.status,
          errJson.message || "Falha ao inicializar repositório vazio."
        );
      }
      const initData = await initRes.json();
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

  const baseCommitRes = await githubFetch(token, `${repoPath}/git/commits/${headSha}`);
  if (!baseCommitRes.ok) {
    throw new GitHubHttpError(baseCommitRes.status, "Erro ao ler commit base.");
  }
  const baseCommit = await baseCommitRes.json();
  const baseTreeSha = baseCommit.tree?.sha;

  const treeItems = [];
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
          const errJson = await blobRes.json().catch(() => ({}));
          throw new GitHubHttpError(
            blobRes.status,
            errJson.message
              ? `Falha ao enviar ${entry.filePath}: ${errJson.message}`
              : `Falha ao enviar blob de ${entry.filePath}`
          );
        }
        const blobData = await blobRes.json();
        return {
          path: entry.filePath,
          mode: "100644",
          type: "blob",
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
    const errJson = await treeRes.json().catch(() => ({}));
    const ghMsg = errJson.message || "";
    if (ghMsg.toLowerCase().includes("workflow")) {
      throw new GitHubHttpError(
        403,
        "Seu token atual do GitHub não inclui a permissão 'workflow' para enviar .github/workflows/build-desktop.yml. Gere um token com 'repo' + 'workflow' ou desmarque a opção abaixo.",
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
  const newTree = await treeRes.json();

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
    const errJson = await commitRes.json().catch(() => ({}));
    throw new GitHubHttpError(
      commitRes.status,
      errJson.message
        ? `Falha ao criar commit no GitHub: ${errJson.message}`
        : "Falha ao criar commit no GitHub."
    );
  }
  const newCommit = await commitRes.json();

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
      const errJson = await updateRefRes.json().catch(() => ({}));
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
      const errJson = await createRefRes.json().catch(() => ({}));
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

function sendJson(res, status, data) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(data));
}

function readJsonBody(req, maxBytes = 6 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on("data", (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(new Error("Corpo da requisição excede o limite permitido."));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      try {
        const raw = Buffer.concat(chunks).toString("utf8");
        resolve(raw ? JSON.parse(raw) : {});
      } catch {
        reject(new Error("JSON inválido na requisição."));
      }
    });
    req.on("error", reject);
  });
}

function startDistServer() {
  return new Promise((resolve) => {
    let listeningPort = 0;

    const server = http.createServer(async (req, res) => {
      const fullUrl = new URL(req.url || "/", "http://127.0.0.1");
      const reqUrl = fullUrl.pathname;
      const method = (req.method || "GET").toUpperCase();

      // Origin verification for mutating requests on localhost
      if (method !== "GET" && method !== "HEAD" && reqUrl.startsWith("/api/")) {
        const expectedOrigin = `http://127.0.0.1:${listeningPort}`;
        const origin = req.headers.origin;
        if (!origin || origin !== expectedOrigin) {
          sendJson(res, 403, { error: "Origem local não autorizada." });
          return;
        }
      }

      if (reqUrl === "/api/health") {
        sendJson(res, 200, {
          ok: true,
          version: getDesktopVersion(),
          integratedGeminiAvailable: false,
          desktop: true,
          sourceRoot: resolveSourceRoot(),
        });
        return;
      }

      if (reqUrl === "/api/auth/url" && method === "GET") {
        sendJson(res, 200, { desktopTokenMode: true });
        return;
      }

      if (reqUrl === "/api/auth/status" && method === "GET") {
        const token = loadDesktopGitHubToken();
        if (!token) {
          sendJson(res, 200, { connected: false, desktopTokenMode: true });
          return;
        }
        try {
          const userRes = await githubFetch(token, "/user");
          if (!userRes.ok) {
            saveDesktopGitHubToken(null);
            sendJson(res, 200, { connected: false, desktopTokenMode: true });
            return;
          }
          const userData = await userRes.json();
          const scopesHeader = userRes.headers.get("x-oauth-scopes") || "";
          const scopes = scopesHeader
            .split(",")
            .map((s) => s.trim().toLowerCase())
            .filter(Boolean);
          sendJson(res, 200, {
            connected: true,
            desktopTokenMode: true,
            user: {
              login: userData.login,
              name: userData.name || userData.login,
              avatarUrl: userData.avatar_url || "",
              hasWorkflowScope: scopes.length === 0 ? undefined : scopes.includes("workflow"),
            },
          });
        } catch {
          sendJson(res, 200, { connected: false, desktopTokenMode: true });
        }
        return;
      }

      if (reqUrl === "/api/auth/token" && method === "POST") {
        try {
          const body = await readJsonBody(req);
          const token = typeof body.token === "string" ? body.token.trim() : "";
          if (!token) {
            sendJson(res, 400, { error: "Cole um token válido do GitHub." });
            return;
          }
          const userRes = await githubFetch(token, "/user");
          if (!userRes.ok) {
            sendJson(res, 401, {
              error: "Token inválido ou expirado no GitHub. Verifique as permissões.",
            });
            return;
          }
          const userData = await userRes.json();
          const scopesHeader = userRes.headers.get("x-oauth-scopes") || "";
          const scopes = scopesHeader
            .split(",")
            .map((s) => s.trim().toLowerCase())
            .filter(Boolean);
          saveDesktopGitHubToken(token);
          sendJson(res, 200, {
            ok: true,
            user: {
              login: userData.login,
              name: userData.name || userData.login,
              avatarUrl: userData.avatar_url || "",
              hasWorkflowScope: scopes.length === 0 ? undefined : scopes.includes("workflow"),
            },
          });
        } catch (err) {
          sendJson(res, 400, {
            error: err instanceof Error ? err.message : "Erro ao validar token.",
          });
        }
        return;
      }

      if (reqUrl === "/api/auth/logout" && method === "POST") {
        saveDesktopGitHubToken(null);
        sendJson(res, 200, { ok: true });
        return;
      }

      if (reqUrl === "/api/github/repos" && method === "GET") {
        const token = loadDesktopGitHubToken();
        if (!token) {
          sendJson(res, 401, { error: "Conecte sua conta do GitHub primeiro." });
          return;
        }
        try {
          const ghRes = await githubFetch(
            token,
            "/user/repos?sort=updated&per_page=100&visibility=all&affiliation=owner,collaborator,organization_member"
          );
          if (!ghRes.ok) {
            sendJson(res, ghRes.status, {
              error: "Não foi possível listar repositórios no GitHub.",
            });
            return;
          }
          const repos = await ghRes.json();
          sendJson(res, 200, {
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
          sendJson(res, 500, {
            error: err instanceof Error ? err.message : "Erro ao listar repositórios.",
          });
        }
        return;
      }

      if (reqUrl === "/api/github/repos" && method === "POST") {
        const token = loadDesktopGitHubToken();
        if (!token) {
          sendJson(res, 401, { error: "Conecte sua conta do GitHub primeiro." });
          return;
        }
        try {
          const body = await readJsonBody(req);
          const name = String(body.name || "").trim();
          if (!isValidRepoName(name)) {
            sendJson(res, 400, {
              error: "Nome de repositório inválido. Use letras, números, '.', '_' ou '-'.",
            });
            return;
          }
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
          const data = await createRes.json();
          if (!createRes.ok || !data.full_name) {
            sendJson(res, createRes.status, {
              error: data.message || "Não foi possível criar o repositório.",
            });
            return;
          }
          sendJson(res, 200, {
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
          sendJson(res, 500, {
            error: err instanceof Error ? err.message : "Erro ao criar repositório.",
          });
        }
        return;
      }

      if (reqUrl === "/api/github/push" && method === "POST") {
        const token = loadDesktopGitHubToken();
        if (!token) {
          sendJson(res, 401, { error: "Conecte sua conta do GitHub primeiro." });
          return;
        }
        try {
          const body = await readJsonBody(req);
          const owner = String(body.owner || "").trim();
          const repo = String(body.repo || "").trim();
          const branch = String(body.branch || "main").trim();
          const commitMessage = String(
            body.message || "Atualizar arquivos pelo Orbit IDE"
          )
            .trim()
            .slice(0, 300);
          const inputFiles = body.files || {};

          if (!isValidRepoOwner(owner) || !isValidRepoName(repo) || !isValidBranchName(branch)) {
            sendJson(res, 400, { error: "Repositório ou branch inválido." });
            return;
          }
          const fileEntries = Object.entries(inputFiles);
          if (fileEntries.length === 0 || fileEntries.length > 150) {
            sendJson(res, 400, { error: "Envie entre 1 e 150 arquivos por commit." });
            return;
          }
          for (const [fp, content] of fileEntries) {
            if (!isSafeRepoFilePath(fp) || typeof content !== "string") {
              sendJson(res, 400, { error: `Caminho de arquivo inválido: ${fp}` });
              return;
            }
          }

          const result = await pushEntriesToGitHub(token, {
            owner,
            repo,
            branch,
            commitMessage,
            entries: fileEntries.map(([filePath, content]) => ({
              filePath,
              content,
              encoding: "utf-8",
            })),
          });
          sendJson(res, 200, result);
        } catch (err) {
          const status = err instanceof GitHubHttpError ? err.status : 500;
          sendJson(res, status, {
            error: err instanceof Error ? err.message : "Erro ao enviar arquivos.",
            requiresReauth: err instanceof GitHubHttpError ? Boolean(err.requiresReauth) : false,
          });
        }
        return;
      }

      if (reqUrl === "/api/github/push-self" && method === "POST") {
        const token = loadDesktopGitHubToken();
        if (!token) {
          sendJson(res, 401, { error: "Conecte sua conta do GitHub primeiro." });
          return;
        }
        const sourceRoot = resolveSourceRoot();
        if (!sourceRoot) {
          sendJson(res, 400, {
            error:
              "Pasta do código-fonte do Orbit IDE não localizada automaticamente. Selecione a pasta local do projeto Orbit.",
            needsSourceFolder: true,
          });
          return;
        }

        try {
          const body = await readJsonBody(req);
          const owner = String(body.owner || "").trim();
          const repo = String(body.repo || "").trim();
          const branch = String(body.branch || "main").trim();
          const includeWorkflow = body.includeWorkflow !== false;
          const commitMessage = String(
            body.message || `Orbit IDE v${getDesktopVersion()} · Atualizar código-fonte`
          )
            .trim()
            .slice(0, 300);

          if (!isValidRepoOwner(owner) || !isValidRepoName(repo) || !isValidBranchName(branch)) {
            sendJson(res, 400, { error: "Repositório ou branch inválido." });
            return;
          }

          const rawFiles = [];
          collectSourceFiles(sourceRoot, sourceRoot, rawFiles);
          if (rawFiles.length === 0 || rawFiles.length > 250) {
            sendJson(res, 400, {
              error: "Quantidade de arquivos do Orbit IDE fora do limite esperado.",
            });
            return;
          }

          const entries = [];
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

          const result = await pushEntriesToGitHub(token, {
            owner,
            repo,
            branch,
            commitMessage,
            entries,
          });
          sendJson(res, 200, { ...result, appVersion: getDesktopVersion() });
        } catch (err) {
          const status = err instanceof GitHubHttpError ? err.status : 500;
          sendJson(res, status, {
            error:
              err instanceof Error ? err.message : "Erro ao enviar código do Orbit IDE.",
            requiresReauth: err instanceof GitHubHttpError ? Boolean(err.requiresReauth) : false,
          });
        }
        return;
      }

      if (reqUrl === "/api/updates/check" && method === "GET") {
        const owner = (fullUrl.searchParams.get("owner") || "").trim();
        const repo = (fullUrl.searchParams.get("repo") || "").trim();
        const branch = (fullUrl.searchParams.get("branch") || "main").trim();
        const currentVersion =
          (fullUrl.searchParams.get("currentVersion") || "").trim() || getDesktopVersion();
        const currentSha = (fullUrl.searchParams.get("currentSha") || "").trim();

        if (!isValidRepoOwner(owner) || !isValidRepoName(repo) || !isValidBranchName(branch)) {
          sendJson(res, 400, { error: "Parâmetros owner, repo ou branch inválidos." });
          return;
        }

        const token = loadDesktopGitHubToken();
        const repoPath = `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;

        try {
          const commitRes = await githubFetch(
            token,
            `${repoPath}/commits/${encodeURIComponent(branch)}`
          );
          if (!commitRes.ok) {
            sendJson(res, commitRes.status === 404 ? 404 : 502, {
              error:
                commitRes.status === 404
                  ? "Repositório ou branch não encontrado (se for privado, conecte seu token GitHub)."
                  : "Não foi possível consultar atualizações no GitHub.",
            });
            return;
          }
          const commitData = await commitRes.json();
          const remoteSha = commitData.sha || "";
          const commitMessage = String(commitData.commit?.message || "").split("\n")[0].slice(0, 180);
          const commitDate = commitData.commit?.committer?.date || "";

          let remoteVersion = null;
          try {
            const pkgRes = await githubFetch(
              token,
              `${repoPath}/contents/package.json?ref=${encodeURIComponent(branch)}`
            );
            if (pkgRes.ok) {
              const pkgJson = await pkgRes.json();
              if (pkgJson.content && pkgJson.encoding === "base64") {
                const decoded = Buffer.from(pkgJson.content, "base64").toString("utf8");
                const parsedPkg = JSON.parse(decoded);
                if (typeof parsedPkg.version === "string" && parsedPkg.version.trim()) {
                  remoteVersion = parsedPkg.version.trim();
                }
              }
            }
          } catch {
            // Optional
          }

          let releaseUrl = null;
          let exeDownloadUrl = null;
          try {
            const relRes = await githubFetch(token, `${repoPath}/releases/latest`);
            if (relRes.ok) {
              const relData = await relRes.json();
              if (typeof relData.html_url === "string" && relData.html_url.startsWith("https://")) {
                releaseUrl = relData.html_url;
              }
              const exeAsset = Array.isArray(relData.assets)
                ? relData.assets.find(
                    (a) =>
                      typeof a.name === "string" &&
                      a.name.toLowerCase().endsWith(".exe") &&
                      typeof a.browser_download_url === "string" &&
                      a.browser_download_url.startsWith("https://")
                  )
                : null;
              if (exeAsset?.browser_download_url) {
                exeDownloadUrl = exeAsset.browser_download_url;
              }
            }
          } catch {
            // Optional
          }

          const newerVersion = compareSemver(remoteVersion, currentVersion) > 0;
          const newerSha = Boolean(currentSha && remoteSha && remoteSha !== currentSha);
          sendJson(res, 200, {
            ok: true,
            updateAvailable: newerVersion || newerSha,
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
          sendJson(res, 500, {
            error: err instanceof Error ? err.message : "Erro ao verificar atualizações.",
          });
        }
        return;
      }

      if (reqUrl === "/api/agent") {
        sendJson(res, 503, {
          error:
            "No modo Desktop offline, use a aba Automático ou Gemini Web (janela nativa integrada).",
        });
        return;
      }

      // Never serve index.html for unknown API routes
      if (reqUrl.startsWith("/api/")) {
        sendJson(res, 404, { error: "Endpoint da API não disponível no modo Desktop." });
        return;
      }

      let filePath = path.join(
        DIST_DIR,
        reqUrl === "/" ? "index.html" : reqUrl.replace(/^\/+/, "")
      );

      if (
        !filePath.startsWith(DIST_DIR) ||
        !fs.existsSync(filePath) ||
        fs.statSync(filePath).isDirectory()
      ) {
        filePath = path.join(DIST_DIR, "index.html");
      }

      const ext = path.extname(filePath).toLowerCase();
      res.writeHead(200, {
        "Content-Type": MIME_TYPES[ext] || "application/octet-stream",
      });
      fs.createReadStream(filePath).pipe(res);
    });

    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      listeningPort = address.port;
      resolve({ server, port: address.port });
    });
  });
}

function walkDirectory(rootDir, currentDir, acc) {
  const entries = fs.readdirSync(currentDir, { withFileTypes: true });
  for (const entry of entries) {
    if (
      entry.name === "node_modules" ||
      entry.name === ".git" ||
      entry.name === "dist" ||
      entry.name.startsWith(".")
    ) {
      continue;
    }
    const fullPath = path.join(currentDir, entry.name);
    const relPath = path.relative(rootDir, fullPath).split(path.sep).join("/");
    if (entry.isDirectory()) {
      walkDirectory(rootDir, fullPath, acc);
    } else if (entry.isFile()) {
      if (Object.keys(acc).length >= 120) return;
      const stat = fs.statSync(fullPath);
      if (stat.size < 300_000) {
        acc[relPath] = fs.readFileSync(fullPath, "utf8");
      }
    }
  }
}

async function createMainWindow() {
  const { server, port } = await startDistServer();
  staticServer = server;

  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1024,
    minHeight: 680,
    title: "Orbit IDE",
    backgroundColor: "#0B0F17",
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  const devUrl = process.env.ORBIT_DEV_URL;
  if (devUrl) {
    await mainWindow.loadURL(devUrl);
  } else {
    await mainWindow.loadURL(`http://127.0.0.1:${port}`);
  }

  mainWindow.on("closed", () => {
    mainWindow = null;
  });
}

function ensureGeminiWindow() {
  if (geminiWindow && !geminiWindow.isDestroyed()) {
    geminiWindow.show();
    geminiWindow.focus();
    return { win: geminiWindow, isNew: false };
  }

  geminiWindow = new BrowserWindow({
    width: 1024,
    height: 780,
    title: "Gemini Web — Sessão do Browser",
    backgroundColor: "#0F141F",
    webPreferences: {
      partition: "persist:orbit-gemini-web",
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  geminiWindow.loadURL("https://gemini.google.com/app");
  geminiWindow.on("closed", () => {
    geminiWindow = null;
  });

  return { win: geminiWindow, isNew: true };
}

function waitForWindowReady(win) {
  return new Promise((resolve) => {
    if (!win.webContents.isLoading()) {
      resolve();
      return;
    }
    const timer = setTimeout(resolve, 6000);
    win.webContents.once("did-finish-load", () => {
      clearTimeout(timer);
      resolve();
    });
  });
}

ipcMain.handle("orbit:open-folder", async () => {
  const result = await dialog.showOpenDialog(mainWindow, {
    properties: ["openDirectory"],
    title: "Selecionar pasta do projeto",
  });

  if (result.canceled || !result.filePaths.length) {
    return { canceled: true };
  }

  const folderPath = result.filePaths[0];
  const files = {};
  walkDirectory(folderPath, folderPath, files);

  return {
    canceled: false,
    folderPath,
    folderName: path.basename(folderPath),
    files,
  };
});

ipcMain.handle("orbit:get-source-root", async () => {
  return { sourceRoot: resolveSourceRoot() };
});

ipcMain.handle("orbit:select-source-root", async () => {
  const result = await dialog.showOpenDialog(mainWindow, {
    properties: ["openDirectory"],
    title: "Selecionar pasta do código-fonte do Orbit IDE",
  });
  if (result.canceled || !result.filePaths.length) {
    return { canceled: true };
  }
  const chosen = path.resolve(result.filePaths[0]);
  if (!isValidSourceRoot(chosen)) {
    return {
      canceled: false,
      ok: false,
      error: "A pasta escolhida não parece conter o código-fonte do Orbit IDE (package.json + src/).",
    };
  }
  writeOrbitConfig({ sourceRoot: chosen });
  return { canceled: false, ok: true, sourceRoot: chosen };
});

ipcMain.handle("orbit:write-file", async (_event, { folderPath, relativePath, content }) => {
  try {
    const resolvedRoot = path.resolve(folderPath);
    const target = path.resolve(resolvedRoot, relativePath);
    if (!target.startsWith(resolvedRoot + path.sep)) {
      return { ok: false, error: "Caminho inválido." };
    }
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, content, "utf8");
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err.message };
  }
});

ipcMain.handle("orbit:delete-file", async (_event, { folderPath, relativePath }) => {
  try {
    const resolvedRoot = path.resolve(folderPath);
    const target = path.resolve(resolvedRoot, relativePath);
    if (!target.startsWith(resolvedRoot + path.sep)) {
      return { ok: false, error: "Caminho inválido." };
    }
    if (fs.existsSync(target)) {
      fs.unlinkSync(target);
    }
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err.message };
  }
});

ipcMain.handle("orbit:open-gemini-web", async () => {
  ensureGeminiWindow();
  return { ok: true };
});

ipcMain.handle("orbit:send-to-gemini-web", async (_event, { prompt }) => {
  try {
    const { win } = ensureGeminiWindow();
    await waitForWindowReady(win);
    const safePrompt = JSON.stringify(String(prompt || ""));
    const injected = await win.webContents.executeJavaScript(`
      (async function() {
        const promptText = ${safePrompt};
        let editor = null;
        for (let i = 0; i < 16; i++) {
          editor = document.querySelector('rich-textarea [contenteditable="true"], [contenteditable="true"], textarea');
          if (editor) break;
          await new Promise((r) => setTimeout(r, 250));
        }
        if (!editor) return { ok: false, error: "Faça login no gemini.google.com na janela aberta e abra um chat." };
        editor.focus();
        if (editor.tagName === "TEXTAREA") {
          editor.value = promptText;
          editor.dispatchEvent(new Event("input", { bubbles: true }));
        } else {
          document.execCommand("selectAll", false, null);
          document.execCommand("insertText", false, promptText);
          editor.dispatchEvent(new Event("input", { bubbles: true }));
        }
        setTimeout(() => {
          const sendBtn = document.querySelector('button[aria-label*="Enviar"], button[aria-label*="Send"], button.send-button');
          if (sendBtn && !sendBtn.disabled) sendBtn.click();
        }, 220);
        return { ok: true, sent: true };
      })();
    `);
    return injected;
  } catch (err) {
    return { ok: false, error: err.message };
  }
});

ipcMain.handle("orbit:read-gemini-web-latest", async () => {
  try {
    if (!geminiWindow || geminiWindow.isDestroyed()) {
      return { ok: false, error: "Abra a janela do Gemini Web primeiro." };
    }
    const result = await geminiWindow.webContents.executeJavaScript(`
      (function() {
        const responses = document.querySelectorAll('model-response, .model-response-text, message-content');
        if (!responses || responses.length === 0) {
          return { ok: false, error: "Nenhuma resposta encontrada ainda na janela do Gemini Web." };
        }
        const last = responses[responses.length - 1];
        const text = last.innerText || last.textContent || "";
        return { ok: true, text };
      })();
    `);
    return result;
  } catch (err) {
    return { ok: false, error: err.message };
  }
});

function runSpawnCommand(cwd, cmd, args) {
  return new Promise((resolve) => {
    const child = spawn(cmd, args, {
      cwd,
      shell: false,
    });
    let output = "";
    child.stdout.on("data", (d) => {
      output += d.toString();
    });
    child.stderr.on("data", (d) => {
      output += d.toString();
    });
    child.on("close", (code) => {
      resolve({ ok: code === 0, output: output.slice(-4000), code });
    });
    child.on("error", (err) => {
      resolve({ ok: false, output: err.message, code: 1 });
    });
  });
}

function runNpmCommand(cwd, npmArgs) {
  if (process.platform === "win32") {
    const comspec = process.env.ComSpec || "cmd.exe";
    return runSpawnCommand(cwd, comspec, ["/d", "/s", "/c", "npm", ...npmArgs]);
  }
  return runSpawnCommand(cwd, "npm", npmArgs);
}

ipcMain.handle("orbit:build-exe", async () => {
  const sourceRoot = resolveSourceRoot();
  if (!sourceRoot) {
    return {
      ok: false,
      needsSourceFolder: true,
      error:
        "Pasta do código-fonte do Orbit IDE não localizada automaticamente. Selecione a pasta local do projeto (ex: Orbit).",
    };
  }
  const res = await runNpmCommand(sourceRoot, ["run", "desktop:dist"]);
  if (!res.ok) {
    return { ok: false, error: res.output || "Falha ao executar desktop:dist." };
  }
  return { ok: true, output: res.output };
});

ipcMain.handle("orbit:update-and-build-exe", async (_event, payload = {}) => {
  const sourceRoot = resolveSourceRoot();
  if (!sourceRoot) {
    return {
      ok: false,
      needsSourceFolder: true,
      error:
        "Pasta do código-fonte do Orbit IDE não localizada automaticamente. Selecione a pasta local do projeto (ex: Orbit).",
    };
  }

  const buildExe = payload?.buildExe !== false;
  const owner = typeof payload?.owner === "string" ? payload.owner.trim() : "";
  const repo = typeof payload?.repo === "string" ? payload.repo.trim() : "";
  const branch =
    typeof payload?.branch === "string" && payload.branch.trim()
      ? payload.branch.trim()
      : "main";
  const logs = [];

  const validOwner = isValidRepoOwner(owner);
  const validRepo = isValidRepoName(repo);
  const validBranch = isValidBranchName(branch);

  if (fs.existsSync(path.join(sourceRoot, ".git"))) {
    const pullArgs =
      validOwner && validRepo && validBranch
        ? ["pull", "--ff-only", "origin", branch]
        : ["pull", "--ff-only"];
    const pullRes = await runSpawnCommand(sourceRoot, "git", pullArgs);
    logs.push(pullRes.output);
    if (!pullRes.ok) {
      return { ok: false, error: logs.join("\n") || "Falha no git pull." };
    }
  } else if (validOwner && validRepo && validBranch) {
    const repoUrl = `https://github.com/${owner}/${repo}.git`;
    const initRes = await runSpawnCommand(sourceRoot, "git", ["init"]);
    logs.push(initRes.output);
    if (initRes.ok) {
      await runSpawnCommand(sourceRoot, "git", ["remote", "add", "origin", repoUrl]);
      const fetchRes = await runSpawnCommand(sourceRoot, "git", ["fetch", "origin", branch]);
      logs.push(fetchRes.output);
      if (fetchRes.ok) {
        const checkoutRes = await runSpawnCommand(sourceRoot, "git", ["reset", "--hard", "FETCH_HEAD"]);
        logs.push(checkoutRes.output);
      }
    }
  }

  const installRes = await runNpmCommand(sourceRoot, ["install", "--legacy-peer-deps"]);
  logs.push(installRes.output);
  if (!installRes.ok) {
    return { ok: false, error: logs.join("\n") || "Falha no npm install." };
  }

  if (buildExe) {
    const buildRes = await runNpmCommand(sourceRoot, ["run", "desktop:dist"]);
    logs.push(buildRes.output);
    if (!buildRes.ok) {
      return { ok: false, error: logs.join("\n") || "Falha ao compilar executável." };
    }
  } else {
    const webBuildRes = await runNpmCommand(sourceRoot, ["run", "build"]);
    logs.push(webBuildRes.output);
    if (!webBuildRes.ok) {
      return { ok: false, error: logs.join("\n") || "Falha ao compilar aplicativo." };
    }
  }

  return { ok: true, output: logs.filter(Boolean).join("\n").slice(-4000) };
});

ipcMain.handle("orbit:open-release-folder", async () => {
  const sourceRoot = resolveSourceRoot();
  const targetDir = sourceRoot ? path.join(sourceRoot, "release") : path.join(APP_ROOT, "release");
  if (fs.existsSync(targetDir)) {
    await shell.openPath(targetDir);
  }
  return { ok: true };
});

ipcMain.handle("orbit:open-external", async (_event, { url }) => {
  try {
    const parsed = new URL(String(url || ""));
    if (parsed.protocol === "https:") {
      await shell.openExternal(parsed.toString());
      return { ok: true };
    }
  } catch {
    // Ignore invalid URLs
  }
  return { ok: false };
});

app.whenReady().then(createMainWindow);

app.on("window-all-closed", () => {
  if (staticServer) {
    staticServer.close();
  }
  if (process.platform !== "darwin") {
    app.quit();
  }
});

app.on("activate", () => {
  if (BrowserWindow.getAllWindows().length === 0) {
    createMainWindow();
  }
});
