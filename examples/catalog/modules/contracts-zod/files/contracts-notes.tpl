import { z } from 'zod';

// One definition for both sides: the API validates a request with it and the web checks a form with it.
export const createNoteSchema = z.object({
  title: z.string().trim().min(1).max(200),
  body: z.string().max(10_000).default(''),
});

export const noteSchema = z.object({
  id: z.uuid(),
  title: z.string(),
  body: z.string(),
  createdAt: z.iso.datetime(),
});

export type CreateNote = z.infer<typeof createNoteSchema>;
