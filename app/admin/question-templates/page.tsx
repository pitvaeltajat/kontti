import type { Metadata } from 'next';
import { Plus } from 'lucide-react';
import { prisma } from '@/lib/prisma';
import { requireSuperAdmin } from '@/lib/admin-guard';
import { parseQuestionSchema } from '@/lib/questions';
import { deleteQuestionTemplate } from '@/lib/actions/question-templates';
import { Badge } from '@/components/ui/badge';
import { ButtonLink } from '@/components/ui/button-link';
import { Card, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { FormButton } from '@/components/admin/form-button';

export const metadata: Metadata = { title: 'Kysymyssarjat' };

export default async function QuestionTemplatesPage() {
  await requireSuperAdmin();
  const templates = await prisma.questionTemplate.findMany({ orderBy: { name: 'asc' } });

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">Kysymyssarjat</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Uudelleenkäytettävät kysymyssarjat tapahtumien ja tuotteiden ilmoittautumisiin.
          </p>
        </div>
        <ButtonLink href="/admin/question-templates/new" variant="cta">
          <Plus /> Uusi sarja
        </ButtonLink>
      </div>

      {templates.length === 0 ? (
        <p className="rounded-lg border border-dashed bg-card px-4 py-10 text-center text-sm text-muted-foreground">
          Kysymyssarjoja ei ole vielä.
        </p>
      ) : (
        <div className="space-y-3">
          {templates.map((template) => {
            const parsed = parseQuestionSchema(JSON.stringify(template.payload));
            const sectionCount = parsed.ok ? parsed.schema.sections.length : 0;
            const questionCount = parsed.ok ? parsed.schema.questions.length : 0;
            return (
              <Card key={template.id}>
                <CardHeader className="flex-row items-start justify-between gap-3 space-y-0">
                  <div className="min-w-0">
                    <CardTitle className="text-base">{template.name}</CardTitle>
                    {template.description && (
                      <CardDescription className="mt-1">{template.description}</CardDescription>
                    )}
                    <div className="mt-2 flex flex-wrap gap-2">
                      <Badge variant="secondary">{sectionCount} osiota</Badge>
                      <Badge variant="secondary">{questionCount} kysymystä</Badge>
                    </div>
                  </div>
                  <div className="flex shrink-0 gap-2">
                    <ButtonLink
                      href={`/admin/question-templates/${template.id}`}
                      size="sm"
                      variant="outline"
                    >
                      Muokkaa
                    </ButtonLink>
                    <form action={deleteQuestionTemplate}>
                      <input type="hidden" name="id" value={template.id} />
                      <FormButton
                        size="sm"
                        variant="ghost"
                        confirm={{
                          title: 'Poista kysymyssarja',
                          description: `Poistetaanko kysymyssarja ”${template.name}”?`,
                          confirmLabel: 'Poista',
                          cancelLabel: 'Älä poista',
                          tone: 'destructive',
                        }}
                      >
                        Poista
                      </FormButton>
                    </form>
                  </div>
                </CardHeader>
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}
