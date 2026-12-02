import type { ErrorRequestHandler } from 'express';
import multer from 'multer';
import { AppError } from './app-error.js';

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

  if (error instanceof AppError) {
    response.status(error.status).json({ error: { code: error.code, message: error.message } });
    return;
  }

  if (error instanceof multer.MulterError) {
    const tooLarge = error.code === 'LIMIT_FILE_SIZE';
    response.status(tooLarge ? 413 : 400).json({
      error: {
        code: tooLarge ? 'PAYLOAD_TOO_LARGE' : 'BAD_REQUEST',
        message: tooLarge ? 'Avatar image must be at most 5 MiB.' : 'Invalid avatar upload.',
      },
    });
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
