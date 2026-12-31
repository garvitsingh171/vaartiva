export interface paths {
  '/health': {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    /**
     * Check AI worker process liveness
     * @description Public process-level liveness check. It does not imply that models, databases, queues, or external providers are ready.
     */
    get: operations['getAiWorkerHealth'];
    put?: never;
    post?: never;
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/internal/agents/cancel': {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    get?: never;
    put?: never;
    /** Cancel Agent */
    post: operations['cancelSpecializedAgent'];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/internal/agents/execute': {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    get?: never;
    put?: never;
    /** Execute Agent */
    post: operations['executeSpecializedAgent'];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/internal/assistant/cancel': {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    get?: never;
    put?: never;
    /** Cancel */
    post: operations['cancel_internal_assistant_cancel_post'];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/internal/assistant/capabilities': {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    /** Capabilities */
    get: operations['capabilities_internal_assistant_capabilities_get'];
    put?: never;
    post?: never;
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/internal/assistant/start': {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    get?: never;
    put?: never;
    /** Start */
    post: operations['start_internal_assistant_start_post'];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/internal/assistant/stop': {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    get?: never;
    put?: never;
    /** Stop */
    post: operations['stop_internal_assistant_stop_post'];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/internal/connectivity': {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    /** Check authenticated service connectivity */
    get: operations['getAiWorkerConnectivity'];
    put?: never;
    post?: never;
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/internal/knowledge/embed': {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    get?: never;
    put?: never;
    /** Embed Knowledge */
    post: operations['embed_knowledge_internal_knowledge_embed_post'];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/internal/knowledge/process': {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    get?: never;
    put?: never;
    /** Process Knowledge */
    post: operations['processKnowledgeVersion'];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/internal/knowledge/readiness': {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    /** Knowledge Readiness */
    get: operations['knowledgeReadiness'];
    put?: never;
    post?: never;
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/internal/readiness': {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    /** Inspect local configuration without provider requests */
    get: operations['getAiWorkerReadiness'];
    put?: never;
    post?: never;
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/internal/transcription/capabilities': {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    /** Capabilities */
    get: operations['capabilities_internal_transcription_capabilities_get'];
    put?: never;
    post?: never;
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/internal/transcription/start': {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    get?: never;
    put?: never;
    /** Start */
    post: operations['start_internal_transcription_start_post'];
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
    /** AssistantCapabilities */
    AssistantCapabilities: {
      /** Available */
      available: boolean;
      /**
       * Configured
       * @default false
       */
      configured: boolean;
      /** Deploymentid */
      deploymentId?: string | null;
      /**
       * Facilitationavailable
       * @default false
       */
      facilitationAvailable: boolean;
      /**
       * Localsyntheticauthorized
       * @default false
       */
      localSyntheticAuthorized: boolean;
      /** Model */
      model?: string | null;
      /** Providerid */
      providerId: string | null;
      /**
       * Runtimeenabled
       * @default false
       */
      runtimeEnabled: boolean;
      /**
       * Voiceavailable
       * @default false
       */
      voiceAvailable: boolean;
      /**
       * Voiceconfigured
       * @default false
       */
      voiceConfigured: boolean;
      /** Voicemodel */
      voiceModel?: string | null;
      /** Voiceregion */
      voiceRegion?: string | null;
    };
    /** CancelAccepted */
    CancelAccepted: {
      /**
       * Requestid
       * Format: uuid
       */
      requestId: string;
      /**
       * Status
       * @default CANCELLED
       * @constant
       */
      status: 'CANCELLED';
    };
    /** CaptureAccepted */
    CaptureAccepted: {
      /**
       * Sessionid
       * Format: uuid
       */
      sessionId: string;
      /**
       * Status
       * @default REQUESTED
       * @constant
       */
      status: 'REQUESTED';
    };
    /** Chunk */
    Chunk: {
      /** Contenthash */
      contentHash: string;
      /** Index */
      index: number;
      /** Spans */
      spans: components['schemas']['SourceSpan'][];
      /** Text */
      text: string;
    };
    /** DispatchAccepted */
    DispatchAccepted: {
      /**
       * Sessionid
       * Format: uuid
       */
      sessionId: string;
      /**
       * Status
       * @default REQUESTED
       * @constant
       */
      status: 'REQUESTED';
    };
    /** EmbeddingResponse */
    EmbeddingResponse: {
      /**
       * Configuration
       * @constant
       */
      configuration: 'openai-small-1536-v1';
      /**
       * Dimensions
       * @constant
       */
      dimensions: 1536;
      /** Inputtokens */
      inputTokens: number;
      /**
       * Model
       * @constant
       */
      model: 'text-embedding-3-small';
      /**
       * Provider
       * @constant
       */
      provider: 'openai';
      /**
       * Requestid
       * Format: uuid
       */
      requestId: string;
      /** Vectors */
      vectors: number[][];
    };
    /** HealthResponse */
    HealthResponse: {
      /**
       * Service
       * @constant
       */
      service: 'vaartiva-ai-worker';
      /**
       * Status
       * @constant
       */
      status: 'ok';
    };
    /** KnowledgeReadiness */
    KnowledgeReadiness: {
      /** Enabled */
      enabled: boolean;
      /** Maxbytes */
      maxBytes: number;
      /** Scannerready */
      scannerReady: boolean;
    };
    /** ProcessResponse */
    ProcessResponse: {
      /**
       * Algorithm
       * @constant
       */
      algorithm: 'vaartiva-text-v1';
      /** Blocks */
      blocks: components['schemas']['SourceBlock'][];
      /** Chunks */
      chunks: components['schemas']['Chunk'][];
      /** Detectedtype */
      detectedType: string;
      /** Sha256 */
      sha256: string;
      /**
       * Versionid
       * Format: uuid
       */
      versionId: string;
    };
    /** SourceBlock */
    SourceBlock: {
      /** Index */
      index: number;
      /** Page */
      page: number | null;
      /** Section */
      section: string | null;
      /** Text */
      text: string;
    };
    /** SourceSpan */
    SourceSpan: {
      /** Block */
      block: number;
      /** End */
      end: number;
      /** Start */
      start: number;
    };
    /** StopAccepted */
    StopAccepted: {
      /**
       * Sessionid
       * Format: uuid
       */
      sessionId: string;
      /**
       * Status
       * @default STOPPED
       * @constant
       */
      status: 'STOPPED';
    };
    /** TranscriptionCapabilities */
    TranscriptionCapabilities: {
      /** Activemeetings */
      activeMeetings: number;
      /** Activestreams */
      activeStreams: number;
      /** Available */
      available: boolean;
      /** Captureactivity */
      captureActivity?:
        | (
            | 'CONNECTING'
            | 'WAITING_FOR_AUDIO'
            | 'RECONNECTING'
            | 'PROVIDER_BILLING'
            | 'PROVIDER_AUTHORIZATION'
            | 'PROVIDER_RATE_LIMIT'
            | 'PROVIDER_FAILURE'
            | 'USAGE_LIMIT'
            | 'CAPACITY_LIMIT'
            | 'RETRY_REQUIRED'
            | 'UNCONFIRMED'
          )
        | null;
      /** Configured */
      configured: boolean;
      /** Confirmedaudioms */
      confirmedAudioMs: number;
      /** Estimatedcostmicrousd */
      estimatedCostMicroUsd: number | null;
      /** Firstcaptionlatencysamples */
      firstCaptionLatencySamples: number;
      /** Firstcaptionlatencytotalms */
      firstCaptionLatencyTotalMs: number;
      /** Managedruntimeenabled */
      managedRuntimeEnabled: boolean;
      /** Modelimprovementoptout */
      modelImprovementOptOut: boolean;
      /** Providerbillingerrors */
      providerBillingErrors: number;
      /** Providerfailures */
      providerFailures: number;
      /** Providerid */
      providerId: string | null;
      /** Providerratelimits */
      providerRateLimits: number;
      /** Regionalvalidation */
      regionalValidation: boolean;
      /** Runtimeenabled */
      runtimeEnabled: boolean;
      /** Submittedaudioms */
      submittedAudioMs: number;
      /** Transportavailable */
      transportAvailable: boolean;
      /** Usagebudgetexhaustions */
      usageBudgetExhaustions: number;
    };
  };
  responses: never;
  parameters: never;
  requestBodies: never;
  headers: never;
  pathItems: never;
}
export type $defs = Record<string, never>;
export interface operations {
  getAiWorkerHealth: {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      /** @description The AI worker process is responding. */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          /**
           * @example {
           *       "service": "vaartiva-ai-worker",
           *       "status": "ok"
           *     }
           */
          'application/json': components['schemas']['HealthResponse'];
        };
      };
    };
  };
  cancelSpecializedAgent: {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      /** @description Successful Response */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': unknown;
        };
      };
    };
  };
  executeSpecializedAgent: {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    requestBody: {
      content: {
        'application/json': {
          /** Agent Instance Id */
          agent_instance_id?: string | null;
          /**
           * Attempt
           * @default 1
           */
          attempt?: number;
          checkpoint?: {
            /** Generation */
            generation: number;
            /**
             * Schemaversion
             * @constant
             */
            schemaVersion: 1;
            /**
             * Stage
             * @constant
             */
            stage: 'INVOKING';
          } | null;
          /**
           * Configuration Id
           * @default specialized-baseline
           */
          configuration_id?: string;
          /**
           * Configuration Version
           * @default 1
           */
          configuration_version?: string;
          /**
           * Destination
           * @default PRIVATE_ASSISTANT_TEXT
           * @enum {string}
           */
          destination?: 'PRIVATE_ASSISTANT_TEXT' | 'PRIVATE_WHISPER_TEXT';
          /** Expires At */
          expires_at: number;
          /**
           * Ownership Generation
           * @default 0
           */
          ownership_generation?: number;
          /** ExecutionRequest */
          request: {
            /** Agent Id */
            agent_id: string;
            /**
             * Audience
             * @enum {string}
             */
            audience: 'private' | 'meeting';
            /**
             * Correlation Id
             * Format: uuid
             */
            correlation_id: string;
            /**
             * Execution Id
             * Format: uuid
             */
            execution_id: string;
            /** Meeting Id */
            meeting_id?: string | null;
            /** Occurrence Id */
            occurrence_id?: string | null;
            /** AgentInput */
            payload: {
              /** Question */
              question: string;
            };
            /**
             * Purpose
             * @enum {string}
             */
            purpose: 'knowledge' | 'decision_analysis' | 'summary';
            /** Version */
            version: string;
            /**
             * Workspace Id
             * Format: uuid
             */
            workspace_id: string;
          };
          /** Sources */
          sources: {
            /** Evidence */
            evidence: {
              /** Citation */
              citation: {
                /** Block */
                block: number;
                /** End */
                end: number;
                /**
                 * Runid
                 * Format: uuid
                 */
                runId: string;
                /** Start */
                start: number;
                /**
                 * Versionid
                 * Format: uuid
                 */
                versionId: string;
              };
              /**
               * Documentid
               * Format: uuid
               */
              documentId: string;
              /**
               * Type
               * @constant
               */
              type: 'DOCUMENT_VERSION';
            };
            /** Reference */
            reference: string;
            /** Text */
            text: string;
          }[];
        };
      };
    };
    responses: {
      /** @description Successful Response */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': unknown;
        };
      };
    };
  };
  cancel_internal_assistant_cancel_post: {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    requestBody: {
      content: {
        'application/json': {
          /**
           * Dispatchid
           * Format: uuid
           */
          dispatchId: string;
          /** Generation */
          generation: number;
          /**
           * Requestid
           * Format: uuid
           */
          requestId: string;
          /**
           * Sessionid
           * Format: uuid
           */
          sessionId: string;
        };
      };
    };
    responses: {
      /** @description Successful Response */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['CancelAccepted'];
        };
      };
    };
  };
  capabilities_internal_assistant_capabilities_get: {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      /** @description Successful Response */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['AssistantCapabilities'];
        };
      };
    };
  };
  start_internal_assistant_start_post: {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    requestBody: {
      content: {
        'application/json': {
          /** Deploymentid */
          deploymentId?: string | null;
          /**
           * Dispatchid
           * Format: uuid
           */
          dispatchId: string;
          /** Generation */
          generation: number;
          /**
           * Grant
           * Format: password
           */
          grant: string;
          /** Identity */
          identity: string;
          /**
           * Mediatoken
           * Format: password
           */
          mediaToken: string;
          /** Mediaurl */
          mediaUrl: string;
          /** Providerid */
          providerId: string;
          /** Roomname */
          roomName: string;
          /**
           * Sessionid
           * Format: uuid
           */
          sessionId: string;
        };
      };
    };
    responses: {
      /** @description Successful Response */
      202: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['DispatchAccepted'];
        };
      };
    };
  };
  stop_internal_assistant_stop_post: {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    requestBody: {
      content: {
        'application/json': {
          /**
           * Dispatchid
           * Format: uuid
           */
          dispatchId: string;
          /** Generation */
          generation: number;
          /**
           * Sessionid
           * Format: uuid
           */
          sessionId: string;
        };
      };
    };
    responses: {
      /** @description Successful Response */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['StopAccepted'];
        };
      };
    };
  };
  getAiWorkerConnectivity: {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      /** @description Successful Response */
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
  embed_knowledge_internal_knowledge_embed_post: {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    requestBody: {
      content: {
        'application/json': {
          /** Approvalexpiresat */
          approvalExpiresAt?: string | null;
          /**
           * Configuration
           * @constant
           */
          configuration: 'openai-small-1536-v1';
          /** Policyversion */
          policyVersion: string;
          /** Projectid */
          projectId?: string | null;
          /**
           * Purpose
           * @enum {string}
           */
          purpose: 'DOCUMENT' | 'QUERY';
          /**
           * Requestid
           * Format: uuid
           */
          requestId: string;
          /** Texts */
          texts: string[];
        };
      };
    };
    responses: {
      /** @description Successful Response */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['EmbeddingResponse'];
        };
      };
    };
  };
  processKnowledgeVersion: {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    requestBody: {
      content: {
        'application/json': {
          /** PipelineConfig */
          config: {
            /**
             * Algorithm
             * @constant
             */
            algorithm: 'vaartiva-text-v1';
            /** Maxchars */
            maxChars: number;
            /** Overlapchars */
            overlapChars: number;
            /** Targetchars */
            targetChars: number;
          };
          /** Content */
          content: string;
          /**
           * Contenttype
           * @enum {string}
           */
          contentType:
            | 'text/plain'
            | 'text/markdown'
            | 'application/pdf'
            | 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
          /** Sha256 */
          sha256: string;
          /**
           * Versionid
           * Format: uuid
           */
          versionId: string;
        };
      };
    };
    responses: {
      /** @description Successful Response */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ProcessResponse'];
        };
      };
    };
  };
  knowledgeReadiness: {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      /** @description Successful Response */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['KnowledgeReadiness'];
        };
      };
    };
  };
  getAiWorkerReadiness: {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      /** @description Successful Response */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': unknown;
        };
      };
    };
  };
  capabilities_internal_transcription_capabilities_get: {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      /** @description Successful Response */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['TranscriptionCapabilities'];
        };
      };
    };
  };
  start_internal_transcription_start_post: {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    requestBody: {
      content: {
        'application/json': {
          /** Capturegrant */
          captureGrant: string;
          /** Mediatoken */
          mediaToken: string;
          /** Mediaurl */
          mediaUrl: string;
          /** Requestrevision */
          requestRevision: number;
          /**
           * Sessionid
           * Format: uuid
           */
          sessionId: string;
        };
      };
    };
    responses: {
      /** @description Successful Response */
      202: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['CaptureAccepted'];
        };
      };
    };
  };
}
