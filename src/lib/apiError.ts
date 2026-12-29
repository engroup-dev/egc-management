/**
 * A refusal from the EGC API. In its own module (apiClient re-exports it) so
 * pure helpers can use it without loading the client and its environment.
 */
export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    /** Laravel validation errors, keyed by field. */
    readonly errors?: Record<string, string[]>,
    /** Postgres error code (e.g. "23505"), when the database refused. */
    readonly code?: string,
  ) {
    super(message);
    this.name = "ApiError";
  }
}
