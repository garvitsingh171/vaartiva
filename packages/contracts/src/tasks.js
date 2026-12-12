export const taskStatuses = ['TODO', 'IN_PROGRESS', 'DONE', 'CANCELED'];
export const taskPriorities = ['LOW', 'MEDIUM', 'HIGH', 'URGENT'];
export const taskTransitions = {
  TODO: ['IN_PROGRESS', 'DONE', 'CANCELED'],
  IN_PROGRESS: ['TODO', 'DONE', 'CANCELED'],
  DONE: ['TODO'],
  CANCELED: ['TODO'],
};
