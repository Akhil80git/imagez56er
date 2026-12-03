interface VercelReq {
  method?: string;
  query?: Record<string, string | string[] | undefined>;
}

interface VercelRes {
  status: (code: number) => VercelRes;
  setHeader: (name: string, value: string) => void;
  json: (body: unknown) => void;
}

function getQueryString(
  query: Record<string, string | string[] | undefined> | undefined,
  key: string
): string {
  const val = query?.[key];
  if (Array.isArray(val)) return val[0] ?? '';
  return val ?? '';
}

function isSafeSlug(val: string): boolean {
  return /^[a-zA-Z0-9._-]{1,100}$/.test(val);
}

function isSafePath(val: string): boolean {
  return /^[a-zA-Z0-9._/-]{1,200}$/.test(val) && !val.includes('..');
}

export default async function handler(req: VercelReq, res: VercelRes) {
  res.setHeader('Cache-Control', 'public, max-age=0, s-maxage=5, stale-while-revalidate=25');

  if (req.method !== 'GET') {
    res.setHeader('Cache-Control', 'no-store');
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }

  const owner = getQueryString(req.query, 'owner').trim();
  const repo = getQueryString(req.query, 'repo').trim();
  const branch = (getQueryString(req.query, 'branch') || 'main').trim();
  const filePath = (getQueryString(req.query, 'path') || 'live-page/index.html')
    .replace(/^\/+/, '')
    .trim();
  const lastSha = getQueryString(req.query, 'lastSha').trim();

  if (!isSafeSlug(owner) || !isSafeSlug(repo) || !isSafePath(branch) || !isSafePath(filePath)) {
    res.status(400).json({ error: 'Invalid repository parameters' });
    return;
  }

  try {
    // 1. Read branch Atom feed (no GitHub REST API 60/hr limit, max-age=0 cache header)
    const atomUrl = `https://github.com/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/commits/${encodeURIComponent(branch)}.atom?_t=${Date.now()}`;
    const atomRes = await fetch(atomUrl, {
      cache: 'no-store',
      headers: {
        'User-Agent': 'GitCDN-Studio-LivePreview/1.0',
        Accept: 'application/atom+xml, text/xml',
      },
    });

    let commitSha = '';
    if (atomRes.ok) {
      const atomXml = await atomRes.text();
      const match = atomXml.match(/Commit\/([0-9a-f]{40})/i);
      if (match?.[1]) {
        commitSha = match[1];
      }
    }

    if (commitSha && lastSha && commitSha === lastSha) {
      res.status(200).json({ ok: true, changed: false, commitSha });
      return;
    }

    // 2. Fetch pinned commit file so CDN never serves stale branch-cached content
    const refSegment = commitSha || encodeURIComponent(branch);
    const encodedFile = filePath
      .split('/')
      .filter(Boolean)
      .map((s) => encodeURIComponent(s))
      .join('/');
    const rawUrl = `https://raw.githubusercontent.com/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/${refSegment}/${encodedFile}?_t=${Date.now()}`;
    const rawRes = await fetch(rawUrl, {
      cache: 'no-store',
      headers: { 'User-Agent': 'GitCDN-Studio-LivePreview/1.0' },
    });

    if (rawRes.status === 404) {
      res.status(200).json({ ok: true, exists: false, changed: false, commitSha, html: '' });
      return;
    }

    if (!rawRes.ok) {
      res.status(502).json({ error: `Upstream GitHub raw returned ${rawRes.status}` });
      return;
    }

    const html = await rawRes.text();
    res.status(200).json({
      ok: true,
      exists: true,
      changed: true,
      commitSha: commitSha || 'branch',
      html,
    });
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Unable to fetch live GitHub HTML.',
    });
  }
}
