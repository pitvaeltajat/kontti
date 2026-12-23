'use client';

import { useState } from 'react';
import { X } from 'lucide-react';

export type PickerUser = { email: string; name: string | null };

/**
 * Chip list + searchable dropdown for picking users (the Workspace-synced
 * directory). Submits each pick as a hidden `name` input, so it works in a
 * plain form and in a server action.
 */
export function UserPicker({
  id,
  name,
  users,
  defaultSelected = [],
  selected: controlledSelected,
  onSelectedChange,
}: {
  /** Id of the search input, for the caller's `<Label htmlFor>`. */
  id: string;
  /** Form field name; one hidden input per selected email. */
  name: string;
  users: PickerUser[];
  defaultSelected?: string[];
  /** Controlled selection; when provided the component is fully controlled. */
  selected?: string[];
  onSelectedChange?: (selected: string[]) => void;
}) {
  const [internalSelected, setInternalSelected] = useState<string[]>([
    ...new Set(defaultSelected),
  ]);
  const isControlled = controlledSelected !== undefined;
  const selected = controlledSelected ?? internalSelected;
  const setSelected = (updater: (current: string[]) => string[]) => {
    const next = updater(selected);
    if (isControlled) onSelectedChange?.(next);
    else setInternalSelected(next);
  };
  const [search, setSearch] = useState('');
  const [focused, setFocused] = useState(false);
  const [highlighted, setHighlighted] = useState(0);
  const listId = `${id}-options`;

  const needle = search.trim().toLowerCase();
  const filtered = users.filter(
    (user) =>
      !selected.includes(user.email) &&
      (!needle || `${user.name ?? ''} ${user.email}`.toLowerCase().includes(needle)),
  );

  function add(email: string) {
    setSelected((current) => (current.includes(email) ? current : [...current, email]));
    setSearch('');
    setHighlighted(0);
  }

  return (
    <>
      <div className="flex min-h-10 flex-wrap gap-2 rounded-md border border-input bg-card p-2">
        {selected.map((email) => {
          const user = users.find((candidate) => candidate.email === email);
          return (
            <span
              key={email}
              className="inline-flex items-center gap-1 rounded-full bg-primary/10 px-3 py-1 text-sm text-foreground"
            >
              <span>
                <span className="block font-medium">{user?.name ?? 'Nimetön käyttäjä'}</span>
                <span className="block text-xs text-muted-foreground">{email}</span>
              </span>
              <button
                type="button"
                className="rounded-full p-0.5 text-muted-foreground hover:bg-primary/15 hover:text-foreground"
                onClick={() => setSelected((current) => current.filter((s) => s !== email))}
                aria-label={`Poista ${user?.name ?? email}`}
              >
                <X className="size-3.5" />
              </button>
            </span>
          );
        })}
        {selected.length === 0 && (
          <span className="px-1 py-1 text-sm text-muted-foreground">
            Ei valittuja vastaanottajia
          </span>
        )}
      </div>
      {selected.map((email) => (
        <input key={email} type="hidden" name={name} value={email} />
      ))}
      <input
        id={id}
        className="flex h-10 w-full rounded-md border border-input bg-card px-3 py-2 text-base text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring sm:text-sm"
        type="search"
        value={search}
        onFocus={() => setFocused(true)}
        onBlur={() => window.setTimeout(() => setFocused(false), 150)}
        onChange={(event) => {
          setSearch(event.target.value);
          setHighlighted(0);
        }}
        onKeyDown={(event) => {
          if (event.key === 'ArrowDown' && filtered.length > 0) {
            event.preventDefault();
            setHighlighted((current) => Math.min(current + 1, filtered.length - 1));
          } else if (event.key === 'ArrowUp' && filtered.length > 0) {
            event.preventDefault();
            setHighlighted((current) => Math.max(current - 1, 0));
          } else if (event.key === 'Enter' && filtered.length > 0) {
            event.preventDefault();
            add(filtered[highlighted].email);
          } else if (event.key === 'Escape') {
            setSearch('');
            setHighlighted(0);
          }
        }}
        placeholder="Hae käyttäjää nimellä tai sähköpostilla"
        aria-label="Hae ilmoitusvastaanottajaa"
        aria-controls={listId}
        aria-activedescendant={
          filtered[highlighted] ? `${id}-user-${filtered[highlighted].email}` : undefined
        }
      />
      {focused && (
        <div
          id={listId}
          role="listbox"
          className="max-h-64 overflow-y-auto rounded-md border bg-card"
        >
          {filtered.map((user, index) => (
            <button
              key={user.email}
              id={`${id}-user-${user.email}`}
              type="button"
              role="option"
              aria-selected={index === highlighted}
              className={`block w-full px-3 py-2 text-left ${index === highlighted ? 'bg-primary/10' : 'hover:bg-muted/50'}`}
              onMouseEnter={() => setHighlighted(index)}
              onClick={() => add(user.email)}
            >
              <span className="block font-medium">{user.name ?? 'Nimetön käyttäjä'}</span>
              <span className="block text-sm text-muted-foreground">{user.email}</span>
            </button>
          ))}
          {filtered.length === 0 && (
            <p className="px-3 py-2 text-sm text-muted-foreground">
              {users.length === 0 ? 'Käyttäjiä ei ole vielä.' : 'Ei sopivia käyttäjiä.'}
            </p>
          )}
        </div>
      )}
    </>
  );
}
