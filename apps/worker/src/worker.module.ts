import { Module } from '@nestjs/common';

import { WorkerRuntime } from './worker.runtime.js';

@Module({
  imports: [],
  providers: [WorkerRuntime],
})
export class WorkerModule {}
