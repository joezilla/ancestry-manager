import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import { newRequestId } from '@ancestry-manager/core';

const ULID_PATTERN = /^[0-9A-HJKMNP-TV-Z]{26}$/;

declare module 'fastify' {
  interface FastifyRequest {
    /** ULID for this request — set by the request-id plugin. */
    requestId: string;
  }
}

/**
 * `request-id` plugin.
 *
 * Reads `x-request-id` from the incoming request; if absent or grammar-invalid,
 * mints a fresh ULID and emits a `warn` log noting the substitution.
 *
 * Stamps the resolved ID on:
 *   - `request.requestId` (typed augmentation above)
 *   - `request.log` child logger (so downstream logs auto-include `request_id`)
 *   - response header `x-request-id`
 */
export async function registerRequestIdPlugin(app: FastifyInstance): Promise<void> {
  app.addHook('onRequest', async (request: FastifyRequest, reply: FastifyReply) => {
    const headerValue = request.headers['x-request-id'];
    // F10: Node concatenates duplicate non-`set-cookie` headers with `, ` —
    // the Array.isArray branch is dead in practice. Handle both forms and
    // take only the first segment.
    let provided: string | undefined;
    if (Array.isArray(headerValue)) {
      provided = headerValue[0];
    } else if (typeof headerValue === 'string') {
      provided = headerValue.includes(',') ? headerValue.split(',')[0]?.trim() : headerValue;
    }

    let resolved: string;
    if (typeof provided === 'string' && ULID_PATTERN.test(provided)) {
      resolved = provided;
    } else {
      resolved = newRequestId();
      if (typeof provided === 'string' && provided.length > 0) {
        // Redact long/multi-value provided values: log only the length and
        // the first 16 chars to avoid leaking proxy-injected tokens.
        const redacted =
          provided.length > 16 ? `${provided.slice(0, 16)}…(len=${provided.length})` : provided;
        request.log.warn(
          { invalid_request_id_sample: redacted, replaced_with: resolved },
          'request_id header was malformed; replaced with a fresh ULID',
        );
      }
    }

    request.requestId = resolved;
    // Bind request_id to all subsequent logs from this request.
    request.log = request.log.child({ request_id: resolved });
    reply.header('x-request-id', resolved);
  });
}
