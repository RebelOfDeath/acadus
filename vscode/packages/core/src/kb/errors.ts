/** A refusal with a message for the person or the agent. Kotlin: `KnowledgeBaseException`. */
export class KnowledgeBaseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'KnowledgeBaseError';
  }
}
