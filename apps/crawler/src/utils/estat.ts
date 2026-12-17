import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

/** e-Statの個別統計表。再検証時は ESTAT_CACHE_DIR に保存した同じ配布版を使える。 */
export function readStatFile(id: string, format: 'xlsx' | 'csv'): Promise<Buffer> {
  return download(id, format, 'https://www.e-stat.go.jp/stat-search/file-download?statInfId=' + id
    + '&fileKind=' + (format === 'csv' ? 1 : 0));
}

export function readMinistryExcel(id: string) {
  return download(id, 'xlsx', 'https://www.soumu.go.jp/main_content/' + id + '.xlsx');
}

async function download(id: string, format: string, url: string): Promise<Buffer> {
  const dir = process.env.ESTAT_CACHE_DIR;
  const path = dir && join(dir, id + '.' + format);
  if (path) {
    try {
      return await readFile(path);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
  }
  const response = await fetch(url, { signal: AbortSignal.timeout(120_000) });
  if (!response.ok) throw new Error(`${url} HTTP ${response.status}`);
  const bytes = Buffer.from(await response.arrayBuffer());
  if (!bytes.length || /html/i.test(response.headers.get('content-type') ?? '')) {
    throw new Error(`${url} の統計表を取得できませんでした`);
  }
  if (dir && path) {
    await mkdir(dir, { recursive: true });
    await writeFile(path, bytes);
  }
  await delay(1000);
  return bytes;
}
