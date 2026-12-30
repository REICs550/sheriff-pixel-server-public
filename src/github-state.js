// Optional durable testnet state in a dedicated branch of a private GitHub repository.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ALLOWED_FILES = Object.freeze(['tournament-v6.json', 'feedback.json']);
const allowed = new Set(ALLOWED_FILES);

function assertAllowed(file) {
  if (!allowed.has(file)) throw new Error('state file is not allowlisted for GitHub persistence');
}
function parseState(file, text) {
  let value;
  try {
    if (typeof text !== 'string') throw new Error('not a string');
    value = JSON.parse(text);
  } catch { throw new Error('invalid JSON for ' + file); }
  const object = value && typeof value === 'object' && !Array.isArray(value);
  if (file === 'tournament-v6.json' ? !object : !(Array.isArray(value) || (object && Array.isArray(value.reports)))) {
    throw new Error('unexpected state shape for ' + file);
  }
  return value;
}
function semantic(file, text) {
  if (file !== 'tournament-v6.json' || text == null) return text;
  const value = JSON.parse(text);
  delete value.lastBlock;
  return JSON.stringify(value);
}
function atomicWrite(target, text) {
  fs.mkdirSync(path.dirname(target), { recursive: true });
  const tmp = target + '.tmp-' + process.pid + '-' + crypto.randomBytes(6).toString('hex');
  let fd;
  try {
    fd = fs.openSync(tmp, 'wx', 0o600);
    fs.writeFileSync(fd, text, 'utf8');
    fs.fsyncSync(fd);
    fs.closeSync(fd); fd = undefined;
    fs.renameSync(tmp, target);
  } finally {
    if (fd !== undefined) { try { fs.closeSync(fd); } catch {} }
    try { fs.unlinkSync(tmp); } catch (e) { if (e.code !== 'ENOENT') throw e; }
  }
}
function stateError(message, status) {
  const e = new Error(message);
  e.githubStateError = true;
  if (status) e.status = status;
  return e;
}
function safeMessage(e) {
  return e && e.githubStateError ? e.message : 'GitHub state operation failed';
}

