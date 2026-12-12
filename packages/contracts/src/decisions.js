/** Serializable lifecycle shared by API and clients. No SDK or persistence dependency. */
export const decisionStatuses = ['PROPOSED', 'ACCEPTED', 'REJECTED', 'DEFERRED', 'SUPERSEDED'];
export const decisionTransitions = {
  PROPOSED: ['ACCEPTED', 'REJECTED', 'DEFERRED'],
  DEFERRED: ['PROPOSED', 'ACCEPTED', 'REJECTED'],
  ACCEPTED: ['SUPERSEDED'],
  REJECTED: ['SUPERSEDED'],
  SUPERSEDED: [],
};
