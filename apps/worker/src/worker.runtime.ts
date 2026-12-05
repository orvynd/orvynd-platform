import { Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { Queue, Worker } from 'bullmq';

import { parseJobQueueEnvelope, type JobQueueEnvelope } from '@orvynd/core';

import { createWorkerResources, type WorkerResources } from './worker.data.js';
import { acquireJobLease, executeLeasedJob } from './worker.executor.js';
import { dispatchOutboxBatch, reconcileOutbox } from './worker.outbox.js';
import { runSchedulerTick, safeWorkerId, schedulerIntervalMilliseconds } from './worker.scheduler.js';
import { logSafe, type WorkerContext } from './worker.types.js';

const queueName = 'jobs';
const queuePrefix = 'orvynd:queue';
const outboxIntervalMilliseconds = 1_000;
const reconcileIntervalMilliseconds = 15_000;

@Injectable()
export class WorkerRuntime implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger('WorkerRuntime');
  private resources: WorkerResources | null = null;
  private queue: Queue | null = null;
  private worker: Worker | null = null;
  private timers: NodeJS.Timeout[] = [];
  private outboxRunning = false;
  private schedulerRunning = false;
  private reconcileRunning = false;
  private closing = false;

  private context(): WorkerContext | null {
    if (!this.resources) return null;
    return {
      db: this.resources.db,
      cache: this.resources.cache,
      workerId: this.workerId,
      log: (event, detail) => {
        this.logger.log(JSON.stringify({ event, ...detail }));
      },
    };
  }

  private readonly workerId = safeWorkerId();

  async onModuleInit(): Promise<void> {
    const resources = createWorkerResources();
    this.resources = resources;
    await Promise.all([
      resources.queueConnection.status === 'wait' ? resources.queueConnection.connect() : undefined,
      resources.workerConnection.status === 'wait' ? resources.workerConnection.connect() : undefined,
      resources.cache.status === 'wait' ? resources.cache.connect() : undefined,
    ]);
    this.queue = new Queue(queueName, {
      connection: resources.queueConnection,
      prefix: queuePrefix,
      defaultJobOptions: {
        attempts: 1,
        removeOnComplete: true,
        removeOnFail: true,
      },
    });
    this.worker = new Worker(queueName, async (job) => this.processEnvelope(job.data as JobQueueEnvelope), {
      connection: resources.workerConnection,
      prefix: queuePrefix,
      concurrency: 4,
      autorun: true,
    });
    this.worker.on('error', (error) => {
      this.logger.error(`BullMQ worker error: ${error.name}`);
    });
    this.worker.on('failed', (_job, error) => {
      this.logger.error(`BullMQ dispatch failed: ${error.name}`);
    });
    await this.worker.waitUntilReady();
    await this.runOutbox();
    await this.runScheduler();
    this.timers = [
      setInterval(() => void this.runOutbox(), outboxIntervalMilliseconds),
      setInterval(() => void this.runScheduler(), schedulerIntervalMilliseconds),
      setInterval(() => void this.runReconcile(), reconcileIntervalMilliseconds),
    ];
    this.logger.log('Worker runtime ready; BullMQ dispatch, scheduler and retention use PostgreSQL authority.');
  }

  private async processEnvelope(value: unknown): Promise<string> {
    const context = this.context();
    if (!context) return 'stopped';
    const envelope = parseJobQueueEnvelope(value);
    if (!envelope) return 'invalid-envelope';
    const acquired = await acquireJobLease(context, envelope.jobId, envelope.jobRevision);
    if (acquired.status !== 'leased') return acquired.status;
    return executeLeasedJob(context, acquired.lease);
  }

  private async runOutbox(): Promise<void> {
    if (this.closing || this.outboxRunning || !this.queue) return;
    const context = this.context();
    if (!context) return;
    this.outboxRunning = true;
    try {
      await dispatchOutboxBatch(context, this.queue);
    } catch (error) {
      logSafe(context, 'outbox.error', { error: error instanceof Error ? error.name : 'unknown' });
    } finally {
      this.outboxRunning = false;
    }
  }

  private async runScheduler(): Promise<void> {
    if (this.closing || this.schedulerRunning) return;
    const context = this.context();
    if (!context) return;
    this.schedulerRunning = true;
    try {
      await runSchedulerTick(context);
    } catch (error) {
      logSafe(context, 'scheduler.error', { error: error instanceof Error ? error.name : 'unknown' });
    } finally {
      this.schedulerRunning = false;
    }
  }

  private async runReconcile(): Promise<void> {
    if (this.closing || this.reconcileRunning) return;
    const context = this.context();
    if (!context) return;
    this.reconcileRunning = true;
    try {
      await reconcileOutbox(context);
    } catch (error) {
      logSafe(context, 'outbox.reconcile_error', { error: error instanceof Error ? error.name : 'unknown' });
    } finally {
      this.reconcileRunning = false;
    }
  }

  async onModuleDestroy(): Promise<void> {
    this.closing = true;
    for (const timer of this.timers) clearInterval(timer);
    this.timers = [];
    await this.worker?.close().catch(() => undefined);
    await this.queue?.close().catch(() => undefined);
    await this.resources?.close();
    this.worker = null;
    this.queue = null;
    this.resources = null;
  }
}

export function workerQueueIdentity(): { name: string; prefix: string; http: false } {
  return { name: queueName, prefix: queuePrefix, http: false };
}

export async function bootstrapWorkerRuntime(): Promise<void> {
  // Kept for runtime contract tests; main.ts owns the Nest lifecycle.
}

export { queueName, queuePrefix };
