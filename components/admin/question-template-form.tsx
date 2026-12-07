'use client';

import { useEffect, useState } from 'react';
import { useActionState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { saveQuestionTemplate, deleteQuestionTemplate } from '@/lib/actions/question-templates';
import {
  validateQuestionSchema,
  type QuestionSchemaDraft,
} from '@/lib/questions';
import { Button } from '@/components/ui/button';
import { Field, FormError } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { LoadingPill } from '@/components/ui/loading-pill';
import { Textarea } from '@/components/ui/textarea';
import { QuestionBuilder } from '@/components/admin/question-builder';
import { FormButton } from '@/components/admin/form-button';

export type QuestionTemplateFormValues = {
  id?: string;
  name: string;
  description: string;
  schema: QuestionSchemaDraft;
};

/** A new template starts with one empty section so the builder is usable. */
function emptyTemplateSchema(): QuestionSchemaDraft {
  return {
    sections: [{ key: 'sec-basics', title: 'Perustiedot', description: '', defaultKey: null }],
    questions: [],
  };
}

export function QuestionTemplateForm({ template }: { template?: QuestionTemplateFormValues }) {
  const router = useRouter();
  const [state, action, pending] = useActionState(saveQuestionTemplate, undefined);
  const [schema, setSchema] = useState<QuestionSchemaDraft>(
    () => template?.schema ?? emptyTemplateSchema(),
  );
  const [schemaError, setSchemaError] = useState<string | null>(null);

  useEffect(() => {
    if (state?.ok) router.push('/admin/question-templates');
  }, [state, router]);

  function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    const validation = validateQuestionSchema(schema);
    if (!validation.ok) {
      event.preventDefault();
      setSchemaError(validation.problems[0]);
      document.getElementById('question-builder')?.focus();
      return;
    }
    if (schema.questions.length === 0) {
      event.preventDefault();
      setSchemaError('Kysymyssarjassa on oltava vähintään yksi kysymys.');
      document.getElementById('question-builder')?.focus();
    }
  }

  return (
    <>
      <form action={action} onSubmit={handleSubmit} noValidate className="max-w-3xl space-y-6">
        <FormError className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm">
          {state?.error}
        </FormError>
        {template?.id && <input type="hidden" name="id" value={template.id} />}
        <input type="hidden" name="questionSchema" value={JSON.stringify(schema)} />

        <section className="space-y-4 rounded-lg border bg-card p-5 shadow-sm">
          <div>
            <h2 className="text-base font-semibold">Perustiedot</h2>
            <p className="mt-1 text-sm text-muted-foreground">
              Nimi ja kuvaus näkyvät sarjavalikossa.
            </p>
          </div>
          <Field label="Nimi" htmlFor="template-name" required>
            <Input
              id="template-name"
              name="name"
              defaultValue={template?.name ?? ''}
              maxLength={120}
              required
            />
          </Field>
          <Field label="Kuvaus" htmlFor="template-description">
            <Textarea
              id="template-description"
              name="description"
              defaultValue={template?.description ?? ''}
              rows={3}
              maxLength={500}
            />
          </Field>
        </section>

        <div id="question-builder" tabIndex={-1} className="scroll-mt-24 outline-none">
          <QuestionBuilder
            value={schema}
            onChange={(next) => {
              setSchema(next);
              setSchemaError(null);
            }}
            eventMode={false}
            canManageTemplates
            error={schemaError}
          />
        </div>

        <div className="flex flex-col-reverse gap-3 border-t pt-5 sm:flex-row sm:items-center">
          <Link
            href="/admin/question-templates"
            className="inline-flex h-10 items-center justify-center rounded-md border border-input px-4 py-2 text-sm font-medium transition-colors hover:bg-accent"
          >
            Peruuta
          </Link>
          <Button type="submit" disabled={pending}>
            {pending ? (
              <LoadingPill className="bg-current/25" />
            ) : template ? (
              'Tallenna muutokset'
            ) : (
              'Luo sarja'
            )}
          </Button>
        </div>
      </form>

      {template?.id && (
        <form action={deleteQuestionTemplate} className="mt-6 max-w-3xl border-t pt-4">
          <input type="hidden" name="id" value={template.id} />
          <FormButton
            variant="destructive"
            confirm={{
              title: 'Poista kysymyssarja',
              description: `Poistetaanko kysymyssarja ”${template.name}”?`,
              confirmLabel: 'Poista',
              cancelLabel: 'Älä poista',
              tone: 'destructive',
            }}
          >
            Poista sarja
          </FormButton>
        </form>
      )}
    </>
  );
}
