import type { ErrorRequestHandler } from "express";
import { ZodError } from "zod";
import type { Logger } from "pino";

export class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

export function errorHandler(logger: Logger): ErrorRequestHandler {
  return (error: unknown, req, res, _next) => {
    let status = 500;
    let code = "INTERNAL_ERROR";
    let message = "Внутренняя ошибка сервера";
    let fields: unknown;
    if (error instanceof HttpError) {
      ({ status, code, message } = error);
    } else if (error instanceof ZodError) {
      status = 400;
      code = "VALIDATION_ERROR";
      message = "Проверьте параметры запроса";
      fields = error.issues.map((issue) => ({
        path: issue.path.join("."),
        message: issue.message,
      }));
    } else if (
      typeof error === "object" &&
      error !== null &&
      "code" in error &&
      error.code === "23505"
    ) {
      status = 409;
      code = "CONFLICT";
      message = "Такая запись уже существует";
    } else if (error instanceof SyntaxError && "body" in error) {
      status = 400;
      code = "INVALID_JSON";
      message = "Некорректный JSON";
    } else if (
      typeof error === "object" &&
      error !== null &&
      "status" in error &&
      error.status === 413
    ) {
      status = 413;
      code = "PAYLOAD_TOO_LARGE";
      message = "Превышен размер запроса";
    }
    if (status === 500)
      logger.error({ err: error, requestId: req.requestId }, "Request failed");
    res
      .status(status)
      .json({ error: { code, message, fields }, requestId: req.requestId });
  };
}
