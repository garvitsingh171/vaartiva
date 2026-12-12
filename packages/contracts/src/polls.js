export const pollStatuses = ['DRAFT', 'OPEN', 'CLOSED', 'CANCELED'];
export const pollTransitions = {
  DRAFT: ['OPEN', 'CANCELED'],
  OPEN: ['CLOSED', 'CANCELED'],
  CLOSED: [],
  CANCELED: [],
};
