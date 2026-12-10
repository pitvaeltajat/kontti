import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { LogOut, ShieldAlert } from 'lucide-react';
import { auth, signOut } from '@/lib/auth';
import { getUserRole, isEventAdmin, isDevLoginEnabled } from '@/lib/admin';
import { LoginForm } from '@/components/login-form';
import { Button } from '@/components/ui/button';
import { ButtonLink } from '@/components/ui/button-link';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';

export const metadata: Metadata = { title: 'Kirjaudu sisään' };

function BrandHeader() {
  return (
    <div className="mb-6 flex flex-col items-center gap-2 text-center">
      <div className="grid size-12 place-items-center rounded-lg bg-cta text-lg font-extrabold text-cta-foreground">
        K
      </div>
      <p className="text-lg font-bold">Kontti</p>
      <p className="text-sm text-muted-foreground">
        Pitkäjärven Vaeltajien kauppa ja ilmoittautumisportaali.
      </p>
    </div>
  );
}

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ callbackUrl?: string }>;
}) {
  const { callbackUrl } = await searchParams;
  const safeCallback =
    typeof callbackUrl === 'string' && callbackUrl.startsWith('/') && !callbackUrl.startsWith('//')
      ? callbackUrl
      : '/admin';

  const session = await auth();
  const email = session?.user?.email ?? null;
  // Login is for event admins and superadmins; buyers never need it.
  if (email && isEventAdmin(await getUserRole(email))) {
    redirect(safeCallback);
  }

  // Signed in without admin access, including a shared .pitva.fi cookie from
  // another pitva app.
  if (email) {
    return (
      <div className="container flex flex-col items-center py-12">
        <BrandHeader />
        <Card className="w-full max-w-md">
          <CardHeader className="items-center text-center">
            <ShieldAlert className="size-10 text-warning" />
            <CardTitle>Ei pääsyoikeutta hallintaan</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4 text-center text-sm text-muted-foreground">
            <p>
              Tilillä {email} ei ole ylläpito-oikeuksia. Kauppaa voi käyttää ilman
              kirjautumista. Pyydä tarvittaessa lippukunnan ATK-vastaavaa lisäämään oikeudet.
            </p>
            <form
              action={async () => {
                'use server';
                await signOut({ redirectTo: '/login' });
              }}
              className="flex justify-center gap-2"
            >
              <ButtonLink href="/" variant="outline">
                Takaisin kauppaan
              </ButtonLink>
              <Button type="submit" variant="outline">
                <LogOut /> Vaihda tiliä
              </Button>
            </form>
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="container flex flex-col items-center py-12">
      <BrandHeader />
      <LoginForm devEnabled={isDevLoginEnabled()} callbackUrl={safeCallback} />
    </div>
  );
}
