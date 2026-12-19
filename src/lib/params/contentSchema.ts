// Frontmatter contract of the parameter explanations under
// src/content/parameters. Shared by the content collection (build-time
// validation) and the node test that reads the files directly, so the two
// can never disagree. Roles and the "for you" sentence live in the archive
// registry only.
import { z } from 'zod';

export const parameterFrontmatterSchema = z.object({
  /** Joins the file to its archive entry. */
  ledgerKey: z.string().min(1),
  /** The plain name shown under the ledger name. */
  plainName: z.string().min(1),
  /** The meta description. */
  description: z.string().min(1).max(160),
  related: z.object({
    glossary: z.array(z.string()).default([]),
    guides: z.array(z.string()).default([]),
  }),
  updated: z.coerce.date(),
});

export type ParameterFrontmatter = z.infer<typeof parameterFrontmatterSchema>;
