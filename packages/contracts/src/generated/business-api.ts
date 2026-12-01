export interface paths {
  '/health': {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    /**
     * Check business API process liveness
     * @description Public process-level liveness check. A successful response means this Express process answered; it does not imply database, queue, media, or AI service readiness.
     */
    get: operations['getBusinessApiHealth'];
    put?: never;
    post?: never;
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
}
export type webhooks = Record<string, never>;
export interface components {
  schemas: {
    BadRequestErrorEnvelope: {
      error: {
        /** @constant */
        code: 'BAD_REQUEST';
        /** @constant */
        message: 'Request body must contain valid JSON';
      };
    };
    ErrorDetail: {
      /** @enum {string} */
      code: 'BAD_REQUEST' | 'PAYLOAD_TOO_LARGE' | 'NOT_FOUND' | 'INTERNAL_SERVER_ERROR';
      message: string;
    };
    ErrorEnvelope: {
      error: components['schemas']['ErrorDetail'];
    };
    HealthResponse: {
      /** @constant */
      service: 'vaartiva-api';
      /** @constant */
      status: 'ok';
    };
    InternalServerErrorEnvelope: {
      error: {
        /** @constant */
        code: 'INTERNAL_SERVER_ERROR';
        /** @constant */
        message: 'An unexpected error occurred';
      };
    };
    NotFoundErrorEnvelope: {
      error: {
        /** @constant */
        code: 'NOT_FOUND';
        /** @constant */
        message: 'Route not found';
      };
    };
    PayloadTooLargeErrorEnvelope: {
      error: {
        /** @constant */
        code: 'PAYLOAD_TOO_LARGE';
        /** @constant */
        message: 'Request body is too large';
      };
    };
  };
  responses: {
    /** @description Request JSON could not be parsed. The middleware returns this for malformed JSON. */
    BadRequest: {
      headers: {
        [name: string]: unknown;
      };
      content: {
        /**
         * @example {
         *       "error": {
         *         "code": "BAD_REQUEST",
         *         "message": "Request body must contain valid JSON"
         *       }
         *     }
         */
        'application/json': components['schemas']['BadRequestErrorEnvelope'];
      };
    };
    /** @description Unexpected application errors return a sanitized response. */
    InternalServerError: {
      headers: {
        [name: string]: unknown;
      };
      content: {
        /**
         * @example {
         *       "error": {
         *         "code": "INTERNAL_SERVER_ERROR",
         *         "message": "An unexpected error occurred"
         *       }
         *     }
         */
        'application/json': components['schemas']['InternalServerErrorEnvelope'];
      };
    };
    /** @description No Express route matched the request. This is generic route behavior, not an API operation. */
    NotFound: {
      headers: {
        [name: string]: unknown;
      };
      content: {
        /**
         * @example {
         *       "error": {
         *         "code": "NOT_FOUND",
         *         "message": "Route not found"
         *       }
         *     }
         */
        'application/json': components['schemas']['NotFoundErrorEnvelope'];
      };
    };
    /** @description JSON request body exceeded the configured 1 MiB limit. */
    PayloadTooLarge: {
      headers: {
        [name: string]: unknown;
      };
      content: {
        /**
         * @example {
         *       "error": {
         *         "code": "PAYLOAD_TOO_LARGE",
         *         "message": "Request body is too large"
         *       }
         *     }
         */
        'application/json': components['schemas']['PayloadTooLargeErrorEnvelope'];
      };
    };
  };
  parameters: never;
  requestBodies: never;
  headers: never;
  pathItems: never;
}
export type $defs = Record<string, never>;
export interface operations {
  getBusinessApiHealth: {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      /** @description The business API process is responding. */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['HealthResponse'];
        };
      };
    };
  };
}
