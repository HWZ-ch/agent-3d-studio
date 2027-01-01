import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';

const TERMINAL = new Set(['succeeded', 'failed', 'canceled']);

export class JobManager extends EventEmitter {
  constructor(dataDir, { concurrency = 1 } = {}) {
    super();
    this.concurrency = concurrency;
    this.file = path.join(dataDir, 'jobs.json');
    this.jobs = new Map();
    this.runners = new Map();
    this.cancelHooks = new Map();
    this.queue = [];
    this.active = 0;
    fs.mkdirSync(dataDir, { recursive: true });

    try {
      const saved = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      for (const j of saved) {
        if (!TERMINAL.has(j.status)) {
          j.status = 'failed';
          j.error = 'Job interrupted because the studio server stopped.';
          j.finishedAt = new Date().toISOString();
        }
        this.jobs.set(j.id, j);
      }
    } catch {
      // Fresh state.
    }
    this._lastPersist = 0;
  }

  persist(force = false) {
    const now = Date.now();
    if (!force && now - this._lastPersist < 1200) return;
    this._lastPersist = now;
    const list = [...this.jobs.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 100);
    try {
      const tmp = `${this.file}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(list, null, 2));
      fs.renameSync(tmp, this.file);
    } catch {
      // Avoid crashing render on transient file lock.
    }
  }

  snapshot(job) {
    if (!job) return null;
    return JSON.parse(JSON.stringify(job));
  }

  get(id) {
    return this.snapshot(this.jobs.get(id));
  }

  list({ projectId, limit = 30 } = {}) {
    return [...this.jobs.values()]
      .filter((j) => !projectId || j.projectId === projectId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .slice(0, Math.min(100, Math.max(1, limit)))
      .map((j) => this.snapshot(j));
  }

  emitJob(id) {
    this.persist(false);
    this.emit('update', this.get(id));
  }

  patch(id, fields) {
    const job = this.jobs.get(id);
    if (!job) return;
    Object.assign(job, fields);
    this.emitJob(id);
  }

  log(id, message) {
    const job = this.jobs.get(id);
    if (!job) return;
    const clean = String(message).trim();
    if (!clean) return;
    job.logs = [...(job.logs || []), `${new Date().toISOString().slice(11, 19)} ${clean}`].slice(-160);
    this.emit('log', { id, line: clean });
  }

  submit({ type, projectId, title, payload, timeoutMs = 600000, run }) {
    const id = `job_${crypto.randomBytes(4).toString('hex')}`;
    const job = {
      id,
      type,
      projectId,
      title: title || type,
      status: 'queued',
      progress: 0,
      stage: 'queued',
      payload,
      result: null,
      outputs: [],
      logs: [],
      error: null,
      createdAt: new Date().toISOString(),
      startedAt: null,
      finishedAt: null,
      timeoutMs,
    };
    this.jobs.set(id, job);
    this.runners.set(id, run);
    this.queue.push(id);
    this.emitJob(id);
    this._pump();
    return this.get(id);
  }

  _pump() {
    while (this.active < this.concurrency && this.queue.length) {
      const id = this.queue.shift();
      const job = this.jobs.get(id);
      if (!job || job.status !== 'queued') continue;
      this.active++;
      job.status = 'running';
      job.startedAt = new Date().toISOString();
      job.stage = 'starting';
      this.emitJob(id);
      const runner = this.runners.get(id);
      Promise.resolve()
        .then(() => runner({
          job: () => this.get(id),
          update: (fields) => this.patch(id, fields),
          log: (msg) => this.log(id, msg),
          registerCancel: (fn) => {
            if (job.cancelRequested) fn();
            else this.cancelHooks.set(id, fn);
          },
        }))
        .then((result) => {
          const current = this.jobs.get(id);
          if (!current) return;
          if (current.cancelRequested || current.status === 'canceled') {
            current.status = 'canceled';
            current.stage = 'canceled';
            current.finishedAt = new Date().toISOString();
          } else {
            current.status = 'succeeded';
            current.progress = 1;
            current.stage = 'done';
            current.result = result || null;
            current.outputs = result?.files || (result?.file ? [result.file] : []);
            current.finishedAt = new Date().toISOString();
          }
          this.emitJob(id);
        })
        .catch((err) => {
          const current = this.jobs.get(id);
          if (!current) return;
          if (current.cancelRequested) {
            current.status = 'canceled';
            current.stage = 'canceled';
          } else {
            current.status = 'failed';
            current.stage = 'failed';
            current.error = err?.message || String(err);
          }
          current.finishedAt = new Date().toISOString();
          this.emitJob(id);
        })
        .finally(() => {
          this.active--;
          this.runners.delete(id);
          this.cancelHooks.delete(id);
          this.persist(true);
          this._pump();
        });
    }
  }

  cancel(id) {
    const job = this.jobs.get(id);
    if (!job) throw new Error(`Job not found: ${id}`);
    if (TERMINAL.has(job.status)) return this.get(id);
    job.cancelRequested = true;
    if (job.status === 'queued') {
      this.queue = this.queue.filter((q) => q !== id);
      job.status = 'canceled';
      job.stage = 'canceled';
      job.finishedAt = new Date().toISOString();
      this.persist(true);
      this.emitJob(id);
      return this.get(id);
    }
    const hook = this.cancelHooks.get(id);
    if (hook) hook();
    this.emitJob(id);
    return this.get(id);
  }

  async wait(id, waitMs = 0) {
    const start = Date.now();
    while (true) {
      const job = this.jobs.get(id);
      if (!job) throw new Error(`Job not found: ${id}`);
      if (TERMINAL.has(job.status) || waitMs <= 0 || Date.now() - start >= waitMs) return this.snapshot(job);
      await new Promise((r) => setTimeout(r, 200));
    }
  }
}
