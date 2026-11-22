import { type CreateNote, createNoteSchema } from '@{{projectName}}/contracts';

export type NoteCheck = { ok: true; note: CreateNote } | { ok: false; fields: string[] };

// The schema the API validates with, so a form and the server never disagree about what a note is.
export function validateNote(input: unknown): NoteCheck {
  const result = createNoteSchema.safeParse(input);
  if (result.success) return { ok: true, note: result.data };
  return { ok: false, fields: result.error.issues.map((issue) => issue.path.join('.')) };
}
