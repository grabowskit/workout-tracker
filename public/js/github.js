// Thin GitHub REST client for the private data repo.
import { b64decode, b64encode } from './util.js';

export class GitHubError extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}

export class GitHub {
  constructor({ token, repo }) {
    this.token = token;
    this.repo = repo;
    this.tokenExpires = null;
  }

  async req(method, path, body) {
    let r;
    try {
      r = await fetch('https://api.github.com' + path, {
        method,
        cache: 'no-store',
        headers: {
          Authorization: 'Bearer ' + this.token,
          Accept: 'application/vnd.github+json',
          'X-GitHub-Api-Version': '2022-11-28',
          ...(body ? { 'Content-Type': 'application/json' } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
      });
    } catch {
      throw new GitHubError('offline', 0);
    }
    const exp = r.headers.get('github-authentication-token-expiration');
    if (exp) this.tokenExpires = exp;
    const text = await r.text();
    const data = text ? JSON.parse(text) : null;
    if (!r.ok) throw new GitHubError(data?.message || r.statusText, r.status);
    return data;
  }

  path(p) {
    return p.split('/').map(encodeURIComponent).join('/');
  }

  repoInfo() {
    return this.req('GET', `/repos/${this.repo}`);
  }

  /** Every file in the branch with its blob SHA. An empty repo has none. */
  async tree(branch) {
    try {
      const data = await this.req('GET', `/repos/${this.repo}/git/trees/${encodeURIComponent(branch)}?recursive=1`);
      return data.tree.filter((t) => t.type === 'blob');
    } catch (e) {
      if (e.status === 409 || e.status === 404) return [];
      throw e;
    }
  }

  async blob(sha) {
    const data = await this.req('GET', `/repos/${this.repo}/git/blobs/${sha}`);
    return b64decode(data.content);
  }

  /** Current {sha, text} of a file, or null when it doesn't exist. */
  async getFile(path, branch) {
    try {
      const data = await this.req('GET', `/repos/${this.repo}/contents/${this.path(path)}?ref=${encodeURIComponent(branch)}`);
      return { sha: data.sha, text: b64decode(data.content) };
    } catch (e) {
      if (e.status === 404) return null;
      throw e;
    }
  }

  /** Create or replace a file. Returns the new blob SHA. */
  async putFile(path, text, sha, branch, message) {
    const data = await this.req('PUT', `/repos/${this.repo}/contents/${this.path(path)}`, {
      message,
      content: b64encode(text),
      branch,
      ...(sha ? { sha } : {}),
    });
    return data.content.sha;
  }
}
