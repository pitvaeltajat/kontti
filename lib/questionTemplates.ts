import { prisma } from '@/lib/prisma';
import { parseQuestionSchema, type QuestionSchemaDraft } from '@/lib/questions';

export type QuestionTemplateOption = {
  id: string;
  name: string;
  description: string;
  payload: QuestionSchemaDraft;
};

/**
 * The reusable question sets offered in the builder, ordered by name. A template
 * whose stored payload no longer parses is skipped rather than breaking the
 * whole form.
 */
export async function loadQuestionTemplates(): Promise<QuestionTemplateOption[]> {
  const templates = await prisma.questionTemplate.findMany({ orderBy: { name: 'asc' } });
  const options: QuestionTemplateOption[] = [];
  for (const template of templates) {
    const parsed = parseQuestionSchema(JSON.stringify(template.payload));
    if (!parsed.ok) continue;
    options.push({
      id: template.id,
      name: template.name,
      description: template.description,
      payload: parsed.schema,
    });
  }
  return options;
}
