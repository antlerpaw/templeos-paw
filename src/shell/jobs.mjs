export class JobControl {
  constructor(scheduler, shellPid = null) {
    this.scheduler = scheduler;
    this.shellPid = shellPid;
    this.jobs = new Map();
    this.nextJobId = 1;
    this.currentJobId = null;
    this.previousJobId = null;
  }
  register(commandLine, execute, opts = {}) {
    const proc = this.scheduler.spawn(opts.name ?? commandLine.split(/\s+/)[0] ?? "job", {
      parentPid: this.shellPid ?? undefined,
      priority: opts.priority ?? 0,
      cwd: opts.cwd ?? "/",
      args: opts.args ?? [],
      env: opts.env ?? {},
    });
    const job = {
      id: this.nextJobId++,
      pid: proc.pid,
      command: commandLine,
      state: "running",
      execute,
      stdout: "",
      stderr: "",
      exitCode: null,
      startedTick: this.scheduler.tickCount,
      finishedTick: null,
      notified: false,
      delayTicks: opts.delayTicks ?? 0,
      elapsedTicks: 0,
    };
    this.jobs.set(job.id, job);
    this.previousJobId = this.currentJobId;
    this.currentJobId = job.id;
    return job;
  }
  get(ref) {
    if (ref === undefined || ref === null || ref === "%+" || ref === "%%" || ref === "%") {
      return this.currentJobId === null ? null : this.jobs.get(this.currentJobId) ?? null;
    }
    if (ref === "%-") {
      return this.previousJobId === null ? null : this.jobs.get(this.previousJobId) ?? null;
    }
    const text = String(ref);
    const idMatch = text.match(/^%?(\d+)$/);
    if (idMatch) return this.jobs.get(Number(idMatch[1])) ?? null;
    const prefix = text.replace(/^%/, "");
    const matches = [...this.jobs.values()].filter((job) => job.command.startsWith(prefix));
    return matches.length === 1 ? matches[0] : null;
  }
  list({ includeDone = true } = {}) {
    return [...this.jobs.values()]
      .filter((job) => includeDone || job.state !== "done")
      .sort((a, b) => a.id - b.id)
      .map((job) => this.view(job));
  }
  view(job) {
    const marker = job.id === this.currentJobId ? "+" : job.id === this.previousJobId ? "-" : " ";
    return {
      id: job.id,
      pid: job.pid,
      marker,
      state: job.state,
      command: job.command,
      exitCode: job.exitCode,
      startedTick: job.startedTick,
      finishedTick: job.finishedTick,
    };
  }
  format(job) {
    const view = this.view(job);
    const suffix = job.state === "done" && job.exitCode !== null && job.exitCode !== 0
      ? ` (exit ${job.exitCode})` : "";
    return `[${view.id}]${view.marker} ${job.pid} ${job.state}${suffix}\t${job.command}`;
  }
  formatAll() {
    return this.list().map((view) => this.format(this.jobs.get(view.id)));
  }
  runJob(job) {
    if (job.state === "done" || job.state === "killed" || job.state === "executing") return job;
    job.state = "executing";
    try {
      const result = job.execute();
      job.stdout = result.stdout ?? "";
      job.stderr = result.stderr ?? "";
      job.exitCode = result.exitCode ?? 0;
    } catch (error) {
      job.stdout = "";
      job.stderr = `${error.message}\n`;
      job.exitCode = error.exitCode ?? 1;
    }
    job.state = "done";
    job.finishedTick = this.scheduler.tickCount;
    try {
      if (this.scheduler.has(job.pid)) {
        const proc = this.scheduler.get(job.pid);
        if (!["zombie", "terminated"].includes(proc.state)) {
          this.scheduler.exit(job.pid, Math.max(-255, Math.min(255, job.exitCode)));
        }
      }
    } catch { void 0; }
    this.reap(job);
    return job;
  }
  reap(job) {
    try {
      if (this.shellPid !== null) this.scheduler.wait(this.shellPid, { childPid: job.pid });
    } catch { void 0; }
  }
  tick(ticks = 1) {
    const trace = this.scheduler.tick(ticks);
    const completed = [];
    for (const job of this.jobs.values()) {
      if (job.state !== "running") continue;
      job.elapsedTicks += ticks;
      if (job.elapsedTicks >= job.delayTicks) {
        this.runJob(job);
        completed.push(job);
      }
    }
    return { trace, completed: completed.map((job) => this.view(job)) };
  }
  foreground(ref) {
    const job = this.get(ref);
    if (!job) return null;
    if (job.state === "stopped") this.resume(job);
    if (job.state === "running") this.runJob(job);
    this.jobs.delete(job.id);
    this.rotateCurrent(job.id);
    return job;
  }
  background(ref) {
    const job = this.get(ref);
    if (!job) return null;
    if (job.state === "stopped") this.resume(job);
    else if (job.state === "done") return job;
    job.state = "running";
    return job;
  }
  resume(job) {
    try {
      const proc = this.scheduler.get(job.pid);
      if (proc.state === "stopped" || proc.state === "blocked" || proc.state === "sleeping") {
        this.scheduler.resume(job.pid);
      }
    } catch { void 0; }
    job.state = "running";
    return job;
  }
  stop(ref) {
    const job = this.get(ref);
    if (!job || job.state !== "running") return job;
    try { this.scheduler.stop(job.pid); } catch { void 0; }
    job.state = "stopped";
    return job;
  }
  kill(ref, signal = "SIGTERM") {
    const job = this.get(ref);
    if (!job) return null;
    if (signal === "SIGSTOP") return this.stop(job.id);
    if (signal === "SIGCONT") return this.background(job.id);
    try { this.scheduler.kill(job.pid, signal); } catch { void 0; }
    job.state = "killed";
    job.exitCode = signal === "SIGKILL" ? 137 : 143;
    job.finishedTick = this.scheduler.tickCount;
    this.reap(job);
    this.jobs.delete(job.id);
    this.rotateCurrent(job.id);
    return job;
  }
  wait(ref) {
    if (ref !== undefined && ref !== null) {
      const job = this.get(ref);
      if (!job) return null;
      if (job.state === "running" || job.state === "stopped") this.runJob(job);
      this.jobs.delete(job.id);
      this.rotateCurrent(job.id);
      return [job];
    }
    const done = [];
    for (const job of [...this.jobs.values()]) {
      if (job.state === "running" || job.state === "stopped") this.runJob(job);
      done.push(job);
      this.jobs.delete(job.id);
    }
    this.currentJobId = null;
    this.previousJobId = null;
    return done;
  }
  rotateCurrent(removedId) {
    if (this.currentJobId === removedId) {
      this.currentJobId = this.previousJobId;
      this.previousJobId = null;
    } else if (this.previousJobId === removedId) {
      this.previousJobId = null;
    }
    const remaining = [...this.jobs.keys()].sort((a, b) => b - a);
    if (this.currentJobId === null && remaining.length > 0) this.currentJobId = remaining[0];
  }
  pruneDone() {
    let removed = 0;
    for (const job of [...this.jobs.values()]) {
      if (job.state === "done" && job.notified) {
        this.jobs.delete(job.id);
        removed++;
      }
    }
    return removed;
  }
  notifications() {
    const lines = [];
    for (const job of this.jobs.values()) {
      if (job.state === "done" && !job.notified) {
        lines.push(this.format(job));
        job.notified = true;
      }
    }
    return lines;
  }
  activeCount() {
    return [...this.jobs.values()].filter((job) => job.state === "running" || job.state === "stopped").length;
  }
}
export function parseJobRef(text) {
  if (text === undefined || text === null) return null;
  if (/^%[+-]?$/.test(text) || /^%\d+$/.test(text) || /^%[A-Za-z]/.test(text)) return text;
  return null;
}
export function signalNumber(name) {
  const table = {
    SIGHUP: 1, SIGINT: 2, SIGQUIT: 3, SIGKILL: 9, SIGTERM: 15,
    SIGCONT: 18, SIGSTOP: 19, SIGTSTP: 20,
  };
  const normalized = String(name).toUpperCase().replace(/^SIG/, "SIG");
  if (table[normalized] !== undefined) return table[normalized];
  const bare = `SIG${String(name).toUpperCase()}`;
  return table[bare] ?? null;
}
export function normalizeSignal(name) {
  const text = String(name).toUpperCase();
  if (/^\d+$/.test(text)) {
    const byNumber = { 1: "SIGHUP", 2: "SIGINT", 3: "SIGQUIT", 9: "SIGKILL", 15: "SIGTERM", 18: "SIGCONT", 19: "SIGSTOP", 20: "SIGTSTP" };
    return byNumber[Number(text)] ?? null;
  }
  return text.startsWith("SIG") ? text : `SIG${text}`;
}
