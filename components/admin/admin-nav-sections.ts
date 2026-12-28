export type AdminNavLink = { href: string; label: string };
export type AdminNavSection = { label: string; links: AdminNavLink[] };

/** The admin menu, shared by the desktop sidebar and the mobile drawer. */
export function adminNavSections(superadmin: boolean): AdminNavSection[] {
  return [
    {
      label: 'Yleiskatsaus',
      links: [{ href: '/admin', label: 'Yleiskatsaus' }],
    },
    {
      label: 'Sisältö',
      links: [
        { href: '/admin/events', label: 'Tapahtumat' },
        { href: '/admin/storefront', label: 'Etusivun järjestys' },
        { href: '/admin/joining-fees', label: 'Liittymismaksut' },
        ...(superadmin
          ? [
              { href: '/admin/items', label: 'Tuotteet' },
              { href: '/admin/categories', label: 'Kategoriat' },
            ]
          : []),
      ],
    },
    ...(superadmin
      ? [
          {
            label: 'Kauppa',
            links: [
              { href: '/admin/orders', label: 'Tilaukset' },
              { href: '/admin/discounts', label: 'Alennuskoodit' },
              { href: '/admin/payouts', label: 'Tilitykset' },
              { href: '/admin/reports', label: 'Raportit' },
            ],
          },
          {
            label: 'Maksut',
            links: [
              { href: '/admin/holvi', label: 'Holvi' },
              { href: '/admin/reminders', label: 'Maksumuistutukset' },
            ],
          },
          {
            label: 'Kammi',
            links: [
              { href: '/admin/kammi', label: 'Varaukset' },
              { href: '/admin/kammi/pace', label: 'Varaustahti' },
              { href: '/admin/kammi/settings', label: 'Asetukset' },
            ],
          },
          {
            label: 'Ylläpito',
            links: [
              { href: '/admin/accounting-classes', label: 'Kirjanpitoluokat' },
              { href: '/admin/question-templates', label: 'Kysymyssarjat' },
              { href: '/admin/settings', label: 'Etusivun banneri' },
              { href: '/admin/settings/laskutus', label: 'Laskutus' },
              { href: '/admin/users', label: 'Käyttäjät' },
              { href: '/admin/audit', label: 'Loki' },
              { href: '/admin/emails', label: 'Sähköpostit' },
            ],
          },
        ]
      : []),
  ];
}

/** Active-link rule shared by the desktop sidebar and the mobile drawer. */
export function isAdminNavActive(href: string, pathname: string): boolean {
  return href === '/admin'
    ? pathname === '/admin'
    : href === '/admin/kammi'
      ? pathname === href ||
        (pathname.startsWith(`${href}/`) &&
          !pathname.startsWith(`${href}/settings`) &&
          !pathname.startsWith(`${href}/pace`))
      : href === '/admin/settings'
        ? pathname === href ||
          (pathname.startsWith(`${href}/`) && !pathname.startsWith(`${href}/laskutus`))
        : pathname.startsWith(href);
}
