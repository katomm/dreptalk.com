// Model of the constitution OG card, derived from the parsed version in force.
// Pure, unit tested.
import type { ParsedConstitution } from '../constitution/parse.js';
import type { ConstitutionCardModel } from './templates.js';

export function constitutionCardModel(parsed: ParsedConstitution, enactedEpoch: number): ConstitutionCardModel {
  const articles = parsed.blocks.filter((b) => b.kind === 'heading' && b.level === 2 && b.id.startsWith('article-')).length;
  const guardrails = parsed.blocks.filter((b) => b.kind === 'item' && b.itemKind === 'guardrail').length;
  const terms = parsed.blocks.filter((b) => b.kind === 'item' && b.itemKind === 'term').length;
  return {
    subtitle: `In force since epoch ${enactedEpoch}. Link to any article, term or guardrail.`,
    stats: [
      { value: String(articles), label: articles === 1 ? 'article' : 'articles' },
      { value: String(guardrails), label: guardrails === 1 ? 'guardrail' : 'guardrails' },
      { value: String(terms), label: terms === 1 ? 'defined term' : 'defined terms' },
    ],
  };
}
