export type DecisionStatus = 'PROPOSED' | 'ACCEPTED' | 'REJECTED' | 'DEFERRED' | 'SUPERSEDED';
export declare const decisionStatuses: readonly DecisionStatus[];
export declare const decisionTransitions: Record<DecisionStatus, readonly DecisionStatus[]>;