function createGitHubState({
  env = process.env,
  apiBase = 'https://api.github.com',
  debounceMs = 250,
  retryMs = 5000,
  requestTimeoutMs = 6000,
  deferCursorUpdates = false,
  log = message => console.error(new Date().toISOString() + ' ' + message),
} = {}) {
  const token = env.STATE_GITHUB_TOKEN;
  const repo = env.STATE_GITHUB_REPO;
  const branch = env.STATE_GITHUB_BRANCH || 'state-testnet';
  const enabled = !!(token && repo);

  if (!enabled) {
    return {
      enabled: false,
      partiallyConfigured: !!(token || repo),
      async restoreFromGitHub() { return []; },
      scheduleSync() { return false; },
      async flush() {},
      close() {},
      status() { return { enabled: false }; },
    };
  }
  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo) || repo.split('/').some(p => p === '.' || p === '..')) {
    throw stateError('STATE_GITHUB_REPO must be owner/repo');
  }
  if (branch === 'main' || branch === 'master') throw stateError('STATE_GITHUB_BRANCH must be a dedicated state branch');

  const base = apiBase.replace(/\/$/, '') + '/repos/' + repo.split('/').map(encodeURIComponent).join('/');
  const shas = new Map();
  const known = new Set();
  const remoteText = new Map();
  const latest = new Map();
  const pending = new Map();
  const deferred = new Map();
  let timer = null, worker = null, failures = 0, retryNotBefore = 0, closed = false;
  let lastError = null;

  async function request(method, route, body) {
    let response;
    try {
      response = await fetch(base + route, {
        method,
        redirect: 'error',
        headers: {
          Authorization: 'Bearer ' + token,
          Accept: 'application/vnd.github+json',
          'X-GitHub-Api-Version': '2022-11-28',
          'User-Agent': 'sheriff-pixel-state',
          'Cache-Control': 'no-cache',
          ...(body ? { 'Content-Type': 'application/json' } : {}),
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
        signal: AbortSignal.timeout(requestTimeoutMs),
      });
      let data = null;
      if (response.ok) {
        try { data = await response.json(); }
        catch { throw stateError('GitHub returned an invalid response'); }
      } else {
        await response.arrayBuffer().catch(() => {});
      }
      if (response.status === 403 || response.status === 429) {
        const retryAfter = Number(response.headers.get('retry-after'));
        const reset = Number(response.headers.get('x-ratelimit-reset'));
        if (retryAfter > 0) retryNotBefore = Date.now() + retryAfter * 1000;
        else if (response.headers.get('x-ratelimit-remaining') === '0' && reset > 0) retryNotBefore = reset * 1000;
      }
      return { status: response.status, ok: response.ok, data };
    } catch (e) {
      if (e && e.githubStateError) throw e;
      throw stateError('GitHub ' + method + ' request failed or timed out');
    }
  }

  async function checkBranch() {
    const r = await request('GET', '/branches/' + encodeURIComponent(branch));
    if (!r.ok) throw stateError('GitHub state branch unavailable (HTTP ' + r.status + ')', r.status);
  }

  function decode(data, file) {
    if (!data || data.encoding !== 'base64' || typeof data.content !== 'string') {
      throw stateError('GitHub returned unsupported content for ' + file);
    }
    const b64 = data.content.replace(/\s/g, '');
    if (!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(b64)) {
      throw stateError('GitHub returned invalid base64 for ' + file);
    }
    return Buffer.from(b64, 'base64').toString('utf8');
  }

  async function getFile(file) {
    assertAllowed(file);
    const r = await request('GET', '/contents/' + encodeURIComponent(file) + '?ref=' + encodeURIComponent(branch));
    if (r.status === 404) {
      // GitHub also returns 404 for inaccessible private repositories or a missing branch.
      await checkBranch();
      return null;
    }
    if (!r.ok) throw stateError('GitHub read of ' + file + ' failed (HTTP ' + r.status + ')', r.status);
    let data = r.data;
    if (!data || Array.isArray(data) || (data.type && data.type !== 'file') || typeof data.sha !== 'string' || !data.sha) {
      throw stateError('GitHub returned an unexpected file for ' + file);
    }
    const sha = data.sha;
    if (data.encoding === 'none' || (typeof data.content !== 'string') || (data.size > 0 && !data.content)) {
      const blob = await request('GET', '/git/blobs/' + encodeURIComponent(sha));
      if (!blob.ok) throw stateError('GitHub blob read of ' + file + ' failed (HTTP ' + blob.status + ')', blob.status);
      data = blob.data;
    }
    const text = decode(data, file);
    try { parseState(file, text); }
    catch { throw stateError('GitHub state file ' + file + ' contains invalid JSON or an unexpected shape'); }
    return { sha, text };
  }

  function remember(file, value) {
    known.add(file);
    if (value) { shas.set(file, value.sha); remoteText.set(file, value.text); }
    else { shas.delete(file); remoteText.delete(file); }
  }

  async function restoreFromGitHub(dataDir, files = ALLOWED_FILES, { localFeedbackFile = 'feedback.json' } = {}) {
    if (!Array.isArray(files)) throw new Error('files must be an array');
    files.forEach(assertAllowed);
    if (!['feedback.json', 'bug-reports.json'].includes(localFeedbackFile)) throw new Error('invalid local feedback file');
    if (worker || pending.size) throw stateError('cannot restore GitHub state while writes are pending');
    const resolved = path.resolve(dataDir);
    const real = fs.existsSync(resolved) ? fs.realpathSync(resolved) : resolved;
    if ([resolved, real].some(p => p.split(path.sep).includes('.secrets'))) throw new Error('refusing to restore state into a secrets directory');

    const repository = await request('GET', '');
    if (!repository.ok) throw stateError('GitHub state repository unavailable (HTTP ' + repository.status + ')', repository.status);
    if (!repository.data || repository.data.private !== true) throw stateError('GitHub state repository must be private');
    await checkBranch();

    // Validate every remote file before changing any local file.
    const fetched = [];
    for (const file of files) fetched.push({ file, value: await getFile(file) });
    const restored = [];
    for (const { file, value } of fetched) {
      if (value) {
        const local = file === 'feedback.json' ? localFeedbackFile : file;
        atomicWrite(path.join(resolved, local), value.text);
        latest.set(file, value.text);
        restored.push(file);
      }
      remember(file, value);
    }
    return restored;
  }

  function clearTimer() {
    if (timer) clearTimeout(timer);
    timer = null;
  }
  function arm(delay) {
    if (closed) return;
    if (timer) return;
    timer = setTimeout(() => {
      timer = null;
      if (pending.size) startWorker().catch(() => {});
    }, Math.max(0, delay));
    timer.unref();
  }

  async function put(file, text) {
    const sha = shas.get(file);
    return request('PUT', '/contents/' + encodeURIComponent(file), {
      message: 'Update testnet ' + file,
      content: Buffer.from(text, 'utf8').toString('base64'),
      branch,
      ...(sha ? { sha } : {}),
    });
  }

  async function commit(file, text) {
    if (!known.has(file)) remember(file, await getFile(file));
    if (remoteText.has(file) && remoteText.get(file) === text) return;
    let r = await put(file, text);
    if (r.status === 409 || r.status === 422) {
      // A previous request may have succeeded even if its response was lost.
      const current = await getFile(file);
      remember(file, current);
      if (current && current.text === text) return;
      if (r.status === 409 || current) r = await put(file, text);
    }
    if (!r.ok) throw stateError('GitHub write of ' + file + ' failed (HTTP ' + r.status + ')', r.status);
    const sha = r.data && r.data.content && r.data.content.sha;
    if (typeof sha !== 'string' || !sha) {
      known.delete(file);
      throw stateError('GitHub write of ' + file + ' returned no SHA');
    }
    remember(file, { sha, text });
  }

  function requeue(file, text) {
    if (!pending.has(file)) {
      // A cursor-only update may contain a newer version of the failed snapshot.
      const newer = deferred.get(file);
      pending.set(file, newer !== undefined ? newer : text);
      deferred.delete(file);
    }
  }

  function startWorker() {
    clearTimer();
    if (worker) return worker;
    worker = (async () => {
      try {
        while (pending.size) {
          const [file, text] = pending.entries().next().value;
          pending.delete(file);
          try { await commit(file, text); }
          catch (e) { requeue(file, text); throw e; }
          failures = 0;
          lastError = null;
        }
      } catch (e) {
        failures++;
        lastError = safeMessage(e);
        log('github state: ' + lastError + '; changes remain pending');
        const delay = Math.min(60000, retryMs * Math.pow(2, Math.min(failures - 1, 4)));
        arm(Math.max(delay, retryNotBefore - Date.now()));
        throw stateError(lastError);
      } finally {
        worker = null;
      }
    })();
    worker.catch(() => {});
    return worker;
  }

  function scheduleSync(file, jsonString) {
    if (!enabled) return false;
    assertAllowed(file);
    try { parseState(file, jsonString); }
    catch { throw new Error('cannot sync invalid state for ' + file); }

    if (deferCursorUpdates && file === 'tournament-v6.json' && latest.has(file) &&
        semantic(file, latest.get(file)) === semantic(file, jsonString)) {
      latest.set(file, jsonString);
      // Include the newest cursor if this file is already waiting to be committed.
      if (pending.has(file)) pending.set(file, jsonString);
      else deferred.set(file, jsonString);
      return true;
    }
    latest.set(file, jsonString);
    deferred.delete(file);
    pending.set(file, jsonString);
    if (!worker && !failures) arm(debounceMs);
    else if (!worker && !timer) arm(retryMs);
    return true;
  }

  async function flush({ includeDeferred = false } = {}) {
    if (!enabled) return;
    if (includeDeferred) {
      for (const [file, text] of deferred) {
        if (!pending.has(file)) pending.set(file, text);
      }
      deferred.clear();
    }
    while (worker || pending.size) {
      if (worker) await worker;
      else {
        if (retryNotBefore > Date.now()) throw stateError('GitHub state sync is rate limited; changes remain pending');
        await startWorker();
      }
    }
  }

  function status() {
    return { enabled: true, pending: pending.size + (worker ? 1 : 0), ok: !lastError };
  }
  function close() { closed = true; clearTimer(); }

  return { enabled: true, partiallyConfigured: false, restoreFromGitHub, scheduleSync, flush, close, status };
}

module.exports = { createGitHubState, ALLOWED_FILES };
