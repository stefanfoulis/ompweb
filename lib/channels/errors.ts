import type { ChannelErrorCode } from "./types";

/**
 * A refused channel operation. The store raises it with the code the routes answer as
 * `{ error, code }`, so validation lives next to the data it protects and every caller —
 * the HTTP routes now, the agent tools of step 2 — refuses identically.
 */
export class ChannelError extends Error {
  constructor(
    readonly code: ChannelErrorCode,
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = "ChannelError";
  }
}

/**
 * Runs a channel route body. A `ChannelError` becomes its `{ error, code }` answer; anything
 * else reaches `dispatch`, which logs it and answers 500.
 */
export async function withChannelErrors(run: () => Response | Promise<Response>): Promise<Response> {
  try {
    return await run();
  } catch (error) {
    if (!(error instanceof ChannelError)) throw error;
    return Response.json({ error: error.message, code: error.code }, { status: error.status });
  }
}
