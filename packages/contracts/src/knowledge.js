// The worker and API use Unicode code-point coordinates into immutable extracted
// blocks. Text is untrusted data; this contract grants no AI access or actions.
export const knowledgeMediaTypes = [
  'text/plain',
  'text/markdown',
  'application/pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
];
export const pipelineVersion = 'vaartiva-text-v1';
