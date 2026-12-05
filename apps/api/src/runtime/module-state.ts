/** Shared public/admin module-state cache contract. PostgreSQL remains authoritative. */
export const publicModuleStateCacheKey = 'orvynd:public:modules:state:v1';

export interface PublicModuleStateEntry {
  readonly id: string;
  readonly configuredState: string;
  readonly state: string;
  readonly available: boolean;
  readonly reason: string | null;
  readonly blockedBy: readonly string[];
  readonly revision: number;
}

export interface PublicModuleStatePayload {
  readonly revision: number;
  readonly modules: readonly PublicModuleStateEntry[];
}
