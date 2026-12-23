import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ChevronLeft } from 'lucide-react';
import { prisma } from '@/lib/prisma';
import { requireSuperAdmin } from '@/lib/admin-guard';
import { getSession } from '@/lib/session';
import { parseQuestionSchema } from '@/lib/questions';
import { QuestionTemplateForm } from '@/components/admin/question-template-form';

export const metadata: Metadata = { title: 'Muokkaa kysymyssarjaa' };

export default async function EditQuestionTemplatePage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  await requireSuperAdmin();
  const session = await getSession();
  const { id } = await params;

  const template = await prisma.questionTemplate.findUnique({ where: { id } });
  if (!template) notFound();
  const parsed = parseQuestionSchema(JSON.stringify(template.payload));
  if (!parsed.ok) notFound();

  return (
    <div>
      <Link
        href="/admin/question-templates"
        className="mb-4 inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
      >
        <ChevronLeft className="size-4" /> Kysymyssarjat
      </Link>
      <h1 className="mb-6 text-2xl font-bold">Muokkaa kysymyssarjaa</h1>
      <QuestionTemplateForm
        template={{
          id: template.id,
          name: template.name,
          description: template.description,
          schema: parsed.schema,
        }}
        currentUserEmail={session?.user?.email ?? ''}
        recordUpdatedAt={template.updatedAt.toISOString()}
      />
    </div>
  );
}
