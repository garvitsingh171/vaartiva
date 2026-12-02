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
  '/me': {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    /** Read the current verified account profile */
    get: operations['getMyProfile'];
    put?: never;
    post?: never;
    delete?: never;
    options?: never;
    head?: never;
    /** Change the current account display name */
    patch: operations['updateMyProfile'];
    trace?: never;
  };
  '/me/avatar': {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    /** Stream the current account private avatar */
    get: operations['getMyAvatar'];
    /** Upload and replace the current account avatar */
    put: operations['putMyAvatar'];
    post?: never;
    /** Remove the current account avatar */
    delete: operations['deleteMyAvatar'];
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/me/settings': {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    /** Read the current account preferences */
    get: operations['getMySettings'];
    put?: never;
    post?: never;
    delete?: never;
    options?: never;
    head?: never;
    /** Change theme or time zone */
    patch: operations['updateMySettings'];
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
      code:
        | 'BAD_REQUEST'
        | 'PAYLOAD_TOO_LARGE'
        | 'NOT_FOUND'
        | 'INTERNAL_SERVER_ERROR'
        | 'UNAUTHENTICATED'
        | 'EMAIL_NOT_VERIFIED'
        | 'FORBIDDEN'
        | 'CONFLICT'
        | 'STORAGE_UNAVAILABLE';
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
    Profile: {
      avatarUrl: string | null;
      /** Format: date-time */
      createdAt: string;
      displayName: string;
      /** Format: email */
      email: string;
      emailVerified: boolean;
      /** Format: uuid */
      id: string;
    };
    Settings: {
      /** @enum {string} */
      theme: 'LIGHT' | 'DARK' | 'SYSTEM';
      timezone: string;
    };
  };
  responses: {
    /** @description Invalid account field or avatar upload. */
    AccountBadRequest: {
      headers: {
        [name: string]: unknown;
      };
      content: {
        'application/json': components['schemas']['ErrorEnvelope'];
      };
    };
    /** @description Concurrent avatar update or removal. */
    AccountConflict: {
      headers: {
        [name: string]: unknown;
      };
      content: {
        'application/json': components['schemas']['ErrorEnvelope'];
      };
    };
    /** @description Account avatar was not found. */
    AccountNotFound: {
      headers: {
        [name: string]: unknown;
      };
      content: {
        'application/json': components['schemas']['ErrorEnvelope'];
      };
    };
    /** @description Avatar exceeds the five MiB upload limit. */
    AvatarTooLarge: {
      headers: {
        [name: string]: unknown;
      };
      content: {
        'application/json': components['schemas']['ErrorEnvelope'];
      };
    };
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
    /** @description The email is unverified or the mutation origin is invalid. */
    Forbidden: {
      headers: {
        [name: string]: unknown;
      };
      content: {
        'application/json': components['schemas']['ErrorEnvelope'];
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
    /** @description Private object storage is unavailable. */
    StorageUnavailable: {
      headers: {
        [name: string]: unknown;
      };
      content: {
        'application/json': components['schemas']['ErrorEnvelope'];
      };
    };
    /** @description A verified session is required. */
    Unauthenticated: {
      headers: {
        [name: string]: unknown;
      };
      content: {
        'application/json': components['schemas']['ErrorEnvelope'];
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
  getMyProfile: {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      /** @description Profile */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['Profile'];
        };
      };
      401: components['responses']['Unauthenticated'];
      403: components['responses']['Forbidden'];
    };
  };
  updateMyProfile: {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    requestBody: {
      content: {
        'application/json': {
          displayName: string;
        };
      };
    };
    responses: {
      /** @description Updated profile */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['Profile'];
        };
      };
      400: components['responses']['AccountBadRequest'];
      401: components['responses']['Unauthenticated'];
      403: components['responses']['Forbidden'];
    };
  };
  getMyAvatar: {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      /** @description WebP image */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'image/webp': string;
        };
      };
      401: components['responses']['Unauthenticated'];
      404: components['responses']['AccountNotFound'];
      503: components['responses']['StorageUnavailable'];
    };
  };
  putMyAvatar: {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    requestBody: {
      content: {
        'multipart/form-data': {
          /** Format: binary */
          avatar: string;
        };
      };
    };
    responses: {
      /** @description Updated profile */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['Profile'];
        };
      };
      400: components['responses']['AccountBadRequest'];
      401: components['responses']['Unauthenticated'];
      403: components['responses']['Forbidden'];
      409: components['responses']['AccountConflict'];
      413: components['responses']['AvatarTooLarge'];
      503: components['responses']['StorageUnavailable'];
    };
  };
  deleteMyAvatar: {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      /** @description Updated profile */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['Profile'];
        };
      };
      401: components['responses']['Unauthenticated'];
      403: components['responses']['Forbidden'];
      409: components['responses']['AccountConflict'];
    };
  };
  getMySettings: {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      /** @description Settings */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['Settings'];
        };
      };
      401: components['responses']['Unauthenticated'];
      403: components['responses']['Forbidden'];
    };
  };
  updateMySettings: {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    requestBody: {
      content: {
        'application/json': {
          /** @enum {string} */
          theme?: 'LIGHT' | 'DARK' | 'SYSTEM';
          timezone?: string;
        };
      };
    };
    responses: {
      /** @description Updated settings */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['Settings'];
        };
      };
      400: components['responses']['AccountBadRequest'];
      401: components['responses']['Unauthenticated'];
      403: components['responses']['Forbidden'];
    };
  };
}
