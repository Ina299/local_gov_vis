import { loadNameSearch, type ProjectSearchResult } from './projectNameSearch';

let index: ReturnType<typeof loadNameSearch> | undefined;
let latest = 0;
self.onmessage = async ({ data: query }: MessageEvent<string>) => {
  const id = ++latest;
  try {
    index ??= loadNameSearch(new AbortController().signal);
    const find = await index;
    if (id === latest) self.postMessage({ query, matches: find(query) } satisfies ProjectSearchResult);
  } catch {
    index = undefined;
    if (id === latest) self.postMessage({ query, matches: null } satisfies ProjectSearchResult);
  }
};
