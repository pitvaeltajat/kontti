#!/usr/bin/env node
// Backfills the default event registration questions (participant name and
// dietary requirements) as real QuestionSection + ItemQuestion rows for every
// event that has not been initialized yet. Idempotent: re-running inserts
// nothing, and an event whose questions were deliberately removed by an admin
// (questionsInitialized = true) is never resurrected.
//
// Run with: pnpm db:backfill-questions

import 'dotenv/config';
import { prisma } from '@/lib/prisma';

const DIETARY_HELP_TEXT = 'Valitse sopivat vaihtoehdot tai kirjoita tarkemmin.';

async function main() {
  const events = await prisma.item.findMany({
    where: { isEvent: true },
    select: { id: true, name: true, questionsInitialized: true },
  });

  let sectionsCreated = 0;
  let questionsCreated = 0;
  let eventsSkipped = 0;

  for (const event of events) {
    // An initialized event keeps exactly its rows; the admin may have removed
    // the defaults on purpose, so never re-add them.
    if (event.questionsInitialized) {
      eventsSkipped += 1;
      continue;
    }

    // A legacy event seeded by an earlier run before the flag existed: mark it
    // initialized instead of inserting a duplicate participant-name question.
    const existingName = await prisma.itemQuestion.findFirst({
      where: { itemId: event.id, defaultKey: 'participantName' },
      select: { id: true },
    });
    if (existingName) {
      await prisma.item.update({
        where: { id: event.id },
        data: { questionsInitialized: true },
      });
      eventsSkipped += 1;
      continue;
    }

    // Reuse an existing "Perustiedot" section rather than creating a duplicate.
    const existingSection = await prisma.questionSection.findFirst({
      where: {
        itemId: event.id,
        OR: [{ defaultKey: 'basics' }, { title: 'Perustiedot' }],
      },
      select: { id: true },
    });
    const existingQuestions = await prisma.itemQuestion.findMany({
      where: { itemId: event.id },
      select: { sortOrder: true },
    });
    const startOrder = existingQuestions.reduce(
      (max, question) => Math.max(max, question.sortOrder + 1),
      0,
    );

    await prisma.$transaction(async (tx) => {
      let sectionId = existingSection?.id;
      if (!sectionId) {
        const section = await tx.questionSection.create({
          data: {
            itemId: event.id,
            title: 'Perustiedot',
            defaultKey: 'basics',
            sortOrder: 0,
          },
        });
        sectionId = section.id;
        sectionsCreated += 1;
      }
      await tx.itemQuestion.createMany({
        data: [
          {
            itemId: event.id,
            sectionId,
            prompt: 'Osallistujan nimi',
            type: 'TEXT',
            required: true,
            defaultKey: 'participantName',
            sortOrder: startOrder,
          },
          {
            itemId: event.id,
            sectionId,
            prompt: 'Erityisruokavaliot ja allergiat',
            type: 'DIETARY',
            required: false,
            defaultKey: 'dietary',
            sortOrder: startOrder + 1,
            helpText: DIETARY_HELP_TEXT,
          },
        ],
      });
      await tx.item.update({
        where: { id: event.id },
        data: { questionsInitialized: true },
      });
    });

    questionsCreated += 2;
    console.log(`Tapahtuma: ${event.name}`);
  }

  console.log(
    `Valmis! Tapahtumia: ${events.length}, luotuja osioita: ${sectionsCreated}, ` +
      `luotuja kysymyksiä: ${questionsCreated}, ohitettuja: ${eventsSkipped}.`,
  );
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
