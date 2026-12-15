// @ts-check
/** Local, serialized HTTP transport to Krita. No Python helper is required. */
import { COMIC_OPERATIONS, CRAFT_OPERATIONS, LONG_OPERATIONS } from './craft.mjs';

export class PaintingBridge {
  constructor(root, config) { this.root = root; this.config = config; }
  async connect() {
    this.url = new URL(this.config.bridge_url || 'http://127.0.0.1:5678');
    if (this.url.protocol !== 'http:' || !['127.0.0.1','localhost','[::1]'].includes(this.url.hostname) || this.url.username || this.url.password)
      throw new Error('The painting bridge must run locally on this Mac.');
  }
  /** Find it's typed locator (kritamcp/locate_box_jobs.py): the request starts a job in Krita's Python and its answer is
   * asked for until it is there. Not `call`: the request carries the artist's key and is never recorded. Null when the
   * bridge has no such action (an older plugin), the job is lost or no answer comes in time. */
  /** @param {Record<string, unknown>} request @param {{signal?: AbortSignal, timeoutMs?: number, everyMs?: number}} [options] */
  async locate(request, {signal, timeoutMs = 45000, everyMs = 400} = {}) {
    if (!this.url) await this.connect();
    const token = process.env.KRITA_MCP_TOKEN, deadline = Date.now() + timeoutMs;
    const post = async body => {
      const response = await fetch(this.url, { method:'POST', redirect:'error', headers:{'Content-Type':'application/json', ...(token ? {Authorization:'Bearer '+token}: {})},
        body:JSON.stringify({action:'locate_box', ...body}), signal:signal ? AbortSignal.any([signal, AbortSignal.timeout(20000)]) : AbortSignal.timeout(20000) });
      return response.ok ? response.json() : null;
    };
    const job = (await post({start:request}))?.job;
    if (typeof job !== 'string') return null;
    while (Date.now() < deadline) {
      await new Promise(resolve => setTimeout(resolve, everyMs));
      signal?.throwIfAborted();
      const answer = await post({poll:job});
      if (!answer) return null;
      if (!answer.pending) return answer;
    }
    return null;
  }
  async call(operation, params = {}, sessionId, operationId) {
    if (!this.url) await this.connect();
    const request = { operation, params };
    if (sessionId) request.session_id = sessionId;
    if (operationId) request.operation_id = operationId;
    const mutating = ['begin','paint_pass','adjust_layer','painting_toolbox','review_pass','merge_passes','flatten_passes','finish','snow','relight','effect',...CRAFT_OPERATIONS,...COMIC_OPERATIONS].includes(operation);
    // Filters can run long on a large canvas; past this the outcome is uncertain, never retried. A change waits for the
    // canvas to settle while Krita keeps rendering (live filter masks on a big image take minutes), up to the plugin's
    // ceiling (canvas_settle.CEILING_SECONDS, 1200 s) and never past this reply time; a canvas that stops making progress
    // replies within a minute. Still rendering at the ceiling is a landed change (rendering_code canvas_still_rendering).
    const timeout = mutating ? 1260 : LONG_OPERATIONS.includes(operation) ? 300 : 120;
    let result;
    try {
      const token = process.env.KRITA_MCP_TOKEN;
      const response = await fetch(this.url, { method:'POST', redirect:'error',
        headers:{'Content-Type':'application/json', ...(token ? {Authorization:'Bearer '+token}: {})},
        body:JSON.stringify({action:'creative', params:request, timeout}), signal:AbortSignal.timeout((timeout+20)*1000) });
      result = await response.json();
      if (!result || typeof result !== 'object' || Array.isArray(result)) throw new Error('Invalid painting bridge response.');
      // Krita returns its structured command errors with HTTP 500. Those are
      // delivered results, not a transport loss. Preserve their recovery code.
      if (!response.ok && !result.error) throw new Error('Painting bridge returned HTTP '+response.status);
    } catch (cause) {
      const error = /** @type {Error & {code?: string, result?: any}} */ (new Error(mutating ? 'Lost the painting operation result. Inspect the canvas before continuing; the operation will not be repeated.' : 'Could not reach Krita. Open Krita and reconnect the assistant.', { cause }));
      error.code = mutating ? 'outcome_unknown' : 'unavailable';
      throw error;
    }
    if (result.error) {
      const error = /** @type {Error & {code?: string, result?: any}} */ (new Error(result.error));
      error.code = result.error_code || (String(result.error).includes('Timeout waiting for command') ? (mutating ? 'outcome_unknown':'capture_failed') : undefined);
      if (error.code === 'internal' && String(result.error).startsWith('ValueError:')) error.code = 'validation_rejected';
      else if (mutating && ['internal','timeout'].includes(error.code)) error.code = 'outcome_unknown';
      error.result = result; throw error;
    }
    return result;
  }
  /** Open one agent move that the next painting calls of this session join (kritamcp/bridge_move.py), so a multi-pass
   * paint is one undo step the artist keeps or undoes. Always pair it with endMove in a finally. On stock Krita the
   * answer is ok with agent_move false (each call stays its own step); after Stop it throws stopped_by_artist.
   * Krita lands an open move by itself after 120 s without work in it (or when the history moves), and the rest becomes
   * a second step "(cont.)": send the passes back to back, never more than 120 s apart. endMove reports such a split
   * as `split`. The plugin holds checkpoint saves while the move is open and saves when it closes.
   * A lost reply may hide a move Krita opened: endMove is sent at once (best-effort) before the error is rethrown.
   * @param {string} name @param {string} sessionId */
  async beginMove(name, sessionId) {
    try { return await this.call('begin_move', {name}, sessionId); }
    catch (cause) {
      const error = /** @type {Error & {code?: string}} */ (cause);
      if (['unavailable','capture_failed','timeout'].includes(String(error?.code))) await this.endMove(sessionId);
      throw error;
    }
  }
  /** Close the move beginMove opened. Idempotent, and never throws (it runs in a finally after an error or Stop): a
   * failure is answered as {status:'error', error, code}; the plugin closes a move left open itself, between commands.
   * @param {string} sessionId */
  async endMove(sessionId) {
    try { return await this.call('end_move', {}, sessionId); }
    catch (cause) {
      const error = /** @type {Error & {code?: string}} */ (cause);
      return {status:'error', error:String(error?.message || error), code:error?.code};
    }
  }
  async close() {}
}
