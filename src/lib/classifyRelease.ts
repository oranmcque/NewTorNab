import type { MediaType, ReleaseTargetCategory } from '../types.ts';

export type ClassifySearchType = 'search' | 'tvsearch' | 'movie';

export interface ReleaseClassificationInput {
  category?: string | null;
  title?: string | null;
  searchType?: ClassifySearchType | null;
  fallbackMediaType?: MediaType | null;
}

export interface ReleaseClassificationDetail {
  targetCategory: ReleaseTargetCategory;
  mediaType: 'movie' | 'tv';
  source: 'category' | 'title' | 'endpoint' | 'fallback';
}

const TV_CATEGORY_WORD_RE = /\b(tv|series|episodes?|television|shows?)\b/i;
const MOVIE_CATEGORY_WORD_RE = /\b(movies?|film|films|cinema)\b/i;

// Standard Newznab / Torznab numeric category ranges: 5000–5999 = TV, 2000–2999 = Movies
const TV_CATEGORY_CODE_RE = /(?:^|[\s,>/-])5\d{3}(?:$|[\s,>/-])/;
const MOVIE_CATEGORY_CODE_RE = /(?:^|[\s,>/-])2\d{3}(?:$|[\s,>/-])/;

// Title regexes handle space, dot, underscore, dash, and bracket delimiters common in scene releases
const SERIES_TITLE_RE =
  /(?:^|[\s._\-[(\/])(?:s\d{1,2}\s*e\d{1,2}(?:[-e]\d{1,2})?|\d{1,2}x\d{2}|season[\s._-]*\d+|complete[\s._-]+series)(?=$|[\s._\-\])\/])/i;

const MOVIE_YEAR_TITLE_RE = /(?:^|[\s._\-[(\/])(19|20)\d{2}(?=$|[\s._\-\])\/])/;

/**
 * Classifies a release into NZBGet target category ("movies" or "series") using strict precedence:
 * 1. Indexer category string first (e.g. TV/Series/Episodes or 5xxx -> "series"; Movies/Film or 2xxx -> "movies")
 * 2. Release title regex fallback if category is ambiguous:
 *    - S01E01, 1x02, or "Season N" -> "series"
 *    - Year (19xx / 20xx) with no episode/season tag -> "movies"
 * 3. Active query endpoint tiebreaker (t=tvsearch -> "series", t=movie -> "movies")
 */
export function classifyReleaseWithReason(
  input: ReleaseClassificationInput
): ReleaseClassificationDetail {
  const category = (input.category ?? '').trim();
  const title = (input.title ?? '').trim();

  // 1. Indexer category string first (check TV/Series before Movies so e.g. "TV > HD" never misfires)
  if (category) {
    if (TV_CATEGORY_WORD_RE.test(category) || TV_CATEGORY_CODE_RE.test(category)) {
      return { targetCategory: 'series', mediaType: 'tv', source: 'category' };
    }
    if (MOVIE_CATEGORY_WORD_RE.test(category) || MOVIE_CATEGORY_CODE_RE.test(category)) {
      return { targetCategory: 'movies', mediaType: 'movie', source: 'category' };
    }
  }

  // 2. Release title regex fallback when indexer category is missing or ambiguous (e.g. "General", "Other", "HD")
  if (title) {
    if (SERIES_TITLE_RE.test(title)) {
      return { targetCategory: 'series', mediaType: 'tv', source: 'title' };
    }
    if (MOVIE_YEAR_TITLE_RE.test(title)) {
      return { targetCategory: 'movies', mediaType: 'movie', source: 'title' };
    }
  }

  // 3. Active query endpoint tiebreaker
  if (input.searchType === 'tvsearch') {
    return { targetCategory: 'series', mediaType: 'tv', source: 'endpoint' };
  }
  if (input.searchType === 'movie') {
    return { targetCategory: 'movies', mediaType: 'movie', source: 'endpoint' };
  }

  // 4. Final fallback from explicit mediaType if provided, otherwise default to movies
  if (input.fallbackMediaType === 'tv') {
    return { targetCategory: 'series', mediaType: 'tv', source: 'fallback' };
  }
  return { targetCategory: 'movies', mediaType: 'movie', source: 'fallback' };
}

export function classifyReleaseCategory(
  input: ReleaseClassificationInput
): ReleaseTargetCategory {
  return classifyReleaseWithReason(input).targetCategory;
}

export function targetCategoryToMediaType(
  targetCategory: ReleaseTargetCategory
): 'movie' | 'tv' {
  return targetCategory === 'series' ? 'tv' : 'movie';
}
