import type { FastifyError, FastifyReply, FastifyRequest } from "fastify";
import { hasZodFastifySchemaValidationErrors } from "fastify-type-provider-zod";
import { z } from "zod";

/** An answer the caller can do something with. Everything else is a 500. */
export class AppError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

/** Every error has the same shape, so a frontend needs one piece of code. */
export const errorBody = z.object({
  error: z.object({
    code: z.string(),
    message: z.string(),
    fields: z.record(z.string(), z.string()).optional(),
  }),
});

type ErrorBody = z.infer<typeof errorBody>;

export function handleError(
  error: FastifyError | AppError,
  request: FastifyRequest,
  reply: FastifyReply,
) {
  const send = (status: number, body: ErrorBody["error"]) =>
    reply.status(status).send({ error: body } satisfies ErrorBody);

  if (error instanceof AppError) {
    return send(error.status, { code: error.code, message: error.message });
  }

  if (hasZodFastifySchemaValidationErrors(error)) {
    const fields = Object.fromEntries(
      error.validation.map(({ instancePath, message }) => [
        instancePath.slice(1).replaceAll("/", "."),
        message ?? "Not valid",
      ]),
    );

    return send(400, {
      code: "invalid_input",
      message: "Some fields are not right.",
      fields,
    });
  }

  if (error.statusCode && error.statusCode < 500) {
    const code = error.statusCode === 429 ? "too_many_requests" : "bad_request";
    return send(error.statusCode, { code, message: error.message });
  }

  // The caller learns nothing about the inside. The log has the details.
  request.log.error(error);

  return send(500, {
    code: "server_error",
    message: "Something went wrong on our side. Please try again.",
  });
}
