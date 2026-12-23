import type { Metadata } from 'next';
import Link from 'next/link';
import { ChevronLeft } from 'lucide-react';
import { requireSuperAdmin } from '@/lib/admin-guard';
import { getSession } from '@/lib/session';
import { QuestionTemplateForm } from '@/components/admin/question-template-form';

export const metadata: Metadata = { title: 'Uusi kysymyssarja' };

export default async function NewQuestionTemplatePage() {
  await requireSuperAdmin();
  const session = await getSession();

  return (
    <div>
      <Link
        href="/admin/question-templates"
        className="mb-4 inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
      >
        <ChevronLeft className="size-4" /> Kysymyssarjat
      </Link>
      <h1 className="mb-6 text-2xl font-bold">Uusi kysymyssarja</h1>
      <QuestionTemplateForm currentUserEmail={session?.user?.email ?? ''} />
    </div>
  );
}
