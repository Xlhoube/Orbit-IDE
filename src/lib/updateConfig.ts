export interface UpdateRepoConfig {
  owner: string;
  repo: string;
  branch: string;
  lastKnownSha?: string;
  ignoredSha?: string;
}

export interface UpdateCheckResult {
  ok: boolean;
  updateAvailable: boolean;
  currentVersion: string;
  remoteVersion: string | null;
  remoteSha: string;
  commitMessage: string;
  commitDate: string;
  releaseUrl: string | null;
  exeDownloadUrl: string | null;
  repoUrl: string;
  error?: string;
}

const UPDATE_REPO_STORAGE_KEY = "orbit_ide_update_repo_v1";

export function loadUpdateRepoConfig(): UpdateRepoConfig | null {
  try {
    const raw = localStorage.getItem(UPDATE_REPO_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<UpdateRepoConfig>;
    if (
      typeof parsed.owner === "string" &&
      parsed.owner.trim() &&
      typeof parsed.repo === "string" &&
      parsed.repo.trim()
    ) {
      return {
        owner: parsed.owner.trim(),
        repo: parsed.repo.trim(),
        branch:
          typeof parsed.branch === "string" && parsed.branch.trim()
            ? parsed.branch.trim()
            : "main",
        lastKnownSha:
          typeof parsed.lastKnownSha === "string" ? parsed.lastKnownSha : undefined,
        ignoredSha: typeof parsed.ignoredSha === "string" ? parsed.ignoredSha : undefined,
      };
    }
  } catch {
    // Ignore storage errors
  }
  return null;
}

export function saveUpdateRepoConfig(config: UpdateRepoConfig | null): void {
  try {
    if (!config) {
      localStorage.removeItem(UPDATE_REPO_STORAGE_KEY);
    } else {
      localStorage.setItem(UPDATE_REPO_STORAGE_KEY, JSON.stringify(config));
    }
  } catch {
    // Ignore storage errors
  }
}

export async function checkGitHubForUpdates(
  config: UpdateRepoConfig,
  currentVersion: string
): Promise<UpdateCheckResult> {
  const params = new URLSearchParams({
    owner: config.owner,
    repo: config.repo,
    branch: config.branch || "main",
    currentVersion,
  });
  if (config.lastKnownSha) {
    params.set("currentSha", config.lastKnownSha);
  }

  const res = await fetch(`/api/updates/check?${params.toString()}`, {
    credentials: "include",
  });
  const data = (await res.json()) as Partial<UpdateCheckResult> & { error?: string };
  if (!res.ok || !data.ok) {
    throw new Error(data.error || "Não foi possível verificar atualizações no GitHub.");
  }

  return {
    ok: true,
    updateAvailable: Boolean(data.updateAvailable),
    currentVersion: data.currentVersion || currentVersion,
    remoteVersion: data.remoteVersion ?? null,
    remoteSha: data.remoteSha || "",
    commitMessage: data.commitMessage || "",
    commitDate: data.commitDate || "",
    releaseUrl: data.releaseUrl ?? null,
    exeDownloadUrl: data.exeDownloadUrl ?? null,
    repoUrl: data.repoUrl || `https://github.com/${config.owner}/${config.repo}`,
  };
}
