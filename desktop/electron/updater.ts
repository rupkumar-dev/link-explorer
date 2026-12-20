export interface UpdateCheckResult {
  currentVersion: string;
  latestVersion: string;
  updateAvailable: boolean;
  releaseUrl: string;
  notes: string;
}

export function compareSemver(a: string, b: string): number {
  const pa = a.replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0);
  const pb = b.replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < 3; i++) {
    const diff = (pa[i] || 0) - (pb[i] || 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

export async function checkGithubReleaseUpdate(
  currentVersion: string,
  repo = 'rupkumar-dev/link-explorer'
): Promise<UpdateCheckResult> {
  const res = await fetch(`https://api.github.com/repos/${repo}/releases/latest`, {
    headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'LinkExplorer-Updater' }
  });
  if (!res.ok) {
    throw new Error(`Update check failed (${res.status})`);
  }
  const data = (await res.json()) as { tag_name?: string; html_url?: string; body?: string };
  const latestVersion = (data.tag_name || currentVersion).replace(/^v/i, '');
  return {
    currentVersion,
    latestVersion,
    updateAvailable: compareSemver(latestVersion, currentVersion) > 0,
    releaseUrl: data.html_url || `https://github.com/${repo}/releases`,
    notes: (data.body || '').slice(0, 500)
  };
}
