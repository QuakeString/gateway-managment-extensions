///
/// Copyright © 2016-2026 The SENTIENT Authors
///
/// Licensed under the Apache License, Version 2.0 (the "License");
/// you may not use this file except in compliance with the License.
/// You may obtain a copy of the License at
///
///     http://www.apache.org/licenses/LICENSE-2.0
///
/// Unless required by applicable law or agreed to in writing, software
/// distributed under the License is distributed on an "AS IS" BASIS,
/// WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
/// See the License for the specific language governing permissions and
/// limitations under the License.
///

/**
 * Forgiving search for the connectors' tag / node browsers and tables, the
 * same rules as SENTIENT's key search (ui-ngx shared/models/fuzzy-match.ts):
 *
 * - case is ignored;
 * - spaces split what is typed into words, and every word must match, in any
 *   order ("avg pri curr" finds E_CTRL_PARA_DB.AVG_PRI_CURRENT);
 * - separators (. _ - / : and spaces) don't matter ("e_ctrl_para_db. avg"
 *   finds E_CTRL_PARA_DB.AVG_…);
 * - a word that only nearly matches still counts, ranked lower: its letters in
 *   order ("ctrlpara"), or a typo or two ("e_ctrl_pra_db").
 *
 * A row matches when every typed word matches one of its fields.
 */

/** Lower is better: 0 a field is the word, 1 starts with it, 2 a part of a field
 *  starts with it, 3 contains it, 4 has its letters in order, 5 a typo away. */
export type SearchRank = 0 | 1 | 2 | 3 | 4 | 5;

const SEPARATORS = /[\s._\-/:\\[\]()]+/g;

/** What was typed, as lower-case words (separators split words too). */
export const searchTokens = (query: string): string[] =>
  (query || '').toLowerCase().split(/\s+/).map(t => t.trim()).filter(Boolean);

const squash = (s: string): string => s.replace(SEPARATORS, '');

/** Optimal string alignment distance (Levenshtein plus adjacent swaps). */
const editDistance = (a: string, b: string): number => {
  const d: number[][] = [];
  for (let i = 0; i <= a.length; i++) {
    d[i] = [i];
  }
  for (let j = 0; j <= b.length; j++) {
    d[0][j] = j;
  }
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
      }
    }
  }
  return d[a.length][b.length];
};

const inOrder = (word: string, text: string): boolean => {
  let j = 0;
  for (const c of word) {
    j = text.indexOf(c, j);
    if (j < 0) {
      return false;
    }
    j++;
  }
  return true;
};

/** How one typed word matches one field (both lower case), or null. */
const rankWord = (word: string, field: string): SearchRank | null => {
  if (!field) {
    return null;
  }
  const w = squash(word);
  if (!w) {
    return 0;
  }
  const f = squash(field);
  if (f === w) {
    return 0;
  }
  if (f.startsWith(w)) {
    return 1;
  }
  const parts = field.split(SEPARATORS).filter(Boolean);
  if (parts.some(p => p.startsWith(w)) || parts.some((_, i) => squash(parts.slice(i).join('')).startsWith(w))) {
    return 2;
  }
  if (f.includes(w)) {
    return 3;
  }
  if (w.length >= 3 && inOrder(w, f)) {
    return 4;
  }
  if (w.length >= 4) {
    const allowed = w.length >= 7 ? 2 : 1;
    // Against the whole field, a run of its parts, or a same-length window.
    if (editDistance(w, f) <= allowed) {
      return 5;
    }
    for (let i = 0; i < parts.length; i++) {
      let run = '';
      for (let k = i; k < parts.length && run.length <= w.length + allowed; k++) {
        run += parts[k];
        if (Math.abs(run.length - w.length) <= allowed && editDistance(w, run) <= allowed) {
          return 5;
        }
      }
    }
    for (let i = 0; i + w.length <= f.length; i++) {
      if (editDistance(w, f.slice(i, i + w.length)) <= allowed) {
        return 5;
      }
    }
  }
  return null;
};

/**
 * How a row with these fields matches what was typed: the worst rank of its
 * words (each word taking its best field), or null when a word matches nothing.
 * Nothing typed matches everything (rank 0).
 */
export const searchRank = (query: string, ...fields: Array<string | number | null | undefined>): SearchRank | null => {
  const words = searchTokens(query);
  if (!words.length) {
    return 0;
  }
  const texts = fields.filter(f => f !== null && f !== undefined && `${f}` !== '').map(f => `${f}`.toLowerCase());
  let worst: SearchRank = 0;
  for (const word of words) {
    let best: SearchRank | null = null;
    for (const t of texts) {
      const r = rankWord(word, t);
      if (r !== null && (best === null || r < best)) {
        best = r;
        if (r === 0) {
          break;
        }
      }
    }
    if (best === null) {
      return null;
    }
    worst = Math.max(worst, best) as SearchRank;
  }
  return worst;
};

/** Whether a row with these fields matches what was typed. */
export const searchMatches = (query: string, ...fields: Array<string | number | null | undefined>): boolean =>
  searchRank(query, ...fields) !== null;

/**
 * The items that match, best first; equal matches keep their order. With
 * nothing typed the list comes back as it is (a copy).
 */
export const searchFilter = <T>(items: T[], query: string,
                                fieldsOf: (item: T) => Array<string | number | null | undefined>): T[] => {
  if (!searchTokens(query).length) {
    return [...(items || [])];
  }
  return (items || [])
    .map((item, index) => ({item, index, rank: searchRank(query, ...fieldsOf(item))}))
    .filter(r => r.rank !== null)
    .sort((a, b) => a.rank - b.rank || a.index - b.index)
    .map(r => r.item);
};
