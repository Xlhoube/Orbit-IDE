const { app, BrowserWindow, dialog, ipcMain, shell } = require("electron");
const { spawn } = require("child_process");
const fs = require("fs");
const http = require("http");
const path = require("path");

const APP_ROOT = path.resolve(__dirname, "..");
const DIST_DIR = path.resolve(APP_ROOT, "dist");
const RELEASE_DIR = path.resolve(APP_ROOT, "release");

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

let mainWindow = null;
let geminiWindow = null;
let staticServer = null;

function getDesktopVersion() {
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(APP_ROOT, "package.json"), "utf8"));
    return typeof pkg.version === "string" && pkg.version.trim() ? pkg.version.trim() : "0.1.0";
  } catch {
    return "0.1.0";
  }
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

function startDistServer() {
  return new Promise((resolve) => {
    const server = http.createServer(async (req, res) => {
      const fullUrl = new URL(req.url || "/", "http://127.0.0.1");
      const reqUrl = fullUrl.pathname;

      if (reqUrl === "/api/health") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            ok: true,
            version: getDesktopVersion(),
            integratedGeminiAvailable: false,
            desktop: true,
          })
        );
        return;
      }

      if (reqUrl === "/api/updates/check") {
        const owner = (fullUrl.searchParams.get("owner") || "").trim();
        const repo = (fullUrl.searchParams.get("repo") || "").trim();
        const branch = (fullUrl.searchParams.get("branch") || "main").trim();
        const currentVersion =
          (fullUrl.searchParams.get("currentVersion") || "").trim() || getDesktopVersion();
        const currentSha = (fullUrl.searchParams.get("currentSha") || "").trim();

        const validOwner = /^[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,38})$/.test(owner);
        const validRepo = /^[a-zA-Z0-9._-]{1,100}$/.test(repo);
        const validBranch =
          /^[a-zA-Z0-9._/-]{1,100}$/.test(branch) &&
          !branch.includes("..") &&
          !branch.startsWith("/") &&
          !branch.endsWith("/");

        if (!validOwner || !validRepo || !validBranch) {
          res.writeHead(400, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: "Parâmetros owner, repo ou branch inválidos." }));
          return;
        }

        const headers = {
          Accept: "application/vnd.github+json",
          "User-Agent": "orbit-ide",
          "X-GitHub-Api-Version": "2022-11-28",
        };
        const repoBase = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;

        try {
          const commitRes = await fetch(
            `${repoBase}/commits/${encodeURIComponent(branch)}`,
            { headers }
          );
          if (!commitRes.ok) {
            res.writeHead(commitRes.status === 404 ? 404 : 502, {
              "Content-Type": "application/json",
            });
            res.end(
              JSON.stringify({ error: "Não foi possível consultar atualizações no GitHub." })
            );
            return;
          }
          const commitData = await commitRes.json();
          const remoteSha = commitData.sha || "";
          const commitMessage = String(commitData.commit?.message || "").split("\n")[0].slice(0, 180);
          const commitDate = commitData.commit?.committer?.date || "";

          let remoteVersion = null;
          try {
            const pkgRes = await fetch(
              `${repoBase}/contents/package.json?ref=${encodeURIComponent(branch)}`,
              { headers }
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
            const relRes = await fetch(`${repoBase}/releases/latest`, { headers });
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
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(
            JSON.stringify({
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
            })
          );
        } catch (err) {
          res.writeHead(500, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: err.message || "Erro ao verificar atualizações." }));
        }
        return;
      }

      if (reqUrl === "/api/agent") {
        res.writeHead(503, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            error:
              "No modo Desktop offline sem chave API, use a aba Gemini Web (janela nativa integrada) ou Chrome Nano.",
          })
        );
        return;
      }

      let filePath = path.join(
        DIST_DIR,
        reqUrl === "/" ? "index.html" : reqUrl.replace(/^\/+/, "")
      );

      if (!filePath.startsWith(DIST_DIR) || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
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
    return geminiWindow;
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

  return geminiWindow;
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
    const win = ensureGeminiWindow();
    const safePrompt = JSON.stringify(String(prompt || ""));
    const injected = await win.webContents.executeJavaScript(`
      (function() {
        const promptText = ${safePrompt};
        const editor = document.querySelector('rich-textarea [contenteditable="true"], [contenteditable="true"], textarea');
        if (!editor) return { ok: false, error: "Faça login no gemini.google.com primeiro e abra um chat." };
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
        }, 180);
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

function runSpawnCommand(cmd, args) {
  return new Promise((resolve) => {
    const child = spawn(cmd, args, {
      cwd: APP_ROOT,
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
      resolve({ ok: code === 0, output: output.slice(-4000), code });
    });
    child.on("error", (err) => {
      resolve({ ok: false, output: err.message, code: 1 });
    });
  });
}

ipcMain.handle("orbit:build-exe", async () => {
  const npmCmd = process.platform === "win32" ? "npm.cmd" : "npm";
  const res = await runSpawnCommand(npmCmd, ["run", "desktop:dist"]);
  if (!res.ok) {
    return { ok: false, error: res.output || "Falha ao executar desktop:dist." };
  }
  return { ok: true, output: res.output };
});

ipcMain.handle("orbit:update-and-build-exe", async (_event, payload = {}) => {
  const npmCmd = process.platform === "win32" ? "npm.cmd" : "npm";
  const buildExe = payload?.buildExe !== false;
  const owner = typeof payload?.owner === "string" ? payload.owner.trim() : "";
  const repo = typeof payload?.repo === "string" ? payload.repo.trim() : "";
  const branch =
    typeof payload?.branch === "string" && payload.branch.trim()
      ? payload.branch.trim()
      : "main";
  const logs = [];

  const validOwner = /^[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,38})$/.test(owner);
  const validRepo = /^[a-zA-Z0-9._-]{1,100}$/.test(repo);
  const validBranch =
    /^[a-zA-Z0-9._/-]{1,100}$/.test(branch) &&
    !branch.includes("..") &&
    !branch.startsWith("/") &&
    !branch.endsWith("/");

  if (fs.existsSync(path.join(APP_ROOT, ".git"))) {
    const pullArgs =
      validOwner && validRepo && validBranch
        ? ["pull", "--ff-only", "origin", branch]
        : ["pull", "--ff-only"];
    const pullRes = await runSpawnCommand("git", pullArgs);
    logs.push(pullRes.output);
    if (!pullRes.ok) {
      return { ok: false, error: logs.join("\n") || "Falha no git pull." };
    }
  } else if (validOwner && validRepo && validBranch) {
    const repoUrl = `https://github.com/${owner}/${repo}.git`;
    const initRes = await runSpawnCommand("git", ["init"]);
    logs.push(initRes.output);
    if (initRes.ok) {
      await runSpawnCommand("git", ["remote", "add", "origin", repoUrl]);
      const fetchRes = await runSpawnCommand("git", ["fetch", "origin", branch]);
      logs.push(fetchRes.output);
      if (fetchRes.ok) {
        const checkoutRes = await runSpawnCommand("git", ["reset", "--hard", "FETCH_HEAD"]);
        logs.push(checkoutRes.output);
      }
    }
  }

  const installRes = await runSpawnCommand(npmCmd, ["install", "--legacy-peer-deps"]);
  logs.push(installRes.output);
  if (!installRes.ok) {
    return { ok: false, error: logs.join("\n") || "Falha no npm install." };
  }

  if (buildExe) {
    const buildRes = await runSpawnCommand(npmCmd, ["run", "desktop:dist"]);
    logs.push(buildRes.output);
    if (!buildRes.ok) {
      return { ok: false, error: logs.join("\n") || "Falha ao compilar executável." };
    }
  } else {
    const webBuildRes = await runSpawnCommand(npmCmd, ["run", "build"]);
    logs.push(webBuildRes.output);
    if (!webBuildRes.ok) {
      return { ok: false, error: logs.join("\n") || "Falha ao compilar aplicativo." };
    }
  }

  return { ok: true, output: logs.filter(Boolean).join("\n").slice(-4000) };
});

ipcMain.handle("orbit:open-release-folder", async () => {
  if (fs.existsSync(RELEASE_DIR)) {
    await shell.openPath(RELEASE_DIR);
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
