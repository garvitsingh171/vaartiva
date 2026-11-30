import type { ErrorRequestHandler } from 'express';

interface TypedError {
  type: string;
}

function hasErrorType(error: unknown): error is TypedError {
  return (
    typeof error === 'object' && error !== null && 'type' in error && typeof error.type === 'string'
  );
}

export const errorHandler: ErrorRequestHandler = (error, _request, response, next) => {
  if (response.headersSent) {
    next(error);
    return;
  }

  if (hasErrorType(error) && error.type === 'entity.parse.failed') {
    response.status(400).json({
      error: {
        code: 'BAD_REQUEST',
        message: 'Request body must contain valid JSON',
      },
    });
    return;
  }

  if (hasErrorType(error) && error.type === 'entity.too.large') {
    response.status(413).json({
      error: {
        code: 'PAYLOAD_TOO_LARGE',
        message: 'Request body is too large',
      },
    });
    return;
  }

  response.status(500).json({
    error: {
      code: 'INTERNAL_SERVER_ERROR',
      message: 'An unexpected error occurred',
    },
  });
};
