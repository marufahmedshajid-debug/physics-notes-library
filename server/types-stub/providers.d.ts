// Type stub used only when this project is type-checked in an environment where `npm install` could not be run.
// With the real dependency installed (normal case) this file is not needed; it is excluded from server/tsconfig.json.
declare module '@neondatabase/serverless' {
  export class Pool {
    constructor(config: { connectionString: string; max?: number; connectionTimeoutMillis?: number; idleTimeoutMillis?: number });
    query(text: string, params?: unknown[]): Promise<{ rows: any[]; rowCount: number | null }>;
    connect(): Promise<{ query(text: string, params?: unknown[]): Promise<{ rows: any[]; rowCount: number | null }>; release(err?: unknown): void }>;
    on(event: 'error', listener: (err: Error) => void): this;
    end(): Promise<void>;
  }
}
