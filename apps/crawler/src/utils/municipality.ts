/** 政令指定都市の行政区を市のコードに合算する。東京23区はそれぞれ独立した団体。 */
export function resolveMunicipality(code: string, master: Set<string>): string | null {
  if (master.has(code)) return code;
  if (!/^\d{2}1\d{2}$/.test(code) || code.startsWith('13')) return null;
  // 例: 横浜市 14101～14118 → 14100、川崎市 14131～14137 → 14130
  for (let i = 1; i <= 30; i++) {
    const city = String(Number(code) - i).padStart(5, '0');
    if (city.slice(0, 3) !== code.slice(0, 3)) break;
    if (master.has(city)) return city;
  }
  return null;
}
