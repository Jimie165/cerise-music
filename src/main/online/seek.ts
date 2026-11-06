interface SeekTask {
  session: number;
  position: number;
  waiters: { resolve: (value: number) => void; reject: (error: unknown) => void }[];
}
/** Only the current session may retain or execute waiting seeks. */
export class SeekQueue {
  private session = 0;
  private pending: SeekTask | null = null;
  private active: SeekTask | null = null;
  private readonly seek: (position: number, session: number) => Promise<number>;
  constructor(seek: (position: number, session: number) => Promise<number>) {
    this.seek = seek;
  }
  setSession(session: number): void {
    if (session <= this.session) return;
    this.session = session;
    const error = new Error('STALE_SESSION: Playback session has changed');
    for (const task of [this.active, this.pending]) {
      if (task) for (const waiter of task.waiters) waiter.reject(error);
    }
    this.active = null;
    this.pending = null;
  }
  request(position: number, session: number): Promise<number> {
    this.setSession(session);
    if (session !== this.session)
      return Promise.reject(new Error('STALE_SESSION: Playback session has changed'));
    return new Promise((resolve, reject) => {
      this.pending ??= { session, position, waiters: [] };
      this.pending.position = position;
      this.pending.waiters.push({ resolve, reject });
      void this.drain();
    });
  }
  private async drain(): Promise<void> {
    if (this.active || !this.pending) return;
    const task = this.pending;
    this.pending = null;
    this.active = task;
    try {
      const value = await this.seek(task.position, task.session);
      if (this.active === task) for (const waiter of task.waiters) waiter.resolve(value);
    } catch (error) {
      if (this.active === task) for (const waiter of task.waiters) waiter.reject(error);
    } finally {
      if (this.active === task) {
        this.active = null;
        void this.drain();
      }
    }
  }
}
