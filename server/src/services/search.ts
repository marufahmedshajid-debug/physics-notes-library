/**
 * Search normalisation shared by indexing and querying.
 *  - NFKC (so precomposed and decomposed Bengali letters such as য় / ড় / ঢ় match)
 *  - lowercase (English)
 *  - Bengali digits -> ASCII digits (so "২য়" and "2য়" match)
 *  - zero-width joiners removed, punctuation and symbols become spaces
 */
export function normalizeText(input: string): string {
  return input
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[​-‍⁠﻿]/g, '')
    .replace(/[০-৯]/g, (d) => String(d.charCodeAt(0) - 0x09e6))
    .replace(/[\p{P}\p{S}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function searchTokens(query: string, max = 6): string[] {
  return [...new Set(normalizeText(query).split(' ').filter(Boolean))].slice(0, max);
}

export function noteSearchText(n: { question_title: string; note_title: string; topic: string; paper_code?: string | null }): string {
  return normalizeText([n.question_title, n.note_title, n.topic, n.paper_code ?? ''].join(' '));
}
